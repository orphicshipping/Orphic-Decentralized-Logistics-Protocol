import { FoundationError, hashCanonical } from "../foundation/canonical"

export type DecisionExplanationModel = {
  id: string
  version: string
  kind: "additive-linear"
  outputUnit: string
  intercept: number
  terms: readonly { featureId: string; inputUnit: string; coefficient: number }[]
}

export type DecisionExplanationFeature = {
  id: string
  unit: string
  baselineValue: number
  baselineSourceObservationIds: readonly string[]
  value: number | null
  sourceObservationIds: readonly string[]
  absenceReason: string | null
  sensitivityDomain: { minimum: number; maximum: number } | null
}

export type DecisionExplanationRequest = {
  contract: "governed-decision-explanation.request.v1"
  tenantId: string
  explanationId: string
  model: DecisionExplanationModel
  modelContentDigest: string
  baselineId: string
  inputObservationIds: readonly string[]
  features: readonly DecisionExplanationFeature[]
  reportedPrediction: {
    value: number
    unit: string
    sourceObservationIds: readonly string[]
  }
  absoluteTolerance: number
}

export type DecisionExplanationReceipt = {
  contract: "governed-decision-explanation.receipt.v1"
  tenantId: string
  explanationId: string
  inputDigest: string
  modelId: string
  modelVersion: string
  modelContentDigest: string
  baselineId: string
  outputUnit: string
  method: "additive-linear-decomposition-with-direct-check"
  baselinePrediction: number
  contributions: {
    featureId: string
    inputUnit: string
    baselineValue: number
    value: number | null
    contribution: number | null
    baselineSourceObservationIds: string[]
    sourceObservationIds: string[]
    absenceReason: string | null
    sensitivity: {
      domain: { minimum: number; maximum: number }
      predictionChangeFromBaseline: { minimum: number; maximum: number }
    } | null
  }[]
  knownContributionSum: number
  knownSubtotal: number
  reconstructedPrediction: number | null
  reportedPrediction: number
  reconstructionResidual: number | null
  directPrediction: number | null
  reportedPredictionResidual: number | null
  decompositionResidual: number | null
  absoluteTolerance: number
  consistency: "CONSISTENT" | "INCONSISTENT" | "PARTIAL"
  coverage: { isPartial: boolean; absentFeatureIds: string[] }
  sourceObservationIds: string[]
  limitations: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  contentDigest: string
}

const MAX_FEATURES = 128
const DIGEST = /^sha256:[0-9a-f]{64}$/

/** The digest binds coefficients, units, feature order and intercept, not only a model label. */
export function decisionExplanationModelDigest(model: DecisionExplanationModel): string {
  validateModel(model)
  return `sha256:${hashCanonical(model)}`
}

