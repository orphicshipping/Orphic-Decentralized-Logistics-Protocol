import { FoundationError, canonical, hashCanonical, sha256 } from "../foundation/canonical"

export const CARRIER_SAFER_TRANSFORMATIONS = {
  "carrier.safer-extract": { version: "carrier.safer-extract.v1", entrypoint: "src/logistics/carrier-safer.ts", inputSchema: "carrier.safer-extract.request.v1", outputSchema: "carrier.safer-extract.receipt.v1" },
} as const

type Obj = Record<string, unknown>
export type CarrierSaferRequest = {
  contract: "carrier.safer-extract.request.v1"; tenantId: string; operationId: string
  inputObservationIds: string[]; sourceObservationIds: string[]; conflictsWith: string[]; partial: boolean
  documentLocator: string | null; retrievedAt: string | null; expectedUsdot: string | null; rawDocumentHtml: string
}
type Node = { tag: string; start: number; end: number; table: number | null; row: number | null; children: (Node | string)[] }
type Cell = { node: Node; table: number; row: number; index: number; text: string }
type Candidate = { rawText: string; normalizedText: string; value: string | number | null; absenceReason: string | null; provenance: Obj }
type Field = { value: string | number | null; status: "PRESENT" | "ABSENT" | "INVALID" | "CONFLICTING"; candidates: Candidate[] }
const LABELS: Record<string, string> = {
  "USDOT NUMBER": "usdot", "USDOT STATUS": "usdotStatus", "ENTITY TYPE": "entityType", "LEGAL NAME": "legalName", "DBA NAME": "dbaName",
  "OPERATING AUTHORITY STATUS": "operatingAuthorityStatus", "OPERATING STATUS": "operatingAuthorityStatus", "POWER UNITS": "powerUnits", "DRIVERS": "drivers",
  "OUT OF SERVICE DATE": "outOfServiceDate", "MCS-150 FORM DATE": "mcs150FormDate", "MCS-150 DATE": "mcs150FormDate", "SAFETY RATING": "safetyRating",
  "SAFETY RATING DATE": "safetyRatingDate", "RATING DATE": "safetyRatingDate", "REVIEW DATE": "safetyReviewDate", "LATEST UPDATE": "latestUpdate",
}
const FIELDS = [...new Set(Object.values(LABELS))]
const COUNTS = new Set(["powerUnits", "drivers"]), DATES = new Set(["outOfServiceDate", "mcs150FormDate", "safetyRatingDate", "safetyReviewDate", "latestUpdate"])
const REQUIRED = ["usdot", "legalName", "entityType", "usdotStatus", "operatingAuthorityStatus", "powerUnits", "drivers"]
const BLOCKED = new Set(["script", "style", "template", "noscript", "textarea", "title", "xmp", "iframe", "noembed", "noframes"]), VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"])
const USDOT = /^[1-9][0-9]{0,8}$/

