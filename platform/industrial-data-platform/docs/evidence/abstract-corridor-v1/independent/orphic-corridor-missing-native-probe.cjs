const assert=require('node:assert/strict'),fs=require('node:fs');
const base='/workspace/orphic-capability-platform/platform/industrial-data-platform';
const {corridorFixture}=require(base+'/tests/fixtures/corridor-workflow.ts');
const {corridorDigest,validateCorridorEvidence,corridorStageInput,corridorAssessmentSummary}=require(base+'/src/pilot/corridor-workflow.ts');
const f=corridorFixture(),id='sample-missing';f.raw.push({id,tenantId:f.tenantId,partial:true,value:null});const ids=f.raw.map(x=>x.id).sort();
f.scenario.source.sourceObservationIds=ids;f.scenario.spatial.items.push({id:'item-missing',frame:f.scenario.spatial.frame,bounds:{minX:0,minY:0,maxX:1,maxY:1},sourceIds:[id]});
f.scenario.corridor.sourceIds=ids;f.scenario.corridor.observations.push({sourceId:id,position:5,utilization:null,uncertainty:null});f.scenario.routing.inputObservationIds=ids;f.scenario.routing.matrix.sourceObservationIds=ids;for(const x of [...f.scenario.routing.vehicles,...f.scenario.routing.jobs])x.sourceObservationIds=ids;
f.mapping.source=structuredClone(f.scenario.source);f.mapping.sampleItems.push({itemId:'item-missing',sourceId:id});
f.definition.scenario.observationDigest=corridorDigest(f.scenario);f.mapping.scenarioDigest=f.definition.scenario.observationDigest;f.definition.mapping.observationDigest=corridorDigest(f.mapping);f.definition.sourceEvidence=[...f.raw.map(x=>({observationId:x.id,observationDigest:corridorDigest(x)})),f.definition.scenario,f.definition.mapping].sort((a,b)=>a.observationId.localeCompare(b.observationId));
validateCorridorEvidence(f.tenantId,f.definition,{scenario:f.scenario,mapping:f.mapping});

const {executeTransformation}=require(base+'/src/pilot/runtime-handlers.ts');
const {TransformationRegistry,registerTransformation}=require(base+'/src/scaling/contracts.ts');
const {ReferenceComputeQueue}=require(base+'/src/scaling/queue.ts');
const {prepareGovernedComputeSubmission,createOperationsRequestObservation}=require(base+'/src/pilot/governed-compute.ts');
const {evaluateVehicleRouting}=require(base+'/src/logistics/vehicle-routing.ts');
const {hashCanonical}=require(base+'/src/foundation/canonical.ts');
const digest=x=>require('node:crypto').createHash('sha256').update(fs.readFileSync(x)).digest('hex');
(async()=>{
 const outputs=[];
 for(const [index,id] of [[0,'spatial.rtree'],[1,'projection.corridor-delay.julia']]){
  const spec=registerTransformation(f.specs.find(s=>s.id===id)),registry=new TransformationRegistry();registry.register(f.specs.find(s=>s.id===id));const queue=new ReferenceComputeQueue({registry});queue.setQuota({tenantId:f.tenantId,maxQueued:4,maxActive:1,maxPayloadBytes:65536});
  const payload={contract:'pilot.catalog-input.v1',tenantId:f.tenantId,inputObservationIds:ids,input:index===0?f.scenario.spatial:f.scenario.corridor};
  const request=createOperationsRequestObservation('independent-native-request-'+index,f.tenantId,payload);
  const submission=prepareGovernedComputeSubmission({tenantId:f.tenantId,contractId:id,contractVersion:spec.version,idempotencyKey:'independent-native-'+index,payload,sourceEvidence:f.raw.map(x=>({observationId:x.id,observationDigest:corridorDigest(x)})),requestEvidence:{observationId:request.id,observationDigest:corridorDigest(request)}});
  const {job}=queue.enqueue({tenantId:f.tenantId,...submission});const output=await executeTransformation(job,spec,AbortSignal.timeout(20000));outputs.push(output.value);
 }
 const [spatial,julia]=outputs;assert.ok(julia.missingSourceIds.includes('sample-missing'));assert.equal(julia.coverage.status,'partial');assert.ok(julia.results.every(x=>x.status==='projected'));
 const next=corridorStageInput(f.tenantId,f.definition,{scenario:f.scenario,mapping:f.mapping},2,outputs,['a'.repeat(64),'b'.repeat(64)],f.definition.sourceEvidence.map(x=>x.observationId));assert.equal(next.payload.evidence.partial,true);const search=evaluateVehicleRouting(next.payload);assert.equal(search.status,'INCOMPLETE');assert.equal(search.partial,true);
 const held=corridorStageInput(f.tenantId,f.definition,{scenario:f.scenario,mapping:f.mapping},3,[...outputs,search],['a'.repeat(64),'b'.repeat(64),'c'.repeat(64)],f.definition.sourceEvidence.map(x=>x.observationId));assert.equal(held.payload,null);assert.equal(held.handoff.status,'HELD');
 const summary=corridorAssessmentSummary([...outputs,search],{scenario:f.scenario,mapping:f.mapping});assert.equal(summary.status,'HELD');assert.equal(summary.projectionPartial,true);assert.equal(summary.independentValidation,'UNRESOLVED');assert.equal(summary.admission,'UNADMITTED');
 const report={contract:'pilot.corridor-missing-sample-independent-native-probe.v1',result:'passed-in-guarded-host-scope',executedNative:['spatial.rtree','projection.corridor-delay.julia'],nodeSearch:'actual-unchanged-pure-evaluateVehicleRouting',nodeVerify:'not-dispatched-because-partial-search-held',rustSelectedItemIds:spatial.items.map(x=>x.id),juliaMissingSourceIds:julia.missingSourceIds,juliaCoverage:julia.coverage.status,allTargetsProjected:julia.results.every(x=>x.status==='projected'),routingPartial:next.payload.evidence.partial,routingStatus:search.status,parentStatus:summary.status,parentProjectionPartial:summary.projectionPartial,sourceSha256:{corridor:digest(base+'/src/pilot/corridor-workflow.ts'),nativeHandlers:digest(base+'/src/pilot/runtime-handlers.ts')},scope:'Actual existing guarded host Rust and Julia processes plus actual pure Node routing. No DB, Docker, immutable-image, domain, physical measurement, rights or action qualification.',actualDatabaseInvoked:false,actualDockerInvoked:false,providerNetworkInvoked:false,productionAuthorized:false,admission:'UNADMITTED'};
 fs.writeFileSync('/tmp/orphic-corridor-missing-native-evidence.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
})().catch(e=>{console.error(e);process.exitCode=1});