/** Explains only the declared additive model. It neither runs a black box nor infers causal effects. */
export function explainDecision(request: DecisionExplanationRequest): DecisionExplanationReceipt {
  exactObject(request, ["contract", "tenantId", "explanationId", "model", "modelContentDigest", "baselineId", "inputObservationIds", "features", "reportedPrediction", "absoluteTolerance"], "request")
  if (request.contract !== "governed-decision-explanation.request.v1") fail("request contract is invalid")
  textValue(request.tenantId, "tenantId")
  textValue(request.explanationId, "explanationId")
  textValue(request.baselineId, "baselineId")
  sources(request.inputObservationIds, "input observation identities", false, 1024)
  validateModel(request.model)
  if (typeof request.modelContentDigest !== "string" || !DIGEST.test(request.modelContentDigest)
    || decisionExplanationModelDigest(request.model) !== request.modelContentDigest) fail("model content digest does not bind the supplied model")
  numberValue(request.absoluteTolerance, "absoluteTolerance")
  if (request.absoluteTolerance < 0) fail("absoluteTolerance must be nonnegative")
  exactObject(request.reportedPrediction, ["value", "unit", "sourceObservationIds"], "reportedPrediction")
  numberValue(request.reportedPrediction.value, "reported prediction")
  if (request.reportedPrediction.unit !== request.model.outputUnit) fail("reported prediction uses a different output unit")
  sources(request.reportedPrediction.sourceObservationIds, "reported prediction sources", false)
  arrayValue(request.features, "features")
  if (request.features.length !== request.model.terms.length) fail("every model term requires exactly one feature")

  const allSources = new Set<string>(request.reportedPrediction.sourceObservationIds)
  const featureIds = new Set<string>()
  let baselinePrediction = request.model.intercept
  let knownContributionSum = 0
  const directTerms = [request.model.intercept]
  const absentFeatureIds: string[] = []
  const contributions: DecisionExplanationReceipt["contributions"] = []

  for (let index = 0; index < request.features.length; index += 1) {
    const feature = request.features[index]!
    const term = request.model.terms[index]!
    exactObject(feature, ["id", "unit", "baselineValue", "baselineSourceObservationIds", "value", "sourceObservationIds", "absenceReason", "sensitivityDomain"], "feature")
    if (feature.id !== term.featureId || featureIds.has(feature.id) || feature.unit !== term.inputUnit) fail("feature order, identity or input unit differs from the model")
    featureIds.add(feature.id)
    numberValue(feature.baselineValue, "feature baseline")
    sources(feature.baselineSourceObservationIds, "baseline sources", false)
    sources(feature.sourceObservationIds, "feature sources", feature.value === null)
    for (const id of [...feature.baselineSourceObservationIds, ...feature.sourceObservationIds]) allSources.add(id)
    baselinePrediction = finiteResult(baselinePrediction + finiteResult(term.coefficient * feature.baselineValue))
    let contribution: number | null = null
    if (feature.value === null) {
      textValue(feature.absenceReason, "absenceReason", 2048)
      absentFeatureIds.push(feature.id)
    } else {
      numberValue(feature.value, "feature value")
      if (feature.absenceReason !== null) fail("an observed feature cannot declare absence")
      contribution = finiteResult(term.coefficient * finiteResult(feature.value - feature.baselineValue))
      knownContributionSum = finiteResult(knownContributionSum + contribution)
      directTerms.push(finiteResult(term.coefficient * feature.value))
    }

    let sensitivity: DecisionExplanationReceipt["contributions"][number]["sensitivity"] = null
    if (feature.sensitivityDomain !== null) {
      exactObject(feature.sensitivityDomain, ["minimum", "maximum"], "sensitivityDomain")
      const { minimum, maximum } = feature.sensitivityDomain
      numberValue(minimum, "sensitivity minimum")
      numberValue(maximum, "sensitivity maximum")
      if (minimum > maximum || feature.baselineValue < minimum || feature.baselineValue > maximum
        || (feature.value !== null && (feature.value < minimum || feature.value > maximum))) fail("sensitivity domain must be ordered and contain the baseline and observed value")
      const first = finiteResult(term.coefficient * finiteResult(minimum - feature.baselineValue))
      const last = finiteResult(term.coefficient * finiteResult(maximum - feature.baselineValue))
      sensitivity = {
        domain: { minimum, maximum },
        predictionChangeFromBaseline: { minimum: Math.min(first, last), maximum: Math.max(first, last) },
      }
    }
    contributions.push({
      featureId: feature.id,
      inputUnit: feature.unit,
      baselineValue: feature.baselineValue,
      value: feature.value,
      contribution,
      baselineSourceObservationIds: [...feature.baselineSourceObservationIds],
      sourceObservationIds: [...feature.sourceObservationIds],
      absenceReason: feature.absenceReason,
      sensitivity,
    })
  }
  if (allSources.size > 1024) fail("combined source lineage exceeds 1024 identities")
  if (request.inputObservationIds.length !== allSources.size || request.inputObservationIds.some((id) => !allSources.has(id))) fail("inputObservationIds must exactly cover all source references")
  const knownSubtotal = finiteResult(baselinePrediction + knownContributionSum)
  const partial = absentFeatureIds.length > 0
  const reconstructedPrediction = partial ? null : knownSubtotal
  const reconstructionResidual = reconstructedPrediction === null ? null : finiteResult(request.reportedPrediction.value - reconstructedPrediction)
  // Evaluate f(x) independently of the baseline/delta decomposition: cancellation
  // in (x-baseline) must never certify an incorrect reported prediction.
  const directPrediction = partial ? null : compensatedSum(directTerms)
  const reportedPredictionResidual = directPrediction === null ? null : finiteResult(request.reportedPrediction.value - directPrediction)
  const decompositionResidual = directPrediction === null || reconstructedPrediction === null ? null : finiteResult(reconstructedPrediction - directPrediction)
  const receipt: Omit<DecisionExplanationReceipt, "contentDigest"> = {
    contract: "governed-decision-explanation.receipt.v1",
    tenantId: request.tenantId,
    explanationId: request.explanationId,
    inputDigest: `sha256:${hashCanonical(request)}`,
    modelId: request.model.id,
    modelVersion: request.model.version,
    modelContentDigest: request.modelContentDigest,
    baselineId: request.baselineId,
    outputUnit: request.model.outputUnit,
    method: "additive-linear-decomposition-with-direct-check",
    baselinePrediction,
    contributions,
    knownContributionSum,
    knownSubtotal,
    reconstructedPrediction,
    reportedPrediction: request.reportedPrediction.value,
    reconstructionResidual,
    directPrediction,
    reportedPredictionResidual,
    decompositionResidual,
    absoluteTolerance: request.absoluteTolerance,
    consistency: partial ? "PARTIAL" : Math.abs(reportedPredictionResidual!) <= request.absoluteTolerance && Math.abs(decompositionResidual!) <= request.absoluteTolerance ? "CONSISTENT" : "INCONSISTENT",
    coverage: { isPartial: partial, absentFeatureIds },
    sourceObservationIds: [...allSources].sort(),
    limitations: [
      "This is additive algebra for the supplied linear model, not SHAP, causal attribution, or evidence that the model predicts reality accurately.",
      "Arithmetic uses IEEE-754 binary64. An independently evaluated model with compensated summation checks both the reported prediction and the baseline decomposition; products and subtractions can still lose precision. Consistency within a caller tolerance is not a proof of exact real arithmetic.",
      "Sensitivity domains are caller-declared scenario bounds, not probability distributions or confidence intervals; features are varied independently.",
      "Input correlations, interactions, nonlinear thresholds, and extrapolation validity require a separate model and validation contract.",
      "Model, baseline, and source identities are caller-declared. Content binding proves reproducibility, while retained-evidence verification and admission remain separate governed operations.",
      ...(partial ? ["Absent feature contributions remain unknown. The known subtotal retains the baseline at absent features and must not be used as a complete prediction."] : []),
    ],
    standing: "UNADMITTED",
    authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES",
    measurementSupportEstablished: false,
  }
  return { ...receipt, contentDigest: `sha256:${hashCanonical(receipt)}` }
}

