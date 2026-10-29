import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { pilotRehearsalCases } from "../src/pilot/rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { fileURLToPath } from "node:url"

export { capabilityCatalog } from "../src/capabilities/catalog"

export const tenantId = "tenant-catalog-public"
export const ids = ["adapter.stac.pydantic", "spatial.rtree", "projection.corridor-delay.julia", "cost.volume-breakpoint", "registration.rigid-correlated", "replay.recorded-multimodal"]
export const catalog = scalingTransformationCatalog(fileURLToPath(new URL("../", import.meta.url)))
export function setup(id:string) {
  const candidate=catalog.find(spec=>spec.id===id)!
  const input=structuredClone(["node","python","rust","julia"].flatMap(runtime=>pilotRehearsalCases(runtime as "node"|"python"|"rust"|"julia")).find(item=>item.transformationId===id)!.payload) as Record<string,unknown>
  let sources:string[]=[]
  if(id==="adapter.stac.pydantic") sources=["obs-retained-stac-document"]
  else if(id==="spatial.rtree") sources=(input.items as {sourceIds:string[]}[]).flatMap(row=>row.sourceIds)
  else if(id==="projection.corridor-delay.julia") sources=input.sourceIds as string[]
  else if(id==="cost.volume-breakpoint") sources=(input.tiers as {sourceObservationId:string}[]).map(row=>row.sourceObservationId)
  else if(id==="registration.rigid-correlated") sources=[...(input.fit as {sourceObservationId:string}[]),...(input.heldOut as {sourceObservationId:string}[]),input.noise as {sourceObservationId:string}].map(row=>row.sourceObservationId)
  else sources=[...(input.clocks as {sourceObservationId:string}[]),...(input.calibrations as {sourceObservationId:string}[]),...(input.poses as {sourceObservationId:string}[])].map(row=>row.sourceObservationId).concat((input.observations as {sourceObservationId:string;association:{sourceObservationId:string|null}}[]).flatMap(row=>[row.sourceObservationId,...(row.association.sourceObservationId ? [row.association.sourceObservationId]:[])]))
  sources=[...new Set(sources)].sort()
  const payload={contract:"pilot.catalog-input.v1",tenantId,inputObservationIds:sources,input}
  const retained=sources.map(sourceId=>createRetainedObservationEnvelope(tenantId,id==="adapter.stac.pydantic"?{id:sourceId,contract:"pilot.stac-document-claim.v1",tenantId,sourceDigest:input.sourceDigest,sourceUrl:input.sourceUrl,feature:input.feature}:{id:sourceId,tenantId,partial:true,value:null}))
  const request=createRetainedObservationEnvelope(tenantId,createOperationsRequestObservation("request-catalog-public",tenantId,payload))
  const objects=new Map([...retained,request].map(item=>[item.objectKey,item]))
  const reference=(item:typeof request)=>({observationId:item.observationId,observationDigest:item.observationDigest})
  const submissionInput={tenantId,contractId:id,contractVersion:candidate.version,idempotencyKey:`catalog-public-${id}`,payload,sourceEvidence:retained.map(reference),requestEvidence:reference(request)}
  return {candidate,input,payload,objects,request,submissionInput}
}
