import { runtimePlatformAccessTokenProvider } from '../data/platform/accessToken';
import { InstrumentApi } from './api';
import { ACQUISITION_MAX_BYTES, decodeAcquisitionDocument, facilityProjection, identifier, inspectNumeric, oscillatorTrace, parseBoundedJson, prepareAcquisitionDraft, prepareDraft, record, validateCatalog, validateInspection, validateSource } from './model';
import type { Catalog, Inspection, InstrumentSpec, Json, LoadedSource, SourceReceipt } from './types';
import { requestProfile } from './request-profile';
import './workbench.css';
import '../controlPanel/embedded';

const host = document.getElementById('workbench')!;
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => { const item = document.createElement(tag); item.textContent = text; if (className) item.className = className; return item; };
const button = (label: string, action: () => unknown, className = '') => { const item = node('button', label, className); item.type = 'button'; item.addEventListener('click', () => { try { const result=action(); if(result instanceof Promise)void result.catch(error=>say(error instanceof Error?error.message:'The requested action failed.',true)); } catch(error){say(error instanceof Error?error.message:'The requested action failed.',true);} }); return item; };
const input = (label: string, placeholder: string) => { const item = node('input'); item.type = 'text'; item.placeholder = placeholder; item.setAttribute('aria-label', label); item.autocomplete = 'off'; item.spellcheck = false; return item; };
const format = (value: Json | undefined): string => value === undefined || value === null ? 'Unknown / absent' : typeof value === 'object' ? JSON.stringify(value) : String(value);
let catalog: Catalog | null = null, selected: InstrumentSpec | null = null, inspection: Inspection | null = null, sources: LoadedSource[] = [], busy = false;
let tenantGeneration = 0;
let playbackIndex = 0, playbackRunning = false, playbackTimer = 0, speed = 1;
let catalogCustody = 'No catalog read recorded.';

const header = node('header', '', 'iw-header'), brand = node('a', 'ORPHIC', 'iw-brand'); brand.href = './index.html';
const heading = node('div'); heading.append(node('p', 'OPERATIONS / SCIENTIFIC INSTRUMENTS', 'iw-eyebrow'), node('h1', 'Instrument workbench'));
const nav = node('nav'); nav.setAttribute('aria-label', 'System surfaces');
for (const [label, url] of [['Control panel','./index.html'],['System twin','./twin.html'],['Scene workspace','./scene.html'],['Industrial review','./industrial.html']]) { const a = node('a', label); a.href = url; nav.append(a); }
header.append(brand, heading, nav); host.append(header);
const authority = node('div', '', 'iw-authority'); authority.append(node('span', 'UNADMITTED', 'iw-badge'), node('span', 'Inspect evidence. Evaluate declared models. Review each new execution.'), node('span', 'Physical validity · independent verification · operating authority remain separate.', 'iw-muted')); host.append(authority);
const connection = node('section', '', 'iw-connection'); connection.setAttribute('aria-label', 'Authenticated workspace connection');
const tenant = input('Tenant ID', 'Tenant ID'); const queryTenant = new URLSearchParams(location.search).get('tenant');
if (queryTenant) { try { tenant.value = identifier(queryTenant); } catch { /* Invalid URL values never become an API boundary. */ } }
if (queryTenant && new URLSearchParams(location.search).get('embed') === '1' && window.parent !== window) { tenant.readOnly = true; tenant.title = 'Tenant is selected by the parent control panel.'; }
const connect = button('Inspect catalog', () => perform(async (current) => {
  const api = client(); const reply = await api.catalog(); current(); catalog = reply.catalog; selected = catalog.transformations.find(item => item.id === new URLSearchParams(location.search).get('operation')) ?? null;
  catalogCustody = reply.custody.readReceiptHash ? `Gateway read receipt ${reply.custody.readReceiptHash}` : 'Gateway response; no read-receipt header supplied.';
  renderCatalog(); renderOperation(); say(`Inspected ${catalog.transformations.length} operations for ${catalog.tenantId}. No computation was submitted.`);
}), 'iw-primary');
const session = node('span', 'Same-origin gateway session / runtime identity bridge', 'iw-muted'); connection.append(tenant, connect, session); host.append(connection);
const message = node('div', 'Load a catalog or retained JSON to begin. Opening this workbench performs no API calls.', 'iw-message'); message.setAttribute('role','status'); message.setAttribute('aria-live','polite'); host.append(message);

