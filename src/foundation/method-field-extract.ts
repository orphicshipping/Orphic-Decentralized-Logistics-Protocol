import { FoundationError } from "./canonical"
import { preserveNative } from "../platform/spatial"
import type { Assertion, Point, Uncertainty } from "./types"

const UNCERTAINTIES = new Set<Uncertainty>([
  "measured",
  "extracted",
  "calculated",
  "asserted",
])

export type ExtractInput = {
  documentId: string
  documentHash: string
  workspaceId: string
  text: string
  resultId: string
  methodId: string
  runtimeId: string
  validAt: string
  id: (prefix: string) => string
}

function uncertainty(value: string | undefined, fallback: Uncertainty): Uncertainty {
  if (!value) return fallback
  if (!UNCERTAINTIES.has(value as Uncertainty)) {
    throw new FoundationError(
      "uncertainty-required",
      `Uncertainty ${value} is not an admitted class. Fail closed.`,
    )
  }
  return value as Uncertainty
}

function base(
  input: ExtractInput,
  fields: {
    subject: string
    predicate: string
    object: string
    uncertainty: Uncertainty
    scope: string
    geometry?: Point
  },
): Assertion {
  const id = input.id("asrt")
  return {
    id,
    workspaceId: input.workspaceId,
    documentId: input.documentId,
    documentHash: input.documentHash,
    subject: fields.subject,
    predicate: fields.predicate,
    object: fields.object,
    uncertainty: fields.uncertainty,
    scope: fields.scope,
    nativeId: id,
    provenance: `method:${input.methodId}:document:${input.documentHash}`,
    validAt: input.validAt,
    geometry: fields.geometry,
    methodId: input.methodId,
    runtimeId: input.runtimeId,
    resultId: input.resultId,
  }
}

export function parseFieldDocument(text: string): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const line of text.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#") || trimmed === "---") continue
    const index = trimmed.indexOf(":")
    if (index <= 0) continue
    const key = trimmed.slice(0, index).trim()
    const value = trimmed.slice(index + 1).trim()
    if (key && value) fields[key] = value
  }
  return fields
}

/**
 * Pinned local method. Identity fields copied from a permitted source are
 * `extracted`. A density or minimum without an explicit uncertainty class
 * fails the method closed and retains no assertions.
 */