function validateModel(model: DecisionExplanationModel): void {
  exactObject(model, ["id", "version", "kind", "outputUnit", "intercept", "terms"], "model")
  textValue(model.id, "model id")
  textValue(model.version, "model version")
  textValue(model.outputUnit, "model output unit")
  if (model.kind !== "additive-linear") fail("only additive-linear models are supported")
  numberValue(model.intercept, "model intercept")
  arrayValue(model.terms, "model terms")
  if (model.terms.length < 1 || model.terms.length > MAX_FEATURES) fail("model needs from 1 through 128 terms")
  const seen = new Set<string>()
  for (const term of model.terms) {
    exactObject(term, ["featureId", "inputUnit", "coefficient"], "model term")
    textValue(term.featureId, "featureId")
    textValue(term.inputUnit, "inputUnit")
    numberValue(term.coefficient, "coefficient")
    if (seen.has(term.featureId)) fail("model feature identities must be unique")
    seen.add(term.featureId)
  }
}

function exactObject(value: unknown, keys: string[], label: string): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) fail(`${label} must be a plain object`)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Reflect.ownKeys(value).length !== keys.length || keys.some((key) => !descriptors[key] || !("value" in descriptors[key]!) || !descriptors[key]!.enumerable)) fail(`${label} must have exactly the documented data fields`)
}

function arrayValue(value: unknown, label: string): asserts value is unknown[] {
  if (!Array.isArray(value)) fail(`${label} must be an array`)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (value.length > 1024 || Reflect.ownKeys(value).length !== value.length + 1
    || Array.from({ length: value.length }, (_, i) => descriptors[String(i)]).some((field) => !field || !("value" in field) || !field.enumerable)) fail(`${label} must contain only bounded ordered data values`)
}

function textValue(value: unknown, label: string, limit = 256): asserts value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > limit || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) fail(`${label} must be bounded nonempty text`)
}

function numberValue(value: unknown, label: string): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${label} must be finite`)
}

function compensatedSum(terms: readonly number[]): number {
  let sum = 0
  let correction = 0
  for (const term of terms) {
    const next = finiteResult(sum + term)
    correction = finiteResult(correction + (Math.abs(sum) >= Math.abs(term) ? (sum - next) + term : (term - next) + sum))
    sum = next
  }
  return finiteResult(sum + correction)
}

function finiteResult(value: number): number {
  if (!Number.isFinite(value)) fail("model arithmetic overflowed")
  return Object.is(value, -0) ? 0 : value
}

function sources(value: readonly string[], label: string, allowEmpty: boolean, maximum = 128): void {
  arrayValue(value, label)
  if (value.length > maximum || (!allowEmpty && value.length === 0)) fail(`${label} must contain bounded lineage`)
  const unique = new Set<string>()
  for (const id of value) {
    textValue(id, label)
    if (unique.has(id)) fail(`${label} must contain unique identities`)
    unique.add(id)
  }
}

function fail(message: string): never {
  throw new FoundationError("decision-explanation", message)
}