const grid = node('main', '', 'iw-grid'), left = node('aside', '', 'iw-left'), center = node('section', '', 'iw-center'), right = node('aside', '', 'iw-right'); grid.append(left, center, right); host.append(grid);
const sourcePanel = node('section', '', 'iw-panel'); sourcePanel.append(node('p','01 / RETAINED INPUTS','iw-eyebrow'),node('h2','Evidence sources'));
sourcePanel.append(node('p','Import a retained observation envelope or receipt. Imported references remain unverified until the server checks retained custody.', 'iw-description'));
const file = node('input'); file.type='file'; file.accept='.json,application/json'; file.id='iw-import'; file.setAttribute('aria-label','Import retained JSON');
file.addEventListener('change', () => { const chosen = file.files?.[0]; if (chosen) void perform(async (current) => {
  if (chosen.size > 1_048_576) throw new Error('File exceeds the 1 MiB inspection limit.');
  const text=await chosen.text(); current(); const value = parseBoundedJson(text); const raw = record(value); const tenantId = identifier(tenant.value.trim());
  if (raw.contract === 'instrumentation.local-catalog.v1') { catalog = validateCatalog(value, tenantId); selected = null; catalogCustody = 'Imported catalog · source revision declarations are not independently attested.'; renderCatalog(); renderOperation(); }
  else if (raw.job !== undefined) { stopPlayback(); inspection = validateInspection(value, tenantId, {origin:'imported',readReceiptHash:null,resultDigest:null}); renderInspection(); }
  else { const loaded = validateSource(value, tenantId); const prior = sources.find(item=>item.receipt.observationId===loaded.receipt.observationId); if (prior && prior.receipt.observationDigest!==loaded.receipt.observationDigest) throw new Error('Conflicting digests for one source ID. Keep versions under distinct observation IDs.'); if (!prior) sources.push(loaded); renderSources(); }
  say('JSON inspected locally. No source admission, retention, computation or replay occurred.'); file.value='';
}); });
sourcePanel.append(file); const sourceList=node('div','', 'iw-source-list'); sourcePanel.append(sourceList); left.append(sourcePanel);
const catalogPanel=node('section','','iw-panel');catalogPanel.append(node('p','02 / VERSIONED METHODS','iw-eyebrow'),node('h2','Operation catalog'));
const search=input('Filter operations','Filter operation ID…');search.addEventListener('input',renderCatalog);catalogPanel.append(search);const operationList=node('div','','iw-operation-list');catalogPanel.append(operationList);left.append(catalogPanel);
const selectedPanel=node('section','','iw-panel');right.append(selectedPanel);
const executionPanel=node('section','','iw-panel');executionPanel.append(node('p','03 / EXECUTION CUSTODY','iw-eyebrow'),node('h2','Inspect a run'));
const jobInput=input('Compute job ID','Compute job ID');
const inspect=button('Load retained result',()=>perform(async(current)=>{const api=client();const loaded=await api.inspect(jobInput.value.trim());current();stopPlayback();inspection=loaded;renderInspection();say('Retained execution and result inspected. This read did not replay the computation.');}));
const inspectStatus=button('Inspect run status',()=>perform(async(current)=>{const loaded=await client().status(jobInput.value.trim());current();stopPlayback();inspection=loaded;renderInspection();say('Run status inspected. No execution or replay was requested.');}));
executionPanel.append(jobInput,inspectStatus,inspect,node('p','Uses compute-read permission and records the exact inspection purpose. Pending and failed runs can be inspected without loading a result.','iw-description'));right.append(executionPanel);
const replayPanel=node('section','','iw-panel iw-replay');replayPanel.append(node('p','04 / EXPLICIT NEW INVOCATION','iw-eyebrow'),node('h2','Replay retained inputs'));
const replay=button('Review replay…',()=>{
  if(!inspection)return;const captured=structuredClone(inspection);const api=client();const key=`replay-${crypto.randomUUID()}`;
  review('Review a new replay invocation',{tenantId:api.tenantId,originalJobId:captured.job.id,operation:captured.job.transformation,inputDigest:captured.job.inputDigest,sourceObservationIds:captured.job.inputObservationIds,originalResultDigest:captured.job.outputDigest,idempotencyKey:key},'The server rechecks retained inputs and method bindings. Confirmation creates a new invocation; the original result remains intact.',async(current)=>{const reply=await api.replay(captured.job.id,key);current();showSubmission(reply);say('Replay request accepted by the gateway. Inspect the returned job to determine its outcome.');});
});
replayPanel.append(node('p','Reading a result never runs it again. Review the original input identity and new idempotency key before confirming.','iw-description'),replay);right.append(replayPanel);

