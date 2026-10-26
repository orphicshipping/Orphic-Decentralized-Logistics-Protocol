import { createRequire } from "node:module"

import { FoundationError } from "../foundation/canonical"
import type { TrackedSource } from "./inventory"

const require = createRequire(import.meta.url)
const XLSX = require("@keep-lts/xlsx") as typeof import("@keep-lts/xlsx")

export type Presence = "PRESENT" | "EXPLICIT_NULL" | "OMITTED" | "MISSING_MARKER"

export type NativeField = {
  raw: string | null
  presence: Presence
  typed: string | number | null
  unit: string | null
}

export type ParsedRecord = {
  recordKey: string
  native: Record<string, NativeField>
  clocks: {
    validTime: string | null
    validTimeNote: string
    providerTime: string | null
  }
}

export type ParseResult = {
  outcome: "PARSED" | "NOT_RETURNED"
  records: ParsedRecord[]
  attribution: string
  note: string
}

const CENSUS_FIELDS = [
  "dot_number",
  "legal_name",
  "business_org_desc",
  "status_code",
  "carrier_operation",
  "phy_country",
  "phy_state",
  "power_units",
  "total_drivers",
  "mcs150_date",
  "mcs150_mileage",
  "mcs150_mileage_year",
  "docket1prefix",
  "docket1",
  "docket1_status_code",
] as const

const INTEGER_FIELDS = new Set(["power_units", "total_drivers"])

function field(raw: string | null, unit: string | null, typed: string | number | null, presence: Presence): NativeField {
  return { raw, presence, typed, unit }
}

function textField(value: unknown, unit: string | null = null): NativeField {
  if (value === undefined) return field(null, unit, null, "OMITTED")
  if (value === null) return field(null, unit, null, "EXPLICIT_NULL")
  return field(String(value), unit, String(value), "PRESENT")
}

export function parseCensus(bytes: Buffer): ParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(bytes.toString("utf8"))
  } catch {
    throw new FoundationError("quarantine", "Company Census response is not JSON.")
  }
  if (!Array.isArray(parsed)) {
    throw new FoundationError("quarantine", "Company Census response is not a row array.")
  }
  if (parsed.length === 0) {
    return {
      outcome: "NOT_RETURNED",
      records: [],
      attribution: "FMCSA Company Census, data.transportation.gov az4n-8mr2.",
      note: "The bounded query returned no row. That is not evidence the carrier does not exist.",
    }
  }
  if (parsed.length !== 1) {
    throw new FoundationError("quarantine", "Company Census selection returned more than the one requested USDOT.")
  }
  const row = parsed[0]
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new FoundationError("quarantine", "Company Census row is not an object.")
  }
  const record = row as Record<string, unknown>
  const unexpected = Object.keys(record).filter((key) => !CENSUS_FIELDS.includes(key as (typeof CENSUS_FIELDS)[number]))
  if (unexpected.length) {
    throw new FoundationError("quarantine", `Unexpected Company Census fields: ${unexpected.join(", ")}.`)
  }
  const native: Record<string, NativeField> = {}
  for (const key of CENSUS_FIELDS) {
    if (INTEGER_FIELDS.has(key) && record[key] !== undefined && record[key] !== null) {
      const text = String(record[key])
      if (!/^\d+$/.test(text)) {
        throw new FoundationError("quarantine", `${key} is not a nonnegative integer.`)
      }
      native[key] = field(text, "count", Number(text), "PRESENT")
      continue
    }
    native[key] = textField(record[key], key === "mcs150_mileage" ? "UNRESOLVED" : null)
  }
  const filing = native.mcs150_date
  if (filing.presence === "PRESENT" && filing.raw && !/^\d{8}$/.test(filing.raw)) {
    throw new FoundationError("quarantine", "mcs150_date is not an 8-digit filing date.")
  }
  return {
    outcome: "PARSED",
    records: [
      {
        recordKey: `usdot:${native.dot_number.raw}`,
        native,
        clocks: {
          validTime: null,
          validTimeNote: "UNOBSERVED. The filing date is a source field, not a validity interval.",
          providerTime: null,
        },
      },
    ],
    attribution: "FMCSA Company Census via data.transportation.gov dataset az4n-8mr2. License not established. Internal qualification only.",
    note: "Status codes are uninterpreted. This is not operating authority, insurance, or carrier history.",
  }
}