export function extractAssertions(input: ExtractInput): Assertion[] {
  const fields = parseFieldDocument(input.text)
  const assertions: Assertion[] = []
  const grade = fields.grade
  const scope = grade ? `grade:${grade}` : fields.corridor ? `corridor:${fields.corridor}` : input.documentId

  if (fields["density.g-per-cm3"]) {
    if (!fields["density.uncertainty"]) {
      throw new FoundationError(
        "uncertainty-required",
        "Density has no uncertainty class. The method will not emit an assertion.",
      )
    }
    if (!grade) {
      throw new FoundationError(
        "extract",
        "Density is present without a grade. Fail closed.",
      )
    }
    assertions.push(
      base(input, {
        subject: `grade:${grade}`,
        predicate: "density.g-per-cm3",
        object: fields["density.g-per-cm3"],
        uncertainty: uncertainty(fields["density.uncertainty"], "extracted"),
        scope,
      }),
    )
  }

  if (grade && fields.polymer) {
    assertions.push(
      base(input, {
        subject: `grade:${grade}`,
        predicate: "polymer",
        object: fields.polymer,
        uncertainty: "extracted",
        scope,
      }),
    )
  }

  if (grade && fields.producer) {
    assertions.push(
      base(input, {
        subject: `grade:${grade}`,
        predicate: "producer",
        object: fields.producer,
        uncertainty: "extracted",
        scope,
      }),
    )
  }

  if (grade && fields["melt-index.g-per-10min"]) {
    assertions.push(
      base(input, {
        subject: `grade:${grade}`,
        predicate: "melt-index.g-per-10min",
        object: fields["melt-index.g-per-10min"],
        uncertainty: uncertainty(fields["melt-index.uncertainty"], "extracted"),
        scope,
      }),
    )
  }

  const reference = fields["geometry.reference-system"]
  const axis = fields["geometry.axis-order"]
  const unit = fields["geometry.unit"]
  const geometryUncertainty = fields["geometry.uncertainty"]
  if (fields.plant && fields["plant.longitude"] && fields["plant.latitude"] && reference && axis && unit && geometryUncertainty) {
    if (unit !== "degree" || (axis !== "lon,lat" && axis !== "lat,lon")) {
      throw new FoundationError(
        "specification-superseded",
        "The source axis order or unit is not one this extractor can preserve.",
      )
    }
    const lon = Number(fields["plant.longitude"])
    const lat = Number(fields["plant.latitude"])
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new FoundationError("geometry", "Plant coordinates are not numeric.")
    }
    const native = preserveNative({
      id: `spatial-${fields.plant}`,
      workspaceId: input.workspaceId,
      classification: "geographic",
      coordinates: axis === "lat,lon" ? [lat, lon] : [lon, lat],
      identifier: reference,
      datum: fields["geometry.datum"] ?? null,
      realization: fields["geometry.realization"] ?? null,
      epoch: fields["geometry.epoch"] ?? null,
      axisOrder: axis === "lat,lon" ? ["latitude", "longitude"] : ["longitude", "latitude"],
      units: ["degree", "degree"],
      heightType: "unknown",
      uncertainty: geometryUncertainty,
      uncertaintyBasis: "source-declaration",
    })
    assertions.push(
      base(input, {
        subject: `plant:${fields.plant}`,
        predicate: "location",
        object: fields.plant,
        uncertainty: "extracted",
        scope: `plant:${fields.plant}`,
        geometry: {
          kind: "Point",
          coordinates: [native.coordinates[0] as number, native.coordinates[1] as number],
          role: "source-declared",
          referenceSystem: native.crs.identifier,
          datum: native.crs.datum,
          realization: native.crs.realization,
          epoch: native.epoch,
          axisOrder: axis,
          unit: "degree",
          uncertainty: geometryUncertainty,
          geodetic: native.classification === "geographic",
          convention: "source-declared",
          heightType: "unknown",
        },
      }),
    )
  }

  if (fields.corridor && fields["minimum-density.g-per-cm3"]) {
    if (!fields["minimum-density.uncertainty"]) {
      throw new FoundationError(
        "uncertainty-required",
        "Corridor minimum density has no uncertainty class.",
      )
    }
    assertions.push(
      base(input, {
        subject: `corridor:${fields.corridor}`,
        predicate: "minimum-density.g-per-cm3",
        object: fields["minimum-density.g-per-cm3"],
        uncertainty: uncertainty(fields["minimum-density.uncertainty"], "asserted"),
        scope: `corridor:${fields.corridor}`,
      }),
    )
  }

  if (fields.corridor && fields["material-class"]) {
    assertions.push(
      base(input, {
        subject: `corridor:${fields.corridor}`,
        predicate: "material-class",
        object: fields["material-class"],
        uncertainty: "asserted",
        scope: `corridor:${fields.corridor}`,
      }),
    )
  }

  if (fields.corridor && fields.application) {
    assertions.push(
      base(input, {
        subject: `corridor:${fields.corridor}`,
        predicate: "application",
        object: fields.application,
        uncertainty: "asserted",
        scope: `corridor:${fields.corridor}`,
      }),
    )
  }

  if (fields.lot && grade) {
    assertions.push(
      base(input, {
        subject: `lot:${fields.lot}`,
        predicate: "grade",
        object: grade,
        uncertainty: fields["density.uncertainty"] === "measured" ? "measured" : "extracted",
        scope: `lot:${fields.lot}`,
      }),
    )
  }

  if (fields.buyer) {
    assertions.push(
      base(input, {
        subject: `procurement:${input.documentId}`,
        predicate: "buyer",
        object: fields.buyer,
        uncertainty: "extracted",
        scope: fields.corridor ? `corridor:${fields.corridor}` : input.documentId,
      }),
    )
  }

  if (fields["requests-release"]) {
    assertions.push(
      base(input, {
        subject: `procurement:${input.documentId}`,
        predicate: "requests-release",
        object: fields["requests-release"],
        uncertainty: "extracted",
        scope: fields.corridor ? `corridor:${fields.corridor}` : input.documentId,
      }),
    )
  }

  if (fields.claim) {
    throw new FoundationError(
      "not-permitted",
      "A marketing claim is not an assertion this method will emit.",
    )
  }

  return assertions
}