/** Supported retained table-label HTML only. No fetching, DOM execution or carrier approval. */
export function executeCarrierSafer(id: string, payload: unknown) {
  inspect(payload)
  if (id !== "carrier.safer-extract") fail("Unsupported SAFER operation.")
  const request = object(structuredClone(payload)); exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "sourceObservationIds", "conflictsWith", "partial", "documentLocator", "retrievedAt", "expectedUsdot", "rawDocumentHtml"])
  if (request.contract !== CARRIER_SAFER_TRANSFORMATIONS[id].inputSchema) fail("Exact versioned SAFER contract required.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId), sources = identities(request.sourceObservationIds), conflicts = identities(request.conflictsWith, true), inputs = identities(request.inputObservationIds)
  const refs = [...new Set([...sources, ...conflicts])].sort(); if (canonical(inputs) !== canonical(refs)) fail("Input lineage must exactly equal source/conflict references.")
  if (typeof request.partial !== "boolean") fail("Document partiality must be explicit.")
  if (request.documentLocator !== null && (typeof request.documentLocator !== "string" || !request.documentLocator.trim() || request.documentLocator.length > 2048 || /[\r\n]/.test(request.documentLocator))) fail("Document locator is a bounded single-line declaration or null.")
  if (request.retrievedAt !== null) utc(request.retrievedAt)
  if (request.expectedUsdot !== null && (typeof request.expectedUsdot !== "string" || !USDOT.test(request.expectedUsdot))) fail("Expected USDOT requires 1–9 canonical positive digits or null.")
  if (typeof request.rawDocumentHtml !== "string" || !request.rawDocumentHtml.length || Buffer.byteLength(request.rawDocumentHtml) > 40 * 1024 || Buffer.from(request.rawDocumentHtml).toString("utf8") !== request.rawDocumentHtml || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(request.rawDocumentHtml)) fail("Source must contain one to40KiB exact Unicode scalar UTF-8 HTML text.")
  const raw = request.rawDocumentHtml, parsed = cells(raw), fields = Object.fromEntries(FIELDS.map((key) => [key, { value: null, status: "ABSENT", candidates: [] } as Field])), unrecognizedLabels: Obj[] = [], reasons: string[] = []
  for (const row of parsed.rows) {
    for (let i = 0; i < row.length; i++) {
      const label = labelText(row[i].text), field = LABELS[label]
      if (!field) { if (row[i].node.tag === "th" && row[i].text.trim()) unrecognizedLabels.push({ label: row[i].text, tableIndex: row[i].table, rowIndex: row[i].row, cellIndex: row[i].index }); continue }
      const following = row[i + 1], candidate = readCandidate(field, following && !LABELS[labelText(following.text)] ? following : null, row[i], raw)
      if (fields[field].candidates.length >= 8) fail("More than eight occurrences of a supported SAFER label; no truncation.")
      fields[field].candidates.push(candidate)
    }
  }
  for (const field of FIELDS) {
    const item = fields[field], known = item.candidates.filter((value) => value.absenceReason === null), variants = new Set(known.map((value) => canonical(value.value)))
    if (variants.size > 1 || known.length && known.length !== item.candidates.length) item.status = "CONFLICTING"
    else if (item.candidates.some((value) => value.absenceReason?.startsWith("INVALID") || value.absenceReason?.startsWith("UNSUPPORTED"))) item.status = "INVALID"
    else if (known.length) { item.status = "PRESENT"; item.value = known[0].value }
  }
  const identityBinding = fields.usdot.status !== "PRESENT" ? "UNRESOLVED" : request.expectedUsdot === null ? "UNBOUND" : request.expectedUsdot === fields.usdot.value ? "MATCHED_DECLARATION" : "MISMATCH"
  if (request.partial) reasons.push("SOURCE_DOCUMENT_DECLARED_PARTIAL")
  if (conflicts.length) reasons.push("SOURCE_DOCUMENT_DECLARED_CONFLICTS")
  if (request.retrievedAt === null) reasons.push("RETRIEVAL_TIME_UNKNOWN")
  if (identityBinding !== "MATCHED_DECLARATION") reasons.push(`USDOT_IDENTITY_${identityBinding}`)
  if (!parsed.rows.length) reasons.push("NO_SUPPORTED_TABLE_ROWS")
  for (const field of REQUIRED) if (fields[field].status !== "PRESENT") reasons.push(`${field}:${fields[field].status}`)
  for (const field of FIELDS.filter((field) => !REQUIRED.includes(field))) if (["CONFLICTING", "INVALID"].includes(fields[field].status)) reasons.push(`${field}:${fields[field].status}`)
  if (parsed.structuralIssues.length) reasons.push("HTML_STRUCTURE_AMBIGUOUS")
  if (/sorry,\s*no records matching|begin:\s*no records found error/i.test(parsed.visibleText)) reasons.push("SOURCE_REPORTS_NO_MATCH")
  const usdotStatus = fields.usdotStatus.value, authorityStatus = fields.operatingAuthorityStatus.value
  if (typeof usdotStatus === "string" && !["ACTIVE", "INACTIVE", "OUT-OF-SERVICE"].includes(usdotStatus.toUpperCase())) reasons.push("USDOT_STATUS_UNRECOGNIZED")
  if (typeof authorityStatus === "string" && !["AUTHORIZED FOR PROPERTY", "AUTHORIZED FOR PASSENGER", "AUTHORIZED FOR PROPERTY AND PASSENGER", "NOT AUTHORIZED", "OUT-OF-SERVICE", "ACTIVE", "INACTIVE"].includes(authorityStatus.toUpperCase())) reasons.push("OPERATING_AUTHORITY_STATUS_UNRECOGNIZED")
  const body = {
    contract: "carrier.safer-extract.receipt.v1", tenantId, operationId, inputDigest: digest(request), sourceObservationIds: refs,
    status: reasons.length ? "HELD" : "EXTRACTED", partial: reasons.length > 0, reasons,
    document: { locator: request.documentLocator, retrievedAt: request.retrievedAt, rawUtf8Digest: `sha256:${sha256(raw)}`, rawByteCount: Buffer.byteLength(raw), sourceDeclaredPartial: request.partial, supportedProfile: "safer-labelled-table-cells.v1", tableCount: parsed.tableCount, structuralIssues: parsed.structuralIssues },
    fields, identity: { expectedUsdot: request.expectedUsdot, reportedUsdot: fields.usdot.value, binding: identityBinding, sourceIdentityAuthenticated: false },
    coverage: { recognizedFields: FIELDS.filter((field) => fields[field].status === "PRESENT").length, supportedFieldCount: FIELDS.length, unrecognizedLabels, documentCompletenessEstablished: false, unknownFieldsInferred: false },
    interpretation: { usdotStatusReported: usdotStatus, operatingAuthorityStatusReported: authorityStatus, carrierApproved: false, safetyRatingVerified: false, operatingAuthorityVerified: false, historicalStateEstablished: false },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: ["Only supplied labelled table cells are parsed. No FMCSA endpoint, search form, linked document, script, stylesheet or URL is executed or fetched.", "Reported ACTIVE or authorization text is retained source content, not carrier approval, current regulatory authority, insurance, commercial rights or independent verification.", "Missing, unrecognized, invalid and conflicting cells remain distinct; count zero is not substituted for absence. Source-declared None is not a verified absence of an order.", "The supported profile is not a browser DOM or the complete SAFER site. Inspection/crash statistics, positional unlabelled review tables, free-text update banners and operating classifications are not inferred.", "Character and UTF-8 byte ranges bind the exact supplied value cell; parsed display text has explicit whitespace/entity normalization. Retrieval time is declared metadata, not an FMCSA effective date."],
  }
  inspect(body, true); return { ...body, contentDigest: digest(body) }
}