const EIA_DATES = ["2026-08-17", "2026-08-24", "2026-08-31"] as const
const MONTHS: Record<string, string> = {
  Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06",
  Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
}

function eiaDate(value: string): string | null {
  const match = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{2}), (\d{4})$/.exec(value.trim())
  if (!match) return null
  return `${match[3]}-${MONTHS[match[1]]}-${match[2]}`
}

export function parseEiaDiesel(bytes: Buffer): ParseResult {
  const book = XLSX.read(bytes, { type: "buffer" })
  const sheet = book.Sheets["Data 1"]
  if (!sheet) throw new FoundationError("quarantine", "EIA workbook has no Data 1 sheet.")
  const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, {
    header: 1,
    raw: false,
    defval: null,
  })
  const selected = new Map<string, string>()
  for (const row of rows) {
    const iso = eiaDate(String(row?.[0] ?? ""))
    if (!iso || !EIA_DATES.includes(iso as (typeof EIA_DATES)[number])) continue
    const price = row?.[1]
    if (price === null || price === undefined || price === "") {
      throw new FoundationError("quarantine", `EIA nationwide diesel is blank on ${iso}.`)
    }
    if (!/^\d+\.\d+$/.test(String(price))) {
      throw new FoundationError("quarantine", `EIA nationwide diesel on ${iso} is not a decimal dollar price.`)
    }
    selected.set(iso, String(price))
  }
  if (selected.size !== EIA_DATES.length) {
    throw new FoundationError(
      "quarantine",
      `EIA slice expected ${EIA_DATES.length} nationwide dates and found ${selected.size}. The window was not widened.`,
    )
  }
  return {
    outcome: "PARSED",
    records: EIA_DATES.map((iso) => ({
      recordKey: `eia:nus-diesel:${iso}`,
      native: {
        series: textField("EMD_EPD2D_PTE_NUS_DPG"),
        geography: textField("U.S."),
        product: textField("No 2 Diesel Retail, all types"),
        price: field(selected.get(iso) ?? null, "USD per gallon", selected.get(iso) ?? null, "PRESENT"),
      },
      clocks: {
        validTime: iso,
        validTimeNote: "Weekly observation date printed in the workbook. No timezone is added.",
        providerTime: null,
      },
    })),
    attribution: "U.S. Energy Information Administration, Weekly Retail Gasoline and Diesel Prices, psw18vwall.xls, Data 1 nationwide column.",
    note: "Three requested weeks only. Regional rows are not part of this slice.",
  }
}

const WB_START = "2024M01"
const WB_END = "2026M08"

function monthInWindow(code: string): boolean {
  return code >= WB_START && code <= WB_END && /^\d{4}M(0[1-9]|1[0-2])$/.test(code)
}

function wbValue(raw: string): NativeField {
  const text = raw.trim()
  if (text === "…" || text === "..." || text === "—" || text === "-" || text === "") {
    return field(text || null, null, null, text ? "MISSING_MARKER" : "OMITTED")
  }
  if (!/^-?\d+(\.\d+)?$/.test(text)) {
    throw new FoundationError("quarantine", `World Bank cell ${text} is neither a number nor a missing marker.`)
  }
  return field(text, null, Number(text), "PRESENT")
}

