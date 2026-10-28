import { FoundationError } from "../foundation/canonical"
import { sourceById } from "./inventory"
import { FIXED_HOSTS } from "./system"

export type Fetched = {
  body: Buffer
  contentType: string
  lastModified: string | null
  status: number
}

const REQUESTS: Record<string, { url: string; maxBytes: number }> = {
  "fmcsa-company-census": {
    url: "https://data.transportation.gov/resource/az4n-8mr2.json?$limit=1&$where=dot_number=%2780806%27&$select=dot_number,legal_name,business_org_desc,status_code,carrier_operation,phy_country,phy_state,power_units,total_drivers,mcs150_date,mcs150_mileage,mcs150_mileage_year,docket1prefix,docket1,docket1_status_code",
    maxBytes: 8192,
  },
  "eia-weekly-diesel": {
    url: "https://www.eia.gov/petroleum/gasdiesel/xls/psw18vwall.xls",
    maxBytes: 1_048_576,
  },
  "wb-pink-sheet": {
    url: "https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx",
    maxBytes: 1_048_576,
  },
  "cftc-cot": {
    url: "https://publicreporting.cftc.gov/resource/72hh-3qpy.json?$limit=5&$where=upper(commodity_name)=%27COPPER%27%20AND%20report_date_as_yyyy_mm_dd%20%3E=%20%272026-08-01T00:00:00.000%27%20AND%20report_date_as_yyyy_mm_dd%20%3C%20%272026-09-01T00:00:00.000%27&$select=market_and_exchange_names,report_date_as_yyyy_mm_dd,cftc_contract_market_code,commodity_name,open_interest_all,prod_merc_positions_long,prod_merc_positions_short,swap_positions_long_all,m_money_positions_long_all",
    maxBytes: 32768,
  },
}

export async function fetchFixed(sourceId: string): Promise<Fetched> {
  const source = sourceById(sourceId)
  const request = REQUESTS[sourceId]
  if (!request || source.status !== "eligible" || !source.endpoint) {
    throw new FoundationError("blocked-source", `${sourceId} is not fetched.`)
  }
  const url = new URL(request.url)
  if (!FIXED_HOSTS.includes(url.host as (typeof FIXED_HOSTS)[number])) {
    throw new FoundationError("fixed-host", `Host ${url.host} is not on the fixed-host list.`)
  }
  if (url.protocol !== "https:") {
    throw new FoundationError("fixed-host", "Only HTTPS is used.")
  }
  const deadline = AbortSignal.timeout(25_000)
  const response = await fetch(url, {
    redirect: "error",
    signal: deadline,
    headers: {
      accept: source.format,
      "user-agent": "NotationSystems-internal-qualification/0.1 (bounded source qualification; no redistribution)",
    },
  })
  try {
    deadline.throwIfAborted()
    if (response.status !== 200) {
      throw new FoundationError("transport", `${sourceId} returned HTTP ${response.status}.`, 502)
    }
    const declared = response.headers.get("content-length")
    if (declared !== null) {
      if (!/^[0-9]+$/.test(declared)) throw new FoundationError("transport", `${sourceId} returned an invalid Content-Length.`, 502)
      // Compare decimal digits without overflowing or parsing an arbitrarily
      // large integer. HTTP permits leading zeroes in this header.
      const normalized = declared.replace(/^0+(?=\d)/, ""), maximum = String(request.maxBytes)
      if (normalized.length > maximum.length || (normalized.length === maximum.length && normalized > maximum)) {
        throw new FoundationError("intake-limit", `${sourceId} declares a body above the ${request.maxBytes} byte bound.`, 413)
      }
    }
    const body = await readBoundedBody(response.body, sourceId, request.maxBytes, deadline)
    deadline.throwIfAborted()
    return {
      body,
      contentType: response.headers.get("content-type") ?? source.format,
      lastModified: response.headers.get("last-modified"),
      status: response.status,
    }
  } catch (error) {
    // Status/header/deadline failures can precede acquisition of a reader.
    // Cancellation is best effort and must not mask or indefinitely delay the
    // original failure if an underlying source never settles its cancel hook.
    if (response.body) void response.body.cancel(error).catch(() => undefined)
    throw error
  }
}

export async function readBoundedBody(body: ReadableStream<Uint8Array> | null, sourceId: string, maximum: number, deadline: AbortSignal): Promise<Buffer> {
  if (!body) return Buffer.alloc(0)
  const reader = body.getReader(), parts: Buffer[] = []
  let bytes = 0
  const cancel = () => { void reader.cancel(deadline.reason).catch(() => undefined) }
  deadline.addEventListener("abort", cancel, { once: true })
  try {
    deadline.throwIfAborted()
    while (true) {
      const next = await reader.read()
      deadline.throwIfAborted()
      if (next.done) break
      // Fetch may already have decompressed the response. Content-Length is
      // only an early wire-size guard; actual delivered bytes are always bound.
      if (next.value.byteLength > maximum - bytes) {
        throw new FoundationError("intake-limit", `${sourceId} returned more than the ${maximum} byte bound.`, 413)
      }
      bytes += next.value.byteLength
      parts.push(Buffer.from(next.value))
    }
    return Buffer.concat(parts, bytes)
  } catch (error) {
    void reader.cancel(error).catch(() => undefined)
    throw error
  } finally {
    deadline.removeEventListener("abort", cancel)
    reader.releaseLock()
  }
}