function readCandidate(field: string, value: Cell | null, label: Cell, raw: string): Candidate {
  const cell = value ?? label, rawText = value?.text ?? "", normalizedText = rawText.replace(/\s+/g, " ").trim(), source = raw.slice(cell.node.start, cell.node.end)
  let decoded: string | number | null = normalizedText || null, absenceReason: string | null = !value ? "VALUE_CELL_ABSENT" : !normalizedText ? "EMPTY" : null
  if (normalizedText && /^(?:--|N\/A|NOT AVAILABLE|NOT REPORTED)$/i.test(normalizedText)) { decoded = null; absenceReason = "SOURCE_PLACEHOLDER" }
  if (absenceReason === null && field === "usdot" && !USDOT.test(normalizedText)) { decoded = null; absenceReason = "INVALID_USDOT_IDENTITY" }
  if (absenceReason === null && COUNTS.has(field)) {
    if (!/^(?:0|[1-9][0-9]*|[1-9][0-9]{0,2}(?:,[0-9]{3})+)$/.test(normalizedText) || !Number.isSafeInteger(Number(normalizedText.replaceAll(",", "")))) { decoded = null; absenceReason = "INVALID_NONNEGATIVE_COUNT" }
    else decoded = Number(normalizedText.replaceAll(",", ""))
  }
  if (absenceReason === null && DATES.has(field)) {
    if (/^none$/i.test(normalizedText)) { decoded = null; absenceReason = "NONE_REPORTED" }
    else {
      const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(normalizedText), iso = match && `${match[3]}-${match[1]}-${match[2]}`
      if (!iso || !Number.isFinite(Date.parse(`${iso}T00:00:00.000Z`)) || new Date(`${iso}T00:00:00.000Z`).toISOString().slice(0, 10) !== iso) { decoded = null; absenceReason = "INVALID_CALENDAR_DATE" }
      else decoded = iso
    }
  }
  return { rawText, normalizedText, value: decoded, absenceReason, provenance: { tableIndex: cell.table, rowIndex: cell.row, labelCellIndex: label.index, valueCellIndex: value?.index ?? null, startCharacter: cell.node.start, endCharacter: cell.node.end, startUtf8Byte: Buffer.byteLength(raw.slice(0, cell.node.start)), endUtf8Byte: Buffer.byteLength(raw.slice(0, cell.node.end)), rawCellDigest: `sha256:${sha256(source)}`, normalization: "HTML_ENTITIES_AND_WHITESPACE" } }
}

