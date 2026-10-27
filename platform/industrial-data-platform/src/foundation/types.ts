export type Uncertainty = "measured" | "extracted" | "calculated" | "asserted"

export type Assurance = "local-development"

export type Point = {
  kind: "Point"
  coordinates: [number, number]
  role: "schematic" | "lon-lat-adapter" | "source-declared"
  referenceSystem: string | null
  datum: string | null
  realization: string | null
  epoch: string | null
  axisOrder: "lon,lat" | "lat,lon"
  unit: "degree" | "metre" | "millimetre"
  uncertainty: string
  geodetic: boolean
  convention: "schematic-display" | "longitude-then-latitude" | "source-declared"
  heightType: "ellipsoidal" | "CGVD2013" | "CGVD28" | "unknown"
}

export type LineString = {
  kind: "LineString"
  coordinates: [number, number][]
  role: "schematic" | "lon-lat-adapter"
  referenceSystem: string | null
  datum: string | null
  realization: string | null
  epoch: string | null
  axisOrder: "lon,lat" | "lat,lon"
  unit: "degree"
  uncertainty: string
  geodetic: boolean
  convention: "schematic-display" | "longitude-then-latitude"
  heightType: "unknown"
}

export type Geometry = Point | LineString

export type Assertion = {
  id: string
  workspaceId: string
  documentId: string
  documentHash: string
  subject: string
  predicate: string
  object: string
  uncertainty: Uncertainty
  scope: string
  nativeId: string
  provenance: string
  validAt: string
  geometry?: Geometry
  methodId: string
  runtimeId: string
  resultId: string
  corrects?: string
}

export type AssertionStatus =
  | "parsed"
  | "admitted"
  | "refused"
  | "superseded"
  | "revoked"

export type StoredAssertion = Assertion & {
  status: AssertionStatus
  supersededBy?: string
  decidedBy?: string
  decisionReason?: string
}

export type DocumentRecord = {
  id: string
  workspaceId: string
  title: string
  hash: string
  byteLength: number
  mediaType: string
  acquisitionId: string
  checkpointId: string
  permitId: string | null
  permitted: boolean
  capturedAt: string
}

export type Right = {
  id: string
  principalId: string
  workspaceId: string
  action: string
  policyGeneration: number
  grantedAt: string
  expiresAt: string
}

export type Session = {
  token: string
  principalId: string
  principalName: string
  workspaceId: string
  issuedAt: string
  expiresAt: string
  assurance: Assurance
}

export type Principal = {
  id: string
  name: string
  kind: string
  workspaceIds: string[]
}

export type PolicyOwner = {
  ownerPrincipalId: string
  policyGeneration: number
  statement: string
  source: string
}

export type ResultRecord = {
  resultId: string
  attemptId: string
  methodId: string
  runtimeId: string
  documentId: string
  inputHash: string
  outputHash: string
  assertionIds: string[]
  output: Assertion[]
}

export type ReleaseRecord = {
  id: string
  at: string
  by: string
  workspaceId: string
  kind: "engineering-qualification"
  production: "NO-GO"
  synthetic: true
  projectionGeneration: number
  journalSeq: number
  assertionIds: string[]
  documentHashes: { documentId: string; hash: string }[]
  note: string
}

export type ProjectionRecord = {
  assertionId: string
  workspaceId: string
  subject: string
  predicate: string
  object: string
  uncertainty: Uncertainty
  documentId: string
  documentHash: string
  searchText: string
}

export type JournalEvent = {
  seq: number
  prev: string
  at: string
  type: string
  body: Record<string, unknown>
  hash: string
}
