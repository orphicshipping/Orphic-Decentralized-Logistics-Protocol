import { FoundationError } from "../foundation/canonical"

/**
 * Concrete transformation contracts.
 * Versioned types are the objects. Declared transformations are the arrows.
 * This is not a general category-theory framework.
 */

export type UnitQuantity =
  | { dimension: "none" }
  | { dimension: "length"; unit: "metre" }
  | { dimension: "currency-per-volume"; unit: "USD per gallon" }
  | { dimension: "angle"; unit: "degree" }

export type CoordinateReference = {
  system: string
  axes: readonly string[]
  convention: string
  epsgAxisOrderClaimed: false
}

export type TypeObject = {
  id: string
  version: string
  schema: { name: string; version: "v1" }
  unit: UnitQuantity
  scope: { kind: "workspace" }
  failure: { code: string }
  crs: CoordinateReference | null
}

export type Provenance = {
  entity: string
  activity: string
  agent: string
}

export type FailureCondition = {
  code: string
  when: string
}

export type Arrow<In, Out> = {
  id: string
  version: string
  domain: TypeObject
  codomain: TypeObject
  accepts: string
  changes: readonly string[]
  preserves: readonly string[]
  validWhen: string
  failure: readonly FailureCondition[]
  provenance: Provenance
  invertible: boolean
  lossy: boolean
  obligationIds: readonly string[]
  /** Return true, or a reason the input is not acceptable. */
  precondition?: (input: In) => true | string
  apply: (input: In) => Out
}

export function declareArrow<In, Out>(
  arrow: Omit<Arrow<In, Out>, "obligationIds"> & { obligationIds?: readonly string[] },
): Arrow<In, Out> {
  if (!arrow.domain?.id || !arrow.domain.version || !arrow.codomain?.id || !arrow.codomain.version) {
    throw new FoundationError("declaration", "A transformation needs a domain and a result type.")
  }
  if (!arrow.provenance?.entity || !arrow.provenance.activity || !arrow.provenance.agent) {
    throw new FoundationError("declaration", "A transformation needs provenance: a record, an activity, and an agent.")
  }
  if (!arrow.preserves.length) {
    throw new FoundationError("declaration", "A transformation must name at least one preserved property.")
  }
  if (!arrow.failure.length) {
    throw new FoundationError("declaration", "A transformation must name its failure conditions.")
  }
  if (!arrow.accepts || !arrow.validWhen || !arrow.version) {
    throw new FoundationError("declaration", "A transformation must say what it accepts and when the result is valid.")
  }
  return { ...arrow, obligationIds: arrow.obligationIds ?? [] }
}

export function identityArrow<T>(type: TypeObject): Arrow<T, T> {
  return declareArrow({
    id: `id.${type.id}`,
    version: type.version,
    domain: type,
    codomain: type,
    accepts: `A value of ${type.id}@${type.version}.`,
    changes: [],
    preserves: ["value", "schema", "unit", "scope"],
    validWhen: "The value already has this type.",
    failure: [{ code: "type-mismatch", when: "The value is not of the stated type." }],
    provenance: { entity: type.id, activity: "identity", agent: "platform" },
    invertible: true,
    lossy: false,
    obligationIds: ["obligation.identity.v1"],
    apply: (input) => input,
  })
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function boundaryMismatch(codomain: TypeObject, domain: TypeObject): string | null {
  if (codomain.id !== domain.id || codomain.version !== domain.version) {
    return `Codomain ${codomain.id}@${codomain.version} is not domain ${domain.id}@${domain.version}.`
  }
  if (!same(codomain.schema, domain.schema)) {
    return `Schema ${codomain.schema.name}@${codomain.schema.version} does not match ${domain.schema.name}@${domain.schema.version}.`
  }
  if (!same(codomain.unit, domain.unit)) {
    return `Unit ${codomain.unit.dimension} does not match ${domain.unit.dimension}.`
  }
  if (!same(codomain.scope, domain.scope)) return `Scope ${codomain.scope.kind} does not match ${domain.scope.kind}.`
  if (!same(codomain.failure, domain.failure)) {
    return `Failure behavior ${codomain.failure.code} does not match ${domain.failure.code}.`
  }
  if (!same(codomain.crs, domain.crs)) {
    return "Coordinate reference or axis convention does not match."
  }
  return null
}

/**
 * compose(f, g) is g after f.
 * Compatible boundaries are required. g's precondition is checked on f's result.
 * A shared property name is not required. Pass sharedInvariant only for an explicit platform policy.
 */
export function compose<A, B, C>(
  f: Arrow<A, B>,
  g: Arrow<B, C>,
  policy?: { sharedInvariant?: string },
): Arrow<A, C> {
  const mismatch = boundaryMismatch(f.codomain, g.domain)
  if (mismatch) throw new FoundationError("type-incompatible", mismatch)
  if (policy?.sharedInvariant) {
    const held = f.preserves.includes(policy.sharedInvariant) && g.preserves.includes(policy.sharedInvariant)
    if (!held) {
      throw new FoundationError(
        "shared-invariant",
        `The platform requires the shared invariant ${policy.sharedInvariant}. A matching label is not otherwise required for composition.`,
      )
    }
  }
  return declareArrow({
    id: `${g.id}∘${f.id}`,
    version: `${f.version}+${g.version}`,
    domain: f.domain,
    codomain: g.codomain,
    accepts: f.accepts,
    changes: [...new Set([...f.changes, ...g.changes])],
    preserves: [...new Set([...f.preserves, ...g.preserves])],
    validWhen: `${f.validWhen} Then ${g.validWhen}`,
    failure: [...f.failure, ...g.failure],
    provenance: {
      entity: g.provenance.entity,
      activity: `${f.provenance.activity} ; ${g.provenance.activity}`,
      agent: `${f.provenance.agent} ; ${g.provenance.agent}`,
    },
    invertible: f.invertible && g.invertible,
    lossy: f.lossy || g.lossy,
    obligationIds: [...new Set([...f.obligationIds, ...g.obligationIds])],
    precondition: f.precondition,
    apply: (input) => {
      const mid = f.apply(input)
      const gate = g.precondition?.(mid)
      if (gate && gate !== true) {
        throw new FoundationError("precondition", gate)
      }
      return g.apply(mid)
    },
  })
}
