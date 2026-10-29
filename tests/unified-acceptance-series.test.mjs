import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAcceptanceRun, validateCompleteAcceptanceSeries } from '../scripts/local-stack-rehearsal/acceptance-series.ts';

const sources = Object.fromEntries(['src/core/engine.ts','scripts/rehearse-control-panel.ts','scripts/local-stack-rehearsal/unified-compute.ts','scripts/local-stack-rehearsal/host-kernel.ts','platform/industrial-data-platform/scripts/run-pilot-worker.ts','platform/industrial-data-platform/scripts/run-outbox-publisher.ts'].map(p=>[p,'a'.repeat(64)]));
const expected = { definitions:107, bindings:108, frontendEntrySha256:'b'.repeat(64), backendBuildId:'fixed-build', sourceHashes:sources,browserVersion:'156.0.8078.4',browserDriverVersion:'1.64.1' };
function fixture(n=1) {
  const methods=['adapter.stac.pydantic','spatial.rtree','projection.corridor-delay.julia','uncertainty.covariance-propagate','uncertainty.covariance-propagate.julia','logistics.molding-readiness','spatial.rtree','projection.corridor-delay.julia','routing.vehicle-routing','routing.vehicle-routing','simulation.finite-game','simulation.policy-replay','logistics.economic-scenario','logistics.shipment-state','logistics.financial-reconciliation'];
  const runtimes=['python','rust','julia','node','julia','node','rust','julia','node','node','node','node','node','node','node'];
  const jobIds=Array.from({length:16},(_,i)=>`case-${n}-job-${i}`), suffix=n.toString(16).padStart(32,'0');
  return {requests:Array.from({length:6},()=>({path:'/api/pilot/workflows',method:'POST',status:200})),contract:'orphic.control-panel-browser-rehearsal.v3',result:'passed',failure:null,pageErrors:[],checkCount:40,cases:Array.from({length:40},()=>({case:'fixture witness',result:'passed'})),observedMethodCount:108,frontendEntrySha256:expected.frontendEntrySha256,backendBuildId:expected.backendBuildId,sourceHashes:{...sources},originalResponseCapture:{closed:true,evidenceBytes:0},browser:{version:expected.browserVersion,expectedBrowserVersion:expected.browserVersion,driverVersion:expected.browserDriverVersion,chromium:'bundled-headless-shell'},inactiveWorkspaceRendering:{paused:true,resumed:true,before:100,after:100},
    unifiedCase:{contract:'orphic.unified-host-case.v1',result:'passed',backendNode:'v22.23.4',nonce:`00000000-0000-0000-0000-${n.toString().padStart(12,'0')}`,runtimeCoverage:['node','python','rust','julia'],catalog:{definitions:107,bindings:108,bundles:7},successfulJobs:16,preexistingBrowserJobCount:1,retriedJobs:0,failedJobs:0,skippedWorkers:0,allJobIds:jobIds,
      jobs:methods.map((method,i)=>({method,runtime:runtimes[i],jobId:jobIds[i],attempts:1,admission:'UNADMITTED',inputDigest:'1'.repeat(64),outputDigest:'2'.repeat(64),resultDigest:'3'.repeat(64),attemptId:`attempt-${n}-${i}`,sourceObservationIds:['retained-source']})),
      covariance:{exactReceiptEquality:true,nodeJob:jobIds[3],juliaJob:jobIds[4],independentRationalMatrix:[[.5,-3/64],[-3/64,137/64]]},corridor:{state:'succeeded',completedStages:4,operatorPreviewedControls:6,missingMappingHeldBeforeDispatch:true,previousSuccessPreserved:true},publication:{events:16,uniqueJobs:16,chainVerified:true,journalDigest:'4'.repeat(64)},cleanup:{ownedProcessesQuiesced:true,privateDirectoryRemoved:true},fixtureCleanup:{databaseRemoved:true,bucketRemoved:true},resources:{database:`product_api_${suffix}`,bucket:`product-api-${suffix}`},
      processes:[...['host-kernel','supervisor'].flatMap(role=>['node','python','rust','julia'].map(runtime=>({role,runtime,...(role==='host-kernel'?{ready:{runtime,node:'v22.23.4',serviceCredentialsPresent:false,environmentKeys:['PATH']}}:{})}))),{role:'publisher'}],physicalActionAuthorized:false,independentDomainValidation:'NOT_ESTABLISHED',imageIdentity:'PROTOCOL_TEST_STAND_INS_ONLY',networkNamespaceIsolationEstablished:false}};
}