const resultPanel=node('section','','iw-panel iw-results');center.append(resultPanel);
const playbackPanel=node('section','','iw-panel');center.append(playbackPanel);
const acquisition=node('details','','iw-panel iw-advanced');acquisition.append(node('summary','Acquire source document'),node('p','Capture a local USGS GeoJSON, NOAA water-level JSON or DOT SAFER HTML document, then queue its bounded extractor. Raw text is limited to 40 KiB; each encoded retained envelope must also fit 60 KiB, including JSON escaping and metadata. Oversized documents are refused without truncation. Coverage remains unknown / partial; capture does not establish licensing, physical validity or canonical admission.','iw-description'));
const acquisitionFormat=node('select');acquisitionFormat.setAttribute('aria-label','Source document format');
for(const [value,label]of [['','Choose document format…'],['USGS_GEOJSON','USGS GeoJSON'],['NOAA_WATER_LEVEL','NOAA water level'],['DOT_SAFER_HTML','DOT SAFER company snapshot HTML']]){const option=node('option',label);option.value=value;acquisitionFormat.append(option);}
const acquisitionSourceId=input('Acquisition source observation ID','Retained source observation ID');
const acquisitionRequestId=input('Acquisition extraction request ID','Distinct extraction request observation ID');
const acquisitionKey=input('Acquisition idempotency key','Acquisition idempotency key');
const acquisitionReference=input('Declared source reference','Optional declared source reference · stored, never fetched');
const acquisitionFile=node('input');acquisitionFile.type='file';acquisitionFile.accept='.json,.html,.htm,.txt,application/json,text/html,text/plain';acquisitionFile.setAttribute('aria-label','Load source document');
const acquisitionDocument=node('textarea');acquisitionDocument.rows=8;acquisitionDocument.spellcheck=false;acquisitionDocument.setAttribute('aria-label','Raw source document');acquisitionDocument.placeholder='Choose the format, then paste its source text or load a local UTF-8 file (40 KiB maximum). HTML is retained as text and never executed. Loading a file never sends it.';
const acquisitionDocumentStatus=node('p','No source document loaded.','iw-description');
let acquisitionOriginalText:string|null=null,acquisitionDisplayedText='';
acquisitionDocument.addEventListener('input',()=>{acquisitionOriginalText=null;acquisitionDisplayedText='';acquisitionFile.value='';acquisitionDocumentStatus.textContent=`Edited document · ${new TextEncoder().encode(acquisitionDocument.value).length} UTF-8 bytes. Review preserves this text without reserializing it.`;});
acquisitionFile.addEventListener('change',()=>{const chosen=acquisitionFile.files?.[0];if(!chosen)return;if(busy){acquisitionFile.value='';say('Another inspection is pending. Load the source document after it finishes.',true);return;}
 acquisitionFile.disabled=true;void perform(async(current)=>{
  if(chosen.size>ACQUISITION_MAX_BYTES)throw new Error('Source document exceeds the 40 KiB acquisition limit.');
  const bytes=await chosen.arrayBuffer();current();
  const raw=decodeAcquisitionDocument(new Uint8Array(bytes));if(acquisitionFormat.value!=='DOT_SAFER_HTML')record(parseBoundedJson(raw,ACQUISITION_MAX_BYTES));
  acquisitionDocument.value=raw;acquisitionOriginalText=raw;acquisitionDisplayedText=acquisitionDocument.value;
  acquisitionDocumentStatus.textContent=`Loaded ${chosen.name} · ${bytes.byteLength} exact UTF-8 bytes. Original file line endings are retained until you edit the text.`;
  say('Source file loaded locally for review. Nothing was captured, fetched or queued.');
 }).finally(()=>{acquisitionFile.disabled=false;});
});
const acquisitionContextPanel=node('div','','iw-acquisition-context');acquisitionContextPanel.hidden=true;
const acquisitionContext=node('textarea');acquisitionContext.rows=5;acquisitionContext.spellcheck=false;acquisitionContext.setAttribute('aria-label','Optional NOAA request context JSON');
acquisitionContext.placeholder='Optional: {"stationId":null,"datum":null,"units":null,"timeZone":null,"product":null,"window":null}';
acquisitionContextPanel.append(node('p','Optional NOAA request context. Omit unknown metadata, or declare null explicitly. Units: metric / english; timeZone: gmt / lst / lst_ldt; product: water_level. Window start/end use YYYY-MM-DD HH:mm in that declared time zone. No GMT, datum or unit is invented.','iw-description'),acquisitionContext);
const acquisitionDotPanel=node('div','','iw-acquisition-context');acquisitionDotPanel.hidden=true;
const acquisitionExpectedUsdot=input('Optional expected USDOT number','Expected USDOT · one to nine digits, or blank for unknown');
acquisitionExpectedUsdot.inputMode='numeric';
acquisitionDotPanel.append(node('p','Bind the snapshot to an expected USDOT number, or leave it unknown. A source operating-status label is separate from carrier qualification or booking approval. The original HTML is retained as text.','iw-description'),acquisitionExpectedUsdot);
acquisitionFormat.addEventListener('change',()=>{acquisitionContextPanel.hidden=acquisitionFormat.value!=='NOAA_WATER_LEVEL';acquisitionDotPanel.hidden=acquisitionFormat.value!=='DOT_SAFER_HTML';});
const acquire=button('Review source capture + extraction…',()=>{
 const api=client();const raw=acquisitionOriginalText!==null&&acquisitionDocument.value===acquisitionDisplayedText?acquisitionOriginalText:acquisitionDocument.value;
 const draft=prepareAcquisitionDraft({format:acquisitionFormat.value,sourceId:acquisitionSourceId.value.trim(),documentJson:raw,requestId:acquisitionRequestId.value.trim(),idempotencyKey:acquisitionKey.value.trim(),sourceReference:acquisitionReference.value,requestContextJson:acquisitionFormat.value==='NOAA_WATER_LEVEL'?acquisitionContext.value:'',...(acquisitionFormat.value==='DOT_SAFER_HTML'?{expectedUsdot:acquisitionExpectedUsdot.value.trim()}:{})});
 review('Review source capture and extraction',{tenantId:api.tenantId,rawUtf8Bytes:new TextEncoder().encode(draft.documentJson).length,action:draft},'Confirmation sends the exact source text to the same-origin acquisition API. It retains an unadmitted source observation and extraction request, then queues the extractor. A failure can leave earlier objects retained; retry with the same reviewed IDs and key. No external URL is fetched and no operating decision is authorized.',async(current)=>{
  const reply=await api.acquire(draft);current();
  const prior=sources.find(source=>source.receipt.observationId===reply.source.observationId);
  if(prior&&prior.receipt.observationDigest!==reply.source.observationDigest)throw new Error('The acquisition response conflicts with a loaded source digest. Inspect retained custody before retrying.');
  if(!prior)sources.push({receipt:reply.source,observation:null,origin:'retention-response',selected:true});else prior.selected=true;
  renderSources();showSubmission(reply as unknown as Json);say(`${reply.duplicate?'Existing acquisition returned':'Source capture and extraction queued'} · inspect job ${reply.job.id} for its outcome. Source coverage and measurement validity remain unestablished.`);
 });
},'iw-primary');
acquisition.append(acquisitionFormat,acquisitionSourceId,acquisitionRequestId,acquisitionKey,acquisitionReference,acquisitionFile,acquisitionDocument,acquisitionDocumentStatus,acquisitionContextPanel,acquisitionDotPanel,acquire);center.append(acquisition);
const advanced=node('details','','iw-panel iw-advanced'),advancedSummary=node('summary','Advanced · retain and submit an operator request');advanced.append(advancedSummary,node('p','Use an exact versioned request for the selected catalog operation. Select retained source receipts on the left. The server validates methods, roles, quotas and retained source bytes.','iw-description'));
const payload=node('textarea');payload.setAttribute('aria-label','Exact operation request JSON');payload.placeholder='Paste the exact request contract, tenantId and inputObservationIds. No example data is submitted automatically.';payload.rows=11;payload.spellcheck=false;
const keyInput=input('Submission idempotency key','New idempotency key'),requestId=input('Request observation ID','Distinct retained request observation ID');
const submit=button('Review retention + compute…',()=>{
  if(!selected)throw new Error('Select a catalog operation first.');
  const api=client(),draft=prepareDraft(selected,parseBoundedJson(payload.value,58*1024),api.tenantId,sources,keyInput.value.trim(),requestId.value.trim());
  review('Review request and computation',draft,draft.requiresRequestEvidence ? 'Confirmation first retains the exact operator request, then submits a compute job. Source receipts are checked against retained bytes. No physical action is authorized.' : 'Confirmation submits this existing legacy request format. The server retains input custody and checks source receipts; settlement retains its decision envelope. No physical action is authorized.',async(current)=>{
    let receipt:SourceReceipt|undefined;
    if(draft.requiresRequestEvidence){
      const observation={id:draft.requestObservationId,contract:'pilot.operational-request.v1',tenantId:api.tenantId,request:draft.payload};
      receipt=await api.retainObservation(observation);current();say(`Request retained as ${receipt.observationId}. Awaiting compute submission; retention alone is not execution.`);
    }
    const reply=await api.submit(draft,receipt);current();showSubmission(reply);say('Compute submission accepted. Retained request and sources remain unadmitted; inspect the new job for its outcome.');
  });
},'iw-primary');
advanced.append(payload,keyInput,requestId,submit);center.append(advanced);
const submission=node('details','','iw-panel');submission.hidden=true;submission.append(node('summary','Latest submission response'));const submissionBody=node('pre');
let returnedJobId:string|null=null;
const inspectReturnedJob=button('Inspect returned run status',()=>perform(async(current)=>{if(!returnedJobId)throw new Error('No returned execution is available.');const loaded=await client().status(returnedJobId);current();stopPlayback();inspection=loaded;renderInspection();say('Returned execution status inspected. No extraction was replayed.');}));inspectReturnedJob.disabled=true;
submission.append(inspectReturnedJob,submissionBody);right.append(submission);
const footer=node('footer','A local numerical result, export conformance, independent verification, physical validity, evidence admission and operational authorization are separate claims. Imported artifacts supply no execution capability.','iw-footer');host.append(footer);

