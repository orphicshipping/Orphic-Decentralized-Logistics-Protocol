import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import type { RegisteredTransformation } from "../scaling/contracts"
import { parseCapabilitySemantics, validateNativeCapabilitySemantics, type CapabilitySemantics } from "../capabilities/profiles"
import { evaluateVehicleRouting, type VehicleRoutingRequest } from "../logistics/vehicle-routing"
import { createRetainedObservationEnvelope, retainedObservationReferences } from "./governed-compute"
import type { WorkflowReference } from "./durable-workflow"

export const CORRIDOR_WORKFLOW = "abstract-corridor-assessment.v1" as const
export const CORRIDOR_STEPS = [
  { name: "abstract-spatial-selection", id: "spatial.rtree", version: "spatial.rtree.v1", runtime: "rust" },
  { name: "sampled-delay", id: "projection.corridor-delay.julia", version: "projection.corridor-delay.julia.v1", runtime: "julia" },
  { name: "routing-search", id: "routing.vehicle-routing", version: "routing.vehicle-routing.v1", runtime: "node" },
  { name: "routing-candidate-check", id: "routing.vehicle-routing", version: "routing.vehicle-routing.v1", runtime: "node" },
] as const
export type CorridorIndex = 0 | 1 | 2 | 3
export type CorridorBinding = { id: string; version: string; specDigest: string; runtime: string; imageDigest: string; resources: RegisteredTransformation["resources"] }
export type CorridorDefinition = {
  contract: "pilot.durable-workflow-definition.v1"; workflow: typeof CORRIDOR_WORKFLOW; planId: string; enabled: boolean; controllerServiceId: string
  scenario: WorkflowReference; mapping: WorkflowReference | null
  acquisition: { planId: string; runId: string; revision: number; checkpointDigest: string } | null
  implementations: CorridorBinding[]
  bounds: { maxLeaseAttempts: number; maxResumes: 1; maxDurationMs: number; maxChildJobs: 5; maxComputeAttempts: 15; reservedCpuMillis: number; peakMemoryMiB: number }
  sourceEvidence: WorkflowReference[]
}
export type CorridorSource = { sourceObservationIds: string[]; conflictsWith: string[]; partial: boolean }
export type CorridorScenario = {
  id: string; tenantId: string; contract: "pilot.abstract-corridor-scenario.v1"; source: CorridorSource
  spatialSemantics: CapabilitySemantics; corridorSemantics: CapabilitySemantics
  spatial: Record<string, unknown>; corridor: Record<string, unknown>; routing: VehicleRoutingRequest
}
export type CorridorMapping = {
  id: string; tenantId: string; contract: "pilot.abstract-corridor-mapping.v1"; scenarioDigest: string; source: CorridorSource
  policy: "EXPLICIT_ABSTRACT_SCENARIO_P10_P90_OUTWARD_SECONDS_V1"
  spatialFrame: string; corridorFrame: string; datum: "UNKNOWN"; height: "UNKNOWN"; epoch: "UNKNOWN"
  sampleItems: { itemId: string; sourceId: string }[]
  targetArcs: { target: number; from: string; to: string }[]
  interpretation: "DECLARED_SCENARIO_QUANTILE_BAND_NOT_PHYSICAL_OR_ROBUST_BOUND"
}
export type CorridorEvidence = { scenario: CorridorScenario; mapping: CorridorMapping | null }
export type CorridorHandoff = { contract: "pilot.abstract-corridor-handoff.v1"; status: "READY" | "HELD"; reasons: string[]; upstreamOutputDigests: string[]; scenario: WorkflowReference; mapping: WorkflowReference | null; source: CorridorSource; upstreamPartiality: { projectionCoverage: string | null; missingSourceIds: string[] }; units: { position: "abstract-corridor-coordinate"; delay: "h"; routing: "s" }; support: "DECLARED_ABSTRACT_ONLY"; physicalCompatibilityEstablished: false }
export const corridorDigest = (value: unknown) => `sha256:${hashCanonical(value)}`
function fail(message: string): never { throw new FoundationError("workflow-corridor", message, 409) }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("A plain corridor record is required."); return value as Record<string, unknown> }
function keys(value: unknown, names: string[]): Record<string, unknown> { const v=object(value); if(canonical(Object.keys(v).sort())!==canonical([...names].sort())) fail("Unexpected or absent closed corridor field."); return v }
function id(value: unknown): void { if(typeof value!=="string"||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("A bounded corridor identity is required.") }
function integer(value: unknown,min:number,max:number): void { if(!Number.isSafeInteger(value)||Number(value)<min||Number(value)>max) fail("The fixed corridor budget is exceeded.") }
const sorted = (values: string[]) => [...new Set(values)].sort()
function source(value: unknown): CorridorSource { const v=keys(value,["sourceObservationIds","conflictsWith","partial"]); if(typeof v.partial!=="boolean")fail("Explicit source partiality is required.");for(const name of ["sourceObservationIds","conflictsWith"]){const a=v[name];if(!Array.isArray(a)||a.length>16||new Set(a).size!==a.length)fail("Bounded unique source/conflict references required.");a.forEach(id)}return v as unknown as CorridorSource }
export function corridorBinding(spec: RegisteredTransformation): CorridorBinding {
  if(!spec.imageDigest||spec.resources.gpuCount!==0||spec.network!=="none")fail("Closed corridor methods require pinned CPU-only, no-network implementations.")
  return {id:spec.id,version:spec.version,specDigest:spec.specDigest,runtime:spec.runtime,imageDigest:spec.imageDigest,resources:structuredClone(spec.resources)}
}
export function validateCorridorDefinition(tenantId:string,value:unknown):CorridorDefinition {
  createRetainedObservationEnvelope(tenantId,{id:"corridor-definition-preflight",tenantId,definition:value})
  const v=keys(value,["contract","workflow","planId","enabled","controllerServiceId","scenario","mapping","acquisition","implementations","bounds","sourceEvidence"])
  if(v.contract!=="pilot.durable-workflow-definition.v1"||v.workflow!==CORRIDOR_WORKFLOW||typeof v.enabled!=="boolean")fail("Only the closed abstract corridor contract is accepted.")
  id(v.planId);id(v.controllerServiceId)
  const refs=retainedObservationReferences(v.sourceEvidence);if(refs.length<2||refs.length>16)fail("Corridor requires2..16 retained evidence references.")
  for(const name of ["scenario","mapping"]){if(v[name]===null&&name==="mapping")continue;const ref=retainedObservationReferences([v[name]])[0]!;if(!refs.some(r=>r.observationId===ref.observationId&&r.observationDigest===ref.observationDigest))fail("Scenario/mapping must be exact members of retained evidence.")}
  if(v.acquisition!==null){const a=keys(v.acquisition,["planId","runId","revision","checkpointDigest"]);id(a.planId);id(a.runId);integer(a.revision,1,1024);if(typeof a.checkpointDigest!=="string"||!/^sha256:[a-f0-9]{64}$/.test(a.checkpointDigest))fail("An exact acquisition checkpoint commitment is required.")}
  if(!Array.isArray(v.implementations)||v.implementations.length!==4)fail("Exactly four installed stage bindings are required.")
  for(const [index,raw]of v.implementations.entries()){const b=keys(raw,["id","version","specDigest","runtime","imageDigest","resources"]),s=CORRIDOR_STEPS[index];if(b.id!==s.id||b.version!==s.version||b.runtime!==s.runtime||typeof b.specDigest!=="string"||!/^[a-f0-9]{64}$/.test(b.specDigest)||typeof b.imageDigest!=="string"||!/^sha256:[a-f0-9]{64}$/.test(b.imageDigest))fail("A fixed stage implementation identity differs.");const r=keys(b.resources,["cpuMillis","memoryMiB","gpuCount","timeoutMs","maxConcurrency"]);for(const k of ["cpuMillis","memoryMiB","timeoutMs","maxConcurrency"])integer(r[k],1,1000000);if(r.gpuCount!==0)fail("No corridor GPU authorization exists.")}
  const b=keys(v.bounds,["maxLeaseAttempts","maxResumes","maxDurationMs","maxChildJobs","maxComputeAttempts","reservedCpuMillis","peakMemoryMiB"])
  integer(b.maxLeaseAttempts,1,5);integer(b.maxDurationMs,90000,900000)
  const impl=v.implementations as CorridorBinding[]
  if(b.maxResumes!==1||b.maxChildJobs!==5||b.maxComputeAttempts!==15||b.reservedCpuMillis!==3*(impl.reduce((n,s)=>n+s.resources.cpuMillis,0)+Math.max(...impl.map(s=>s.resources.cpuMillis)))||b.peakMemoryMiB!==2*Math.max(...impl.map(s=>s.resources.memoryMiB)))fail("Corridor reserves four stages plus one failed/orphan retry, three attempts per child and two possibly overlapping generations; budgets cannot reset on resume.")
  if(Buffer.byteLength(canonical(v))>32*1024)fail("Corridor definition exceeds32KiB.")
  return structuredClone(v) as unknown as CorridorDefinition
}
export function validateCorridorEvidence(tenantId:string,d:CorridorDefinition,e:CorridorEvidence):CorridorEvidence {
  const s=keys(e.scenario,["id","tenantId","contract","source","spatialSemantics","corridorSemantics","spatial","corridor","routing"])
  if(s.tenantId!==tenantId||s.contract!=="pilot.abstract-corridor-scenario.v1"||s.id!==d.scenario.observationId||corridorDigest(s)!==d.scenario.observationDigest)fail("Retained scenario identity/digest/tenant differs.")
  const rawIds=d.sourceEvidence.filter(r=>r.observationId!==d.scenario.observationId&&r.observationId!==d.mapping?.observationId).map(r=>r.observationId).sort(),claim=source(s.source)
  if(canonical(sorted([...claim.sourceObservationIds,...claim.conflictsWith]))!==canonical(rawIds))fail("Scenario lineage must equal the complete retained source/conflict union.")
  const spatial=object(s.spatial),corridor=object(s.corridor)
  for(const [method,sem,input]of [["spatial.rtree",s.spatialSemantics,spatial],["projection.corridor-delay.julia",s.corridorSemantics,corridor]]as const)validateNativeCapabilitySemantics(method,parseCapabilitySemantics(sem),{contract:"pilot.catalog-input.v1",tenantId,inputObservationIds:rawIds,input},tenantId)
  const routing=s.routing as VehicleRoutingRequest
  if(routing.tenantId!==tenantId||routing.action!=="SEARCH"||routing.candidate!==null||canonical([...routing.inputObservationIds].sort())!==canonical(rawIds)||canonical(routing.evidence)!==canonical({partial:claim.partial,conflictsWith:claim.conflictsWith}))fail("The scenario routing request must retain source/conflict/partial declarations.")
  evaluateVehicleRouting({...routing,budget:{maxSearchNodes:1}}) // Existing validator with bounded preflight; original search budget is retained.
  if(d.mapping===null){if(e.mapping!==null)fail("An undeclared mapping cannot be supplied.");return structuredClone(e)}
  const m=keys(e.mapping,["id","tenantId","contract","scenarioDigest","source","policy","spatialFrame","corridorFrame","datum","height","epoch","sampleItems","targetArcs","interpretation"])
  if(m.id!==d.mapping.observationId||m.tenantId!==tenantId||m.contract!=="pilot.abstract-corridor-mapping.v1"||corridorDigest(m)!==d.mapping.observationDigest||m.scenarioDigest!==d.scenario.observationDigest||canonical(source(m.source))!==canonical(claim))fail("Mapping must bind the exact retained scenario and unchanged source/conflict/partiality.")
  if(m.policy!=="EXPLICIT_ABSTRACT_SCENARIO_P10_P90_OUTWARD_SECONDS_V1"||m.interpretation!=="DECLARED_SCENARIO_QUANTILE_BAND_NOT_PHYSICAL_OR_ROBUST_BOUND"||m.spatialFrame!==spatial.frame||m.corridorFrame!==corridor.frame||[m.datum,m.height,m.epoch].some(v=>v!=="UNKNOWN"))fail("No geographic, temporal or physical interpretation may be inferred by the mapping.")
  if(!Array.isArray(m.sampleItems)||m.sampleItems.length>256||!Array.isArray(m.targetArcs)||m.targetArcs.length>32)fail("The explicit mapping exceeds its fixed support bound.")
  const itemIds=(spatial.items as Record<string,unknown>[]).map(v=>v.id),sampleIds=(corridor.observations as Record<string,unknown>[]).map(v=>v.sourceId)
  for(const row of m.sampleItems){keys(row,["itemId","sourceId"]);if(!itemIds.includes(row.itemId)||!sampleIds.includes(row.sourceId))fail("A sample mapping must identify existing abstract items and scenario samples.")}
  if(new Set(m.sampleItems.map(v=>v.sourceId)).size!==m.sampleItems.length)fail("Scenario sample mappings must be unique.")
  const targets=corridor.targets as number[],arcs=new Set<string>()
  for(const row of m.targetArcs){keys(row,["target","from","to"]);if(!targets.includes(row.target)||!routing.matrix.locationIds.includes(row.from)||!routing.matrix.locationIds.includes(row.to)||row.from===row.to)fail("A target mapping must select an existing distinct modeled routing arc.");const arc=canonical([row.from,row.to]);if(arcs.has(arc))fail("Mapped arcs cannot be overwritten by another target.");arcs.add(arc);if(routing.matrix.travelSeconds[routing.matrix.locationIds.indexOf(row.from)]![routing.matrix.locationIds.indexOf(row.to)]!==null)fail("Mapped scenario arcs must start unknown; no baseline duration may be silently replaced.")}
  if(new Set(m.targetArcs.map(v=>v.target)).size!==m.targetArcs.length)fail("Projection target mappings must be unique.")
  return structuredClone(e)
}
export function corridorRequestIdentity(runId:string,index:CorridorIndex,generation:number){id(runId);integer(generation,0,1);const key=hashCanonical({runId,name:CORRIDOR_STEPS[index].name,generation});return{requestId:`workflow-request-${key}`,idempotencyKey:`workflow-${key}`}}
export function corridorStageInput(tenantId:string,d:CorridorDefinition,e:CorridorEvidence,index:CorridorIndex,prior:Record<string,unknown>[],upstreamOutputDigests:string[],ids:string[]):{payload:Record<string,unknown>|null;handoff:CorridorHandoff} {
  validateCorridorEvidence(tenantId,d,e)
  const sourceClaim=e.scenario.source,reasons:string[]=[],m=e.mapping
  if(!m)reasons.push("explicit-scenario-mapping-unobserved")
  const handoff:CorridorHandoff={contract:"pilot.abstract-corridor-handoff.v1",status:"READY",reasons,upstreamOutputDigests:[...upstreamOutputDigests],scenario:d.scenario,mapping:d.mapping,source:structuredClone(sourceClaim),upstreamPartiality:{projectionCoverage:index>1?String((prior[1]?.coverage as Record<string,unknown>)?.status??"UNKNOWN"):null,missingSourceIds:index>1?[...(prior[1]?.missingSourceIds as string[]??[])]:[]},units:{position:"abstract-corridor-coordinate",delay:"h",routing:"s"},support:"DECLARED_ABSTRACT_ONLY",physicalCompatibilityEstablished:false}
  const held=()=>{handoff.status="HELD";return{payload:null,handoff}}
  if(!m)return held()
  const samples=e.scenario.corridor.observations as Record<string,unknown>[],targets=e.scenario.corridor.targets as number[]
  if(samples.some(v=>!m.sampleItems.some(row=>row.sourceId===v.sourceId))||targets.some(v=>!m.targetArcs.some(row=>row.target===v))){reasons.push("explicit-scenario-mapping-incomplete");return held()}
  if(prior.length!==index||upstreamOutputDigests.length!==index)fail("Every prior child must supply its original checked value and output commitment.")
  if(index===0){const input=structuredClone(e.scenario.spatial);return{payload:{contract:"pilot.catalog-input.v1",tenantId,inputObservationIds:sorted([...sourceClaim.sourceObservationIds,...sourceClaim.conflictsWith]),input},handoff}}
  const selected=new Set((prior[0].items as Record<string,unknown>[]).map(v=>v.id)),supportedSources=new Set(m.sampleItems.filter(v=>selected.has(v.itemId)).map(v=>v.sourceId))
  const input=structuredClone(e.scenario.corridor),observations=input.observations as Record<string,unknown>[]
  if(observations.some(v=>!supportedSources.has(v.sourceId as string))){reasons.push("spatial-selection-does-not-cover-declared-samples");return held()}
  if(index===1){return{payload:{contract:"pilot.catalog-input.v1",tenantId,inputObservationIds:sorted([...sourceClaim.sourceObservationIds,...sourceClaim.conflictsWith]),input},handoff}}
  const routing=structuredClone(e.scenario.routing)
  routing.inputObservationIds=[...ids];routing.matrix.sourceObservationIds=[...ids]
  for(const vehicle of routing.vehicles)vehicle.sourceObservationIds=[...ids]
  for(const job of routing.jobs)job.sourceObservationIds=[...ids]
  for(const shipment of routing.shipments)shipment.sourceObservationIds=[...ids]
  routing.evidence={partial:sourceClaim.partial||handoff.upstreamPartiality.projectionCoverage!=="complete"||handoff.upstreamPartiality.missingSourceIds.length>0,conflictsWith:[...sourceClaim.conflictsWith]}
  const results=prior[1].results as Record<string,unknown>[]
  for(const arc of m.targetArcs){const row=results.find(v=>v.position===arc.target);if(!row||row.status!=="projected"||typeof row.delayP10Hours!=="number"||typeof row.delayP90Hours!=="number"){reasons.push("projection-target-support-unavailable");continue}const lower=Math.floor(row.delayP10Hours*3600),upper=Math.ceil(row.delayP90Hours*3600);if(!Number.isSafeInteger(lower)||!Number.isSafeInteger(upper)||lower<0||upper<lower||upper>1e9)fail("The explicit scenario quantile conversion exceeds routing integer-second support.");routing.matrix.travelSeconds[routing.matrix.locationIds.indexOf(arc.from)]![routing.matrix.locationIds.indexOf(arc.to)]={lower,upper}}
  if(reasons.length)return held()
  if(index===3){const candidate=prior[2].candidate;if(!candidate||prior[2].status!=="CANDIDATE_FEASIBLE"){reasons.push("solver-candidate-not-model-feasible");return held()}routing.action="VERIFY";routing.candidate=structuredClone(candidate) as VehicleRoutingRequest["candidate"]}
  return{payload:routing as unknown as Record<string,unknown>,handoff}
}
export function corridorAssessmentSummary(values:Record<string,unknown>[],e:CorridorEvidence){
  const solver=values[2],check=values[3],projection=values[1],projectionPartial=projection?((projection.coverage as Record<string,unknown>)?.status!=="complete"||(projection.missingSourceIds as unknown[]??[]).length>0):null,complete=values.length===4&&solver.status==="CANDIDATE_FEASIBLE"&&check.status==="CANDIDATE_FEASIBLE"&&!check.partial&&!e.scenario.source.partial&&!projectionPartial&&e.scenario.source.conflictsWith.length===0
  return{projectionPartial,projectionMissingSourceIds:projection?.missingSourceIds??[],status:complete?"ENGINEERING_ASSESSMENT_COMPUTED":"HELD",solver:solver?.status??"NOT_EXECUTED",candidateCheck:check?.status??"NOT_EXECUTED",candidateCheckingIndependence:"SAME_IMPLEMENTATION_RECOMPUTATION",independentValidation:"UNRESOLVED",domainQualification:"UNRESOLVED",sourceRights:"UNRESOLVED",admission:"UNADMITTED",executionAuthorized:false,physicalCompatibilityEstablished:false,scenarioInterpretation:e.mapping?.interpretation??"UNKNOWN",source:structuredClone(e.scenario.source)}
}