/** Small inert tokenizer with bounded tree construction and HTML's optional td/th/tr closes. */
function cells(raw: string) {
  const root: Node = { tag: "root", start: 0, end: raw.length, table: null, row: null, children: [] }, stack = [root], nodes: Node[] = [], issues: string[] = []; let position = 0, tables = 0, rows = 0, tokens = 0
  const near = (tag: string): Node | undefined => [...stack].reverse().find((node) => node.tag === tag)
  const close = (index: number, impliedEnd: number, explicitEnd = impliedEnd) => { while (stack.length > index) { const node = stack.pop()!; node.end = stack.length === index ? explicitEnd : impliedEnd } }
  while (position < raw.length) {
    if (++tokens > 4096) fail("HTML token budget exceeded.")
    if (raw[position] !== "<") { const next = raw.indexOf("<", position); const end = next < 0 ? raw.length : next; stack.at(-1)!.children.push(decode(raw.slice(position, end))); position = end; continue }
    if (raw.startsWith("<!--", position)) { const end = raw.indexOf("-->", position + 4); if (end < 0) fail("Unterminated HTML comment."); position = end + 3; continue }
    const start = position, match = /^<(\/?)([A-Za-z][A-Za-z0-9:-]*)(?=[\t\n\f\r />])/.exec(raw.slice(position))
    if (!match) { if (/^<!doctype\s/i.test(raw.slice(position))) { const end = tagEnd(raw, position); position = end; continue } fail("Unsupported/ambiguous HTML markup.") }
    const tag = match[2].toLowerCase(), end = tagEnd(raw, position); position = end
    if (match[1]) { const index = stack.findLastIndex((node) => node.tag === tag); if (index > 0) close(index, start, end); else if (!VOID.has(tag)) issues.push(`UNMATCHED_CLOSE:${tag}`); continue }
    if (tag === "plaintext") { position = raw.length; continue }
    if (BLOCKED.has(tag)) { position = tag === "template" ? templateEnd(raw, end) : rawBlockEnd(raw, end, tag); continue }
    const table = near("table")
    if (["td", "th", "tr"].includes(tag)) {
      const existing = stack.findLastIndex((node) => node.table === table?.table && (tag === "tr" ? node.tag === "tr" : ["td", "th"].includes(node.tag)))
      if (existing > 0) close(existing, start)
    }
    const node: Node = { tag, start, end, table: tag === "table" ? tables++ : near("table")?.table ?? null, row: tag === "tr" ? rows++ : [...stack].reverse().find((item) => item.tag === "tr" && item.table === (near("table")?.table ?? null))?.row ?? null, children: [] }
    stack.at(-1)!.children.push(node); nodes.push(node)
    if (nodes.length > 2048) fail("HTML element budget exceeded.")
    if (!VOID.has(tag) && !/\/\s*>$/.test(raw.slice(start, end))) { stack.push(node); if (stack.length > 32) fail("HTML depth exceeds32.") }
  }
  if (stack.some((node) => ["table", "tr", "td", "th"].includes(node.tag))) issues.push("UNCLOSED_TABLE_STRUCTURE")
  close(1, raw.length)
  const text = (node: Node, nestedTable = false): string => node.children.map((child) => typeof child === "string" ? child : child.tag === "table" && nestedTable ? " " : child.tag === "br" ? " " : text(child, nestedTable)).join("").replace(/\s+/g, " ").trim()
  const groups = new Map<number, Cell[]>()
  for (const node of nodes.filter((node) => ["td", "th"].includes(node.tag) && node.table !== null && node.row !== null)) { const group = groups.get(node.row!) ?? []; group.push({ node, table: node.table!, row: node.row!, index: group.length, text: text(node, true) }); groups.set(node.row!, group) }
  return { rows: [...groups.values()], tableCount: tables, structuralIssues: [...new Set(issues)], visibleText: text(root) }
}
function rawBlockEnd(raw: string, start: number, tag: string): number {
  const pattern = new RegExp(`</${tag}[\\t\\n\\f\\r ]*>`, "ig"); pattern.lastIndex = start
  const closing = pattern.exec(raw); if (!closing) fail("Unterminated inert raw-text block.")
  if (tag === "script" && raw.slice(start, closing.index).includes("<!--")) fail("Script escape/comment syntax exceeds the supported inert profile.")
  return closing.index + closing[0].length
}
function templateEnd(raw: string, start: number): number {
  let position = start, tokens = 0
  while (position < raw.length) {
    if (++tokens > 2048) fail("Inert template exceeds token budget.")
    const next = raw.indexOf("<", position); if (next < 0) break
    if (raw.startsWith("<!--", next)) { const end = raw.indexOf("-->", next + 4); if (end < 0) fail("Unterminated inert template comment."); position = end + 3; continue }
    const match = /^<(\/?)([A-Za-z][A-Za-z0-9:-]*)(?=[\t\n\f\r />])/.exec(raw.slice(next)); if (!match) fail("Unsupported markup inside inert template.")
    const tag = match[2].toLowerCase(), end = tagEnd(raw, next); position = end
    if (tag === "template") {
      if (!match[1]) fail("Nested inert templates exceed the supported table profile.")
      if (!/^<\/template[\t\n\f\r ]*>$/i.test(raw.slice(next, end))) fail("Unsupported inert template end tag.")
      return end
    }
    if (!match[1] && tag === "plaintext") fail("Plaintext cannot establish an inert template end.")
    if (!match[1] && BLOCKED.has(tag)) position = rawBlockEnd(raw, end, tag)
  }
  return fail("Unterminated inert template.")
}
function tagEnd(raw: string, start: number): number { let quote: string | null = null; for (let i = start + 1; i < raw.length; i++) { const c = raw[i]; if (quote !== null) { if (c === quote) quote = null } else if (c === "'" || c === '"') quote = c; else if (c === ">") return i + 1; else if (c === "<") fail("Ambiguous angle bracket in HTML tag.") } return fail("Unterminated HTML tag.") }
function decode(raw: string): string { return raw.replace(/&([^;\s]{1,16});/g, (_whole, entity: string) => { const known: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }; if (Object.hasOwn(known, entity)) return known[entity]; const match = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(entity); if (!match) fail("Unsupported HTML entity; no silent substitution."); const point = parseInt(match[1] ?? match[2], match[1] ? 16 : 10); if (!Number.isSafeInteger(point) || point === 0 || point > 0x10ffff || point >= 0xd800 && point <= 0xdfff) fail("Invalid Unicode scalar entity."); return String.fromCodePoint(point) }) }
function labelText(value: string): string { return value.replace(/\s+/g, " ").trim().replace(/\s*:\s*$/, "").toUpperCase() }
function object(value: unknown): Obj { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain SAFER JSON object required."); return value as Obj }
function exact(value: Obj, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing SAFER request field.") }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Bounded stable identity required."); return value }
function identities(value: unknown, empty = false): string[] { if (!Array.isArray(value) || value.length < (empty ? 0 : 1) || value.length > 32) fail("Source ID list requires1..32 unique identities."); const result = value.map(identity); if (new Set(result).size !== result.length) fail("Duplicate source identity."); return result.sort() }
function utc(value: unknown): string { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Exact millisecond UTC calendar instant required."); return value }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("carrier-safer-invalid", message) }
function inspect(value: unknown, output = false): void {
  let count = 0; const active = new Set<object>(), rootTenant = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  const visit = (x: unknown, depth: number): void => {
    if (++count > 12_000 || depth > 24) fail("SAFER JSON exceeds structural bounds.")
    if (x === null || typeof x === "boolean") return
    if (typeof x === "string") { if (Buffer.byteLength(x) > 40 * 1024 || Buffer.from(x).toString("utf8") !== x) fail("Oversized or invalid Unicode text."); return }
    if (typeof x === "number") { if (!Number.isFinite(x) || !Number.isSafeInteger(x)) fail("Only finite safe integer metadata accepted."); return }
    if (!x || typeof x !== "object" || active.has(x)) fail("Plain acyclic SAFER JSON required.")
    const descriptors = Object.getOwnPropertyDescriptors(x)
    if (Object.getOwnPropertySymbols(x).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("Accessors/symbols prohibited.")
    if (Array.isArray(x)) { if (Object.getPrototypeOf(x) !== Array.prototype || Object.keys(x).length !== x.length || Object.getOwnPropertyNames(x).length !== x.length + 1) fail("Dense ordinary arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Object.keys(x).length !== Object.getOwnPropertyNames(x).length) fail("Plain enumerable objects required.")
    active.add(x)
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) fail("Unsafe JSON key.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished", "carrierApproved", "safetyRatingVerified", "operatingAuthorityVerified"].includes(key) && descriptor.value !== false) fail("Authority/approval grants forbidden.")
      if (["standing", "admission"].includes(key) && descriptor.value !== "UNADMITTED") fail("Admission claims forbidden.")
      if (key === "tenantId" && descriptor.value !== rootTenant) fail("Nested tenant mismatch.")
      visit(descriptor.value, depth + 1)
    }
    active.delete(x)
  }
  visit(value, 0); if (Buffer.byteLength(canonical(value)) > (output ? 128 : 58) * 1024) fail("SAFER JSON exceeds retained/output byte bound.")
}