test('only ten distinct complete same-source/same-build host workflows close the ten-run gate',()=>{
  const receipts=Array.from({length:10},(_,i)=>fixture(i+1));
  assert.deepEqual(validateCompleteAcceptanceSeries(receipts,expected),{runs:10,successfulJobs:160,failedJobs:0,retriedJobs:0,skippedWorkers:0,qualifiedTenConsecutive:true});
  assert.throws(()=>validateCompleteAcceptanceSeries(receipts.slice(0,9),expected));
  assert.equal(validateCompleteAcceptanceSeries([fixture()],expected,1).qualifiedTenConsecutive,false);
});
for (const [name,change] of Object.entries({
  'failed browser run':r=>r.result='failed',
  'uncaught page error':r=>r.pageErrors.push('error'),
  'failed individual check':r=>r.cases[0].result='failed',
  'different source':r=>r.sourceHashes['scripts/rehearse-control-panel.ts']='0'.repeat(64),
  'missing harness source':r=>delete r.sourceHashes['scripts/local-stack-rehearsal/host-kernel.ts'],
  'different frontend':r=>r.frontendEntrySha256='0'.repeat(64),
  'different backend':r=>r.backendBuildId='other-build',
  'mismatched browser driver':r=>r.browser.version='154.0.8037.57',
  'rendering an inactive workspace':r=>r.inactiveWorkspaceRendering.after++,
  'failing to resume a retained workspace':r=>r.inactiveWorkspaceRendering.resumed=false,
  'unsupported backend Node':r=>r.unifiedCase.backendNode='v24.19.0',
  'skipped worker':r=>r.unifiedCase.skippedWorkers=1,
  'retried attempt':r=>r.unifiedCase.jobs[0].attempts=2,
  'missing Julia':r=>r.unifiedCase.runtimeCoverage=r.unifiedCase.runtimeCoverage.filter(x=>x!=='julia'),
  'wrong language for a capability':r=>r.unifiedCase.jobs[0].runtime='node',
  'unpublished completion':r=>r.unifiedCase.publication.events=10,
  'different covariance':r=>r.unifiedCase.covariance.exactReceiptEquality=false,
  'dispatch despite missing mapping':r=>r.unifiedCase.corridor.missingMappingHeldBeforeDispatch=false,
  'operator workflow controls bypassing the shared panel':r=>r.unifiedCase.corridor.operatorPreviewedControls=0,
  'missing browser workflow request evidence':r=>r.requests.pop(),
  'reused job':r=>r.unifiedCase.allJobIds[0]=r.unifiedCase.allJobIds[1],
  'unremoved fixture':r=>r.unifiedCase.fixtureCleanup.databaseRemoved=false,
  'leaked kernel credential':r=>r.unifiedCase.processes[0].ready.environmentKeys.push('PILOT_DATABASE_URL'),
  'unjustified image qualification':r=>r.unifiedCase.imageIdentity='QUALIFIED_IMMUTABLE_IMAGE',
  'physical authority':r=>r.unifiedCase.physicalActionAuthorized=true,
})) test(`acceptance rejects ${name}`,()=>{const r=fixture();change(r);assert.throws(()=>validateAcceptanceRun(r,expected));});
test('cached or reused fixture scopes cannot be counted as fresh consecutive runs',()=>{
  const first=fixture(1); assert.throws(()=>validateAcceptanceRun(first,expected,[first]));
  for(const field of ['database','bucket']){const next=fixture(2);next.unifiedCase.resources[field]=first.unifiedCase.resources[field];assert.throws(()=>validateAcceptanceRun(next,expected,[first]));}
  const next=fixture(3);next.unifiedCase.allJobIds[10]=first.unifiedCase.allJobIds[10];assert.throws(()=>validateAcceptanceRun(next,expected,[first]));
});