tenant.addEventListener('input',()=>{tenantGeneration++;for(const dialog of document.querySelectorAll<HTMLDialogElement>('.iw-dialog')){dialog.close();dialog.remove();}stopPlayback();catalog=null;selected=null;inspection=null;sources=[];catalogCustody='Tenant changed; inspect its catalog explicitly.';submission.hidden=true;submissionBody.textContent='';returnedJobId=null;inspectReturnedJob.disabled=true;jobInput.value='';payload.value='';keyInput.value='';requestId.value='';search.value='';file.value='';acquisitionFormat.value='';acquisitionSourceId.value='';acquisitionRequestId.value='';acquisitionKey.value='';acquisitionReference.value='';acquisitionFile.value='';acquisitionDocument.value='';acquisitionOriginalText=null;acquisitionDisplayedText='';acquisitionContext.value='';acquisitionContextPanel.hidden=true;acquisitionExpectedUsdot.value='';acquisitionDotPanel.hidden=true;acquisitionDocumentStatus.textContent='No source document loaded.';renderCatalog();renderSources();renderOperation();renderInspection();say('Tenant changed. Previous source selections, request drafts and inspected results were cleared.');});
function client(){return new InstrumentApi({tenantId:tenant.value.trim(),origin:location.origin,accessToken:runtimePlatformAccessTokenProvider()});}
function say(text:string,error=false){message.textContent=text;message.classList.toggle('iw-error',error);}
function currentTenantGuard(){const generation=tenantGeneration,value=tenant.value.trim();return()=>{if(generation!==tenantGeneration||value!==tenant.value.trim())throw new Error('Tenant changed while this action was pending. The old response was discarded. A confirmed write already sent may still exist under its original tenant; inspect that invocation before retrying.');};}
async function perform(action:(current:()=>void)=>Promise<void>){if(busy)return;const current=currentTenantGuard();busy=true;connect.disabled=true;inspect.disabled=true;try{await action(current);}catch(error){say(error instanceof Error?error.message:'The requested inspection failed.',true);}finally{busy=false;connect.disabled=false;inspect.disabled=false;}}
function renderSources(){sourceList.replaceChildren();if(!sources.length){sourceList.append(node('p','No retained source references loaded.','iw-empty'));return;}
 for(const source of sources){const row=node('label','','iw-source');const check=node('input');check.type='checkbox';check.checked=source.selected;check.addEventListener('change',()=>{source.selected=check.checked;});const text=node('span');text.append(node('strong',source.receipt.observationId),node('small',source.receipt.observationDigest),node('small',source.origin==='imported'?'Imported reference · custody not verified':'Retained response · unadmitted'));row.append(check,text);sourceList.append(row);if(source.observation){const detail=node('details');detail.append(node('summary','Inspect source claim'),node('pre',JSON.stringify(source.observation,null,2)));sourceList.append(detail);}}
}
function renderCatalog(){operationList.replaceChildren();if(!catalog){operationList.append(node('p','The catalog is loaded only on request. Existing twin views continue independently.','iw-empty'));return;}
 const matches=catalog.transformations.filter(spec=>spec.id.toLowerCase().includes(search.value.trim().toLowerCase()));const count=node('p',`${matches.length} / ${catalog.transformations.length} local operations · ${catalog.systems.length} source systems`,'iw-description');operationList.append(count);
 for(const spec of matches){const item=button(spec.id,()=>{selected=spec;renderOperation();renderCatalog();},'iw-operation');item.setAttribute('aria-pressed',String(selected?.id===spec.id));item.append(node('small',`${spec.runtime} · ${spec.version}`));operationList.append(item);}
 const custody=node('details');custody.append(node('summary','Catalog read custody'),node('p',catalogCustody,'iw-description'));operationList.append(custody);
}
function definition(rows:[string,string][]):HTMLElement{const list=node('dl');for(const[label,value]of rows){list.append(node('dt',label),node('dd',value));}return list;}
function renderOperation(){selectedPanel.replaceChildren(node('p','METHOD / SOURCE BINDING','iw-eyebrow'),node('h2','Selected instrument'));if(!selected){selectedPanel.append(node('p','Choose an operation to inspect its declared method, schemas and software binding.','iw-empty'));submit.disabled=true;return;}
 selectedPanel.append(node('h3',selected.id),definition([['Version',selected.version],['Runtime',selected.runtime],['Input schema',selected.inputSchema],['Output schema',selected.outputSchema],['Source digest',selected.sourceDigest],['Network policy',selected.network],['Output standing',selected.outputAdmission],['Public request profile',requestProfile(selected).kind],['Request envelope',requestProfile(selected).payloadContract ?? 'Existing method-specific payload'],['Separate request receipt',requestProfile(selected).requiresRequestEvidence ? 'Required' : 'Legacy format: not sent']]));const details=node('details');details.append(node('summary','Resources and libraries'),node('pre',JSON.stringify({resources:selected.resources,libraries:selected.libraries},null,2)));selectedPanel.append(details,node('p','Installed source bindings do not establish that a production worker image is deployed.','iw-description'));submit.disabled=false;const profile=requestProfile(selected);requestId.disabled=!profile.requiresRequestEvidence;requestId.required=profile.requiresRequestEvidence;payload.placeholder=profile.kind==='CATALOG_INPUT'?'Use pilot.catalog-input.v1 with tenantId, inputObservationIds and the untouched native input object.':profile.kind==='OPERATIONAL'?'Use the exact request contract, tenantId and inputObservationIds.':'Use the existing method-specific payload. Select its exact source receipts; settlement carries its sources inside the decision.';if(selected.id==='adapter.stac.pydantic')selectedPanel.append(node('p','Select one retained pilot.stac-document-claim.v1 observation whose feature, sourceUrl and sourceDigest exactly match input. This preserves the document claim without certifying provider authenticity.','iw-description'));
}
function renderInspection(){resultPanel.replaceChildren(node('p','RETAINED RESULT / READ-ONLY','iw-eyebrow'));playbackPanel.replaceChildren();
 if(!inspection){resultPanel.append(node('h2','Evidence before action.'),node('p','Inspect a retained computation to see its values, uncertainty, residuals and source lineage. Nothing here is presented as a measured fact without its original record.','iw-intro'),node('div','No execution or result loaded','iw-result-empty'));playbackPanel.append(node('h2','Oscillator playback'),node('p','Load an oscillator result with retained sample times and state arrays. No trace is generated as a substitute.','iw-empty'));replay.disabled=true;return;}
 const {job,artifact,custody}=inspection;resultPanel.append(node('h2',job.transformation.id),node('p',`${job.state.toUpperCase()} · ${job.transformation.version} · ${custody.origin==='gateway'?'Gateway inspection':'Imported result / origin not authenticated'}`,'iw-description'));
 const identities=node('div','','iw-identities');for(const[label,value]of [['Evidence',job.inputObservationIds.join(', ')||'None declared'],['Operation',`${job.transformation.id}@${job.transformation.version}`],['Execution',job.id],['Result',job.outputDigest??'Not available'],['Verification','No independent verification established']]){const cell=node('div');cell.append(node('span',label),node('strong',value));identities.append(cell);}resultPanel.append(identities);
 const custodyDetail=node('details');custodyDetail.append(node('summary','Input, result and read custody'),definition([['Input digest',job.inputDigest],['Result digest',job.outputDigest??'Unknown'],['Read receipt',custody.readReceiptHash??'Not supplied'],['Response digest',custody.resultDigest??'Not supplied'],['Image digest',inspection.imageDigest??'Not supplied'],['Attempt',`${job.attempt} / ${job.maxAttempts}`],['Error code',job.errorCode??'None reported'],['Updated at',job.updatedAt],['Artifacts',job.outputArtifactIds.join(', ')||'None declared']]));resultPanel.append(custodyDetail);
 if(artifact===null){resultPanel.append(node('p','No retained result content is present.','iw-empty'));}else{
  const view=inspectNumeric(artifact);const facility=renderFacilityPreview(artifact);if(facility)resultPanel.append(facility);
  const scalar=node('details');scalar.open=true;scalar.append(node('summary',`Typed values and declarations (${view.scalars.length})`));const table=node('table');const head=node('tr');for(const name of ['Quantity / path','Value','Type'])head.append(node('th',name));const thead=node('thead');thead.append(head);table.append(thead);const body=node('tbody');for(const row of view.scalars){const line=node('tr');line.append(node('td',row.path||'/'),node('td',row.value),node('td',row.kind));body.append(line);}table.append(body);const wrap=node('div','','iw-table-wrap');wrap.append(table);scalar.append(wrap);resultPanel.append(scalar);
  for(const matrix of view.matrices){const section=node('details');section.open=/covariance|residual/i.test(matrix.path);section.append(node('summary',`${matrix.path} · ${matrix.values.length} × ${matrix.values[0].length}`));const wrap=node('div','','iw-table-wrap'),table=node('table');for(const row of matrix.values){const tr=node('tr');for(const value of row)tr.append(node('td',value===null?'Unknown':String(value)));table.append(tr);}wrap.append(table);section.append(wrap);resultPanel.append(section);}
  for(const data of view.tables){const section=node('details');section.append(node('summary',`${data.path} · ${data.rows.length} displayed records`));const wrap=node('div','','iw-table-wrap'),table=node('table'),head=node('tr');for(const column of data.columns)head.append(node('th',column));const thead=node('thead');thead.append(head);table.append(thead);for(const row of data.rows){const line=node('tr');for(const column of data.columns)line.append(node('td',format(row[column])));table.append(line);}wrap.append(table);section.append(wrap);resultPanel.append(section);}
  const raw=node('details');raw.append(node('summary','Exact inspected JSON'),node('pre',JSON.stringify(artifact,null,2)));resultPanel.append(raw);
 }
 replay.disabled=job.state!=='succeeded';renderPlayback();
}
function renderFacilityPreview(artifact:Json):HTMLElement|null {
 const preview=facilityProjection(artifact);if(!preview)return null;
 const section=node('section','','iw-facility-projection');section.setAttribute('aria-label','Derived facility projection');
 section.append(node('p','DERIVED GEOMETRY / READ-ONLY','iw-eyebrow'),node('h3','Facility edge projections'),node('p',`${preview.partial?'Partial source support':'Declared source geometry'} · UNADMITTED · no occlusion or material rendering. These views do not establish survey accuracy or physical measurements.`,'iw-description'));
 const views=node('div','','iw-facility-views');
 for(const view of preview.views){
  const card=node('figure','','iw-facility-view'),caption=node('figcaption',`${view.plane} · ${view.axes.join(' / ')} · ${view.coordinateUnit}`);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 1000 600');svg.setAttribute('role','img');svg.setAttribute('aria-label',`${view.plane} orthographic triangle-edge projection in ${view.coordinateUnit}, frame ${view.frame}. Derived display only.`);
  const width=view.bounds.max[0]-view.bounds.min[0],height=view.bounds.max[1]-view.bounds.min[1],span=Math.max(width,height)||1;
  const normalizedWidth=width/span,normalizedHeight=height/span;
  const fit=Math.min(normalizedWidth?936/normalizedWidth:Infinity,normalizedHeight?520/normalizedHeight:Infinity);
  const factor=Number.isFinite(fit)?fit:1,renderedWidth=normalizedWidth*factor,renderedHeight=normalizedHeight*factor;
  const project=(point:[number,number])=>[32+(936-renderedWidth)/2+(point[0]-view.bounds.min[0])/span*factor,32+(520-renderedHeight)/2+renderedHeight-(point[1]-view.bounds.min[1])/span*factor];
  for(const edge of view.segments){const from=project(edge.from),to=project(edge.to),line=document.createElementNS('http://www.w3.org/2000/svg','line');
   for(const[name,value]of [['x1',from[0]],['y1',from[1]],['x2',to[0]],['y2',to[1]]]as const)line.setAttribute(name,String(value));
   line.setAttribute('data-edge-id',edge.id);line.setAttribute('data-source-faces',edge.sourceFaceIds.join(' '));const title=document.createElementNS('http://www.w3.org/2000/svg','title');title.textContent=`${edge.id} · ${edge.sourceFaceIds.join(', ')}`;line.append(title);svg.append(line);
  }
  card.append(caption,svg,node('p',`${view.frame} · ${view.segments.length} retained triangle edges`,'iw-description'));views.append(card);
 }
 section.append(views,node('p',`Source references: ${preview.sourceObservationIds.join(', ')}. Projection connects supplied triangle vertices; hidden edges remain visible.`,'iw-description'));
 return section;
}
function stopPlayback(){playbackRunning=false;clearTimeout(playbackTimer);playbackIndex=0;}
function renderPlayback(){playbackPanel.replaceChildren(node('p','RETAINED SERIES / PLAYBACK ONLY','iw-eyebrow'),node('h2','Oscillator trace'));const trace=inspection?oscillatorTrace(inspection.artifact):[];
 if(!trace.length){playbackPanel.append(node('p','This result has no supported complete oscillator trace. Missing state values remain absent; no interpolation or model execution is applied.','iw-empty'));return;}
 const label=node('output','','iw-playback-output'),canvas=node('canvas');canvas.width=1000;canvas.height=220;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Retained oscillator state trace, q in metres; v in metres per second. Lines connect displayed samples only.');
 const scrub=node('input');scrub.type='range';scrub.min='0';scrub.max=String(trace.length-1);scrub.step='1';scrub.value=String(playbackIndex);scrub.setAttribute('aria-label','Retained oscillator sample');
 const play=button('Play retained samples',()=>{playbackRunning=!playbackRunning;play.textContent=playbackRunning?'Pause playback':'Play retained samples';if(playbackRunning)tick();else clearTimeout(playbackTimer);});
 const restart=button('Restart playback',()=>{playbackIndex=0;draw();});const rate=node('select');rate.setAttribute('aria-label','Playback speed');for(const value of [.25,.5,1,2,4]){const option=node('option',`${value}×`);option.value=String(value);rate.append(option);}rate.value=String(speed);rate.addEventListener('change',()=>{speed=Number(rate.value);});
 const draw=()=>{const point=trace[playbackIndex];label.value=`Sample ${playbackIndex+1}/${trace.length} · t=${point.timeS} s · q=${point.values[0]} m · v=${point.values[1]??'Unknown'} m/s`;scrub.value=String(playbackIndex);const context=canvas.getContext('2d');if(!context)return;context.clearRect(0,0,1000,220);context.strokeStyle='#28424c';context.beginPath();context.moveTo(20,110);context.lineTo(980,110);context.stroke();const duration=trace[trace.length-1].timeS-trace[0].timeS;
  for(let channel=0;channel<Math.min(2,point.values.length);channel++){const max=Math.max(...trace.map(p=>Math.abs(p.values[channel])));context.strokeStyle=channel?'#e0b97d':'#79d4cc';context.beginPath();trace.forEach((p,i)=>{const x=20+(p.timeS-trace[0].timeS)/duration*960,y=110-(max?p.values[channel]/max:0)*85;i?context.lineTo(x,y):context.moveTo(x,y);});context.stroke();}const x=20+(point.timeS-trace[0].timeS)/duration*960;context.strokeStyle='#eaf4f4';context.beginPath();context.moveTo(x,10);context.lineTo(x,210);context.stroke();};
 const tick=()=>{if(!playbackRunning)return;if(playbackIndex>=trace.length-1){playbackRunning=false;play.textContent='Play retained samples';return;}const delay=Math.min(5000,Math.max(40,(trace[playbackIndex+1].timeS-trace[playbackIndex].timeS)*1000/speed));playbackTimer=window.setTimeout(()=>{playbackIndex++;draw();tick();},delay);};
 scrub.addEventListener('input',()=>{playbackIndex=Number(scrub.value);draw();});const controls=node('div','','iw-playback-controls');controls.append(play,restart,rate);playbackPanel.append(canvas,label,scrub,controls,node('p','q and v use separate normalized display scales. Lines connect retained samples for viewing; no intermediate state is asserted. Playback never submits a job or advances hardware.','iw-description'));draw();
}
function showSubmission(value:Json){submission.hidden=false;submission.open=true;submissionBody.textContent=JSON.stringify(value,null,2);returnedJobId=null;inspectReturnedJob.disabled=true;if(value&&typeof value==='object'&&!Array.isArray(value)){const job=value.job;if(job&&typeof job==='object'&&!Array.isArray(job)&&typeof job.id==='string'){returnedJobId=identifier(job.id);jobInput.value=returnedJobId;inspectReturnedJob.disabled=false;}}}
function review(title:string,details:unknown,description:string,confirm:(current:()=>void)=>Promise<void>){
 try{const current=currentTenantGuard();const dialog=node('dialog','','iw-dialog');dialog.append(node('p','EXACT ACTION REVIEW','iw-eyebrow'),node('h2',title),node('p',description,'iw-description'),node('pre',JSON.stringify(details,null,2)));const actions=node('div','','iw-dialog-actions');const cancel=button('Cancel',()=>{dialog.close();dialog.remove();});const apply=button('Confirm this exact action',async()=>{apply.disabled=true;cancel.disabled=true;try{current();await confirm(current);dialog.close();dialog.remove();}catch(error){say(error instanceof Error?error.message:'Action failed.',true);apply.disabled=false;cancel.disabled=false;}},'iw-primary');actions.append(cancel,apply);dialog.append(actions);document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();cancel.focus();}catch(error){say(error instanceof Error?error.message:'Unable to review action.',true);}
}
Object.assign(window,{orphicInstrumentWorkbench:{inspect:()=>({catalogCount:catalog?.transformations.length??0,sourceCount:sources.length,selectedOperation:selected?.id??null,jobId:inspection?.job.id??null,origin:inspection?.custody.origin??null,playbackIndex,playbackRunning}),dispose:()=>{stopPlayback();host.replaceChildren();}}});
renderSources();renderCatalog();renderOperation();renderInspection();
