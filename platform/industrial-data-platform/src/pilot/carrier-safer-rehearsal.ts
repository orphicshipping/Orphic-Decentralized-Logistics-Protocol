import type { PilotRehearsalCase } from "./rehearsal"
import type { CarrierSaferRequest } from "../logistics/carrier-safer"

/** Synthetic SAFER-shaped HTML, not an actual regulatory record. */
export function carrierSaferRehearsalCases(): PilotRehearsalCase[] {
  const payload: CarrierSaferRequest = {
    contract: "carrier.safer-extract.request.v1", tenantId: "pilot-huron-south", operationId: "pilot-safer-extraction",
    inputObservationIds: ["obs-pilot-safer-html"], sourceObservationIds: ["obs-pilot-safer-html"], conflictsWith: [], partial: true,
    documentLocator: "synthetic-carrier-snapshot", retrievedAt: "2026-10-27T12:00:00.000Z", expectedUsdot: "1234567",
    rawDocumentHtml: '<!DOCTYPE html><html><body><h1>Company Snapshot</h1><table><tr><th>Entity Type:</th><td>CARRIER</td></tr><tr><th>USDOT Status:</th><td>ACTIVE</td><th>Out of Service Date:</th><td>None</td></tr><tr><th>USDOT Number:</th><td>1234567</td></tr><tr><th>Operating Authority Status:</th><td>AUTHORIZED FOR PROPERTY</td></tr><tr><th>Legal Name:</th><td>SYNTHETIC TEST CARRIER</td></tr><tr><th>Power Units:</th><td>8</td><th>Drivers:</th><td>7</td></tr></table></body></html>',
  }
  return [{ transformationId: "carrier.safer-extract", outputKind: "artifact", payload }]
}
