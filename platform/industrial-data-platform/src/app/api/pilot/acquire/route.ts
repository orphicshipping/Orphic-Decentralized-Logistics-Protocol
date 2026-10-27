import { isFoundationError } from "@/foundation/canonical"
import { prepareAcquisitionCapture } from "@/pilot/acquisition-capture"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { readPilotRequest } from "@/pilot/request-json"
import { POST as retainObservation } from "../observations/route"
import { POST as submitCompute } from "../compute/route"

export const dynamic = "force-dynamic"

/** Local payload intake composes the existing retention and compute authorities. No source URL is fetched. */
export async function POST(request: Request) {
  let source: Record<string, unknown> | null = null, retainedRequest: Record<string, unknown> | null = null
  let phase = "validation"
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:observation-retain", "pilot:compute", "pilot:compute-read"])
    const prepared = prepareAcquisitionCapture(principal.tenantId, await readPilotRequest(request, 128 * 1024))
    const call = (pathname: string, body: unknown) => new Request(new URL(pathname, request.url), {
      method: "POST", headers: { authorization: request.headers.get("authorization") ?? "",
        "x-tenant-id": principal.tenantId, "content-type": "application/json" }, body: JSON.stringify(body),
    })
    const failed = async (response: Response) => Response.json({ ...(await response.json() as Record<string, unknown>),
      phase, partialCapture: { source, request: retainedRequest }, jobMayExist: phase === "compute" && response.status >= 500,
    }, { status: response.status, headers: { "cache-control": "no-store" } })
    phase = "source-retention"
    const sourceResponse = await retainObservation(call("/api/pilot/observations", { observation: prepared.sourceObservation }))
    if (!sourceResponse.ok) return failed(sourceResponse)
    source = await sourceResponse.json() as Record<string, unknown>
    phase = "request-retention"
    const requestResponse = await retainObservation(call("/api/pilot/observations", { observation: prepared.requestObservation }))
    if (!requestResponse.ok) return failed(requestResponse)
    retainedRequest = await requestResponse.json() as Record<string, unknown>
    phase = "compute"
    const response = await submitCompute(call("/api/pilot/compute", {
      contractId: prepared.spec.id, contractVersion: prepared.spec.version, idempotencyKey: prepared.idempotencyKey,
      payload: prepared.payload,
      sourceEvidence: [{ observationId: source.observationId, observationDigest: source.observationDigest }],
      requestEvidence: { observationId: retainedRequest.observationId, observationDigest: retainedRequest.observationDigest },
    }))
    if (!response.ok) return failed(response)
    const execution = await response.json() as Record<string, unknown>
    return Response.json({ contract: "pilot.acquisition-capture.v1", tenantId: principal.tenantId, format: prepared.format,
      source, request: retainedRequest, ...execution, rawUtf8Digest: prepared.rawDigest,
      standing: "UNADMITTED", authoritative: false, measurementSupportEstablished: false,
      sourceAuthenticityEstablished: false, executionAuthorized: false,
    }, { status: response.status, headers: { "cache-control": "no-store", ...(response.headers.has("location") ? { location: response.headers.get("location")! } : {}) } })
  } catch (error) {
    return Response.json({ error: isFoundationError(error) ? error.code : "acquisition-failed",
      message: isFoundationError(error) ? error.message : "Acquisition did not establish a successful outcome.",
      phase, partialCapture: { source, request: retainedRequest }, jobMayExist: phase === "compute",
    }, { status: isFoundationError(error) ? error.http : 500, headers: { "cache-control": "no-store" } })
  }
}