export function parsePinkSheet(bytes: Buffer): ParseResult {
  const book = XLSX.read(bytes, { type: "buffer" })
  const sheet = book.Sheets["Monthly Prices"]
  if (!sheet) throw new FoundationError("quarantine", "Pink Sheet workbook has no Monthly Prices sheet.")
  const rows = XLSX.utils.sheet_to_json<(string | null)[]>(sheet, { header: 1, raw: false, defval: null })
  const names = rows[4] ?? []
  const units = rows[5] ?? []
  const oil = names.findIndex((cell) => String(cell).trim() === "Crude oil, average")
  const copper = names.findIndex((cell) => String(cell).trim() === "Copper")
  if (oil < 0 || copper < 0) {
    throw new FoundationError("quarantine", "Pink Sheet headers for crude oil average and copper were not found.")
  }
  if (String(units[oil]).trim() !== "($/bbl)" || String(units[copper]).trim() !== "($/mt)") {
    throw new FoundationError("quarantine", "Pink Sheet units are not $/bbl and $/mt. No conversion is applied.")
  }
  const records: ParsedRecord[] = []
  for (const row of rows) {
    const code = String(row?.[0] ?? "")
    if (!monthInWindow(code)) continue
    const year = code.slice(0, 4)
    const month = code.slice(5, 7)
    const validTime = `${year}-${month}`
    const oilField = wbValue(String(row[oil] ?? ""))
    const copperField = wbValue(String(row[copper] ?? ""))
    oilField.unit = "USD per barrel"
    copperField.unit = "USD per metric ton"
    records.push(
      {
        recordKey: `wb:crude-oil-average:${validTime}`,
        native: { series: textField("Crude oil, average"), price: oilField },
        clocks: { validTime, validTimeNote: "Nominal monthly price. Knowledge time is the workbook update, not this month.", providerTime: "2026-10-02" },
      },
      {
        recordKey: `wb:copper:${validTime}`,
        native: { series: textField("Copper"), price: copperField },
        clocks: { validTime, validTimeNote: "Nominal monthly price. Country aggregates and monthly benchmarks are not facility output.", providerTime: "2026-10-02" },
      },
    )
  }
  if (records.length !== 64) {
    throw new FoundationError(
      "quarantine",
      `Pink Sheet window produced ${records.length} observations. The bound is 64 and the window was not widened.`,
    )
  }
  return {
    outcome: "PARSED",
    records,
    attribution: "World Bank Commodity Markets Pink Sheet, CMO-Historical-Data-Monthly.xlsx, updated 2026-10-02. CC BY 4.0.",
    note: "January 2024 through August 2026 only. September 2026 is present in the file and is not taken.",
  }
}

export function parseCftc(bytes: Buffer): ParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(bytes.toString("utf8"))
  } catch {
    throw new FoundationError("quarantine", "CFTC response is not JSON.")
  }
  if (!Array.isArray(parsed)) throw new FoundationError("quarantine", "CFTC response is not a row array.")
  if (parsed.length > 5) {
    throw new FoundationError("quarantine", "CFTC slice exceeds five weekly rows. Rows were not truncated.")
  }
  if (parsed.length === 0) {
    return {
      outcome: "NOT_RETURNED",
      records: [],
      attribution: "CFTC Commitments of Traders, disaggregated futures-only.",
      note: "No August 2026 COMEX copper row was returned.",
    }
  }
  const records: ParsedRecord[] = []
  for (const row of parsed) {
    if (!row || typeof row !== "object") throw new FoundationError("quarantine", "CFTC row is not an object.")
    const record = row as Record<string, unknown>
    const market = String(record.market_and_exchange_names ?? "")
    if (!market.startsWith("COPPER")) {
      throw new FoundationError("quarantine", "CFTC row is not a copper market.")
    }
    const date = String(record.report_date_as_yyyy_mm_dd ?? "")
    if (!date.startsWith("2026-08-")) {
      throw new FoundationError("quarantine", "CFTC row is outside August 2026.")
    }
    records.push({
      recordKey: `cftc:copper:${date.slice(0, 10)}`,
      native: {
        market: textField(market),
        contract: textField(record.cftc_contract_market_code),
        openInterest: textField(record.open_interest_all, "contracts"),
        producerLong: textField(record.prod_merc_positions_long, "contracts"),
        producerShort: textField(record.prod_merc_positions_short, "contracts"),
        swapLong: textField(record.swap_positions_long_all, "contracts"),
        managedMoneyLong: textField(record.m_money_positions_long_all, "contracts"),
      },
      clocks: {
        validTime: date.slice(0, 10),
        validTimeNote: "Weekly report date. Positioning is not a shipment and not a price forecast.",
        providerTime: null,
      },
    })
  }
  return {
    outcome: "PARSED",
    records,
    attribution: "CFTC public reporting, disaggregated futures-only, resource 72hh-3qpy.",
    note: "Participant-class aggregates only. No trader is identified.",
  }
}

export function parseSource(source: TrackedSource, bytes: Buffer): ParseResult {
  switch (source.id) {
    case "fmcsa-company-census":
      return parseCensus(bytes)
    case "eia-weekly-diesel":
      return parseEiaDiesel(bytes)
    case "wb-pink-sheet":
      return parsePinkSheet(bytes)
    case "cftc-cot":
      return parseCftc(bytes)
    default:
      throw new FoundationError("blocked-source", `${source.id} has no parser because it is not an eligible source.`)
  }
}
