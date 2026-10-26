import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const XLSX = require("@keep-lts/xlsx") as typeof import("@keep-lts/xlsx")

export function censusJson(name: string): string {
  return JSON.stringify([
    {
      dot_number: "80806",
      legal_name: name,
      business_org_desc: "CORPORATION",
      status_code: "A",
      carrier_operation: "A",
      phy_country: "US",
      phy_state: "AR",
      power_units: "1",
      total_drivers: "2",
      mcs150_date: "20250707",
      mcs150_mileage: "10",
      mcs150_mileage_year: "2024",
      docket1prefix: "MC",
      docket1: "135797",
      docket1_status_code: "A",
    },
  ])
}

export function fixtureBodies(): Map<string, Buffer> {
  const eia = XLSX.utils.aoa_to_sheet([
    ["Date", "Weekly U.S. No 2 Diesel Retail Prices  (Dollars per Gallon)"],
    ["Aug 17, 2026", "5.454"],
    ["Aug 24, 2026", "5.652"],
    ["Aug 31, 2026", "5.599"],
    ["Sep 07, 2026", "5.100"],
  ])
  const eiaBook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(eiaBook, eia, "Data 1")
  const names = Array.from({ length: 65 }, () => "")
  const units = Array.from({ length: 65 }, () => "")
  names[1] = "Crude oil, average"
  units[1] = "($/bbl)"
  names[64] = "Copper"
  units[64] = "($/mt)"
  const pinkRows: string[][] = [
    ["World Bank Commodity Price Data (The Pink Sheet)"],
    ["monthly prices in nominal US dollars"],
    ["monthly series"],
    ["Updated on October 02, 2026"],
    names,
    units,
  ]
  const cursor = new Date(Date.UTC(2024, 0, 1))
  while (pinkRows.length < 6 + 32) {
    const code = `${cursor.getUTCFullYear()}M${String(cursor.getUTCMonth() + 1).padStart(2, "0")}`
    const row = Array.from({ length: 65 }, () => "")
    row[0] = code
    row[1] = "80.1"
    row[64] = code === "2024M01" ? "…" : "9000"
    pinkRows.push(row)
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  const later = Array.from({ length: 65 }, () => "")
  later[0] = "2026M09"
  later[1] = "70"
  later[64] = "8000"
  pinkRows.push(later)
  const pinkSheet = XLSX.utils.aoa_to_sheet(pinkRows)
  const pinkBook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(pinkBook, pinkSheet, "Monthly Prices")
  return new Map([
    ["fmcsa-company-census", Buffer.from(censusJson("J B HUNT TRANSPORT INC"), "utf8")],
    ["eia-weekly-diesel", XLSX.write(eiaBook, { type: "buffer", bookType: "xls" }) as Buffer],
    ["wb-pink-sheet", XLSX.write(pinkBook, { type: "buffer", bookType: "xlsx" }) as Buffer],
    [
      "cftc-cot",
      Buffer.from(
        JSON.stringify([
          {
            market_and_exchange_names: "COPPER- #1 - COMMODITY EXCHANGE INC.",
            report_date_as_yyyy_mm_dd: "2026-08-04T00:00:00.000",
            cftc_contract_market_code: "085692",
            open_interest_all: "289395",
            prod_merc_positions_long: "1",
            prod_merc_positions_short: "2",
            swap_positions_long_all: "3",
            m_money_positions_long_all: "4",
          },
          {
            market_and_exchange_names: "COPPER- #1 - COMMODITY EXCHANGE INC.",
            report_date_as_yyyy_mm_dd: "2026-08-11T00:00:00.000",
            cftc_contract_market_code: "085692",
            open_interest_all: "297047",
            prod_merc_positions_long: "1",
            prod_merc_positions_short: "2",
            swap_positions_long_all: "3",
            m_money_positions_long_all: "4",
          },
        ]),
        "utf8",
      ),
    ],
  ])
}
