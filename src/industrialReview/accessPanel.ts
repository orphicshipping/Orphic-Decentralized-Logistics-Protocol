import {measurementFreshness,numericObservationSummary} from './delivery.ts';
import type {ReviewProjection} from './types.ts';
import type {ReviewSession} from './session.ts';
/** DOM rendering only: server assertions and browser clock arithmetic are labelled separately. */
export function mountAccessPanel(parent: HTMLElement, session: ReviewSession, data: ReviewProjection) {
  const box=document.createElement('section');box.className='access-panel';box.setAttribute('aria-label','Capture verification');
  const title=document.createElement('h2');title.textContent='Capture verification';
  const state=document.createElement('p');state.id='review-access';state.setAttribute('role','status');
  const button=document.createElement('button');button.type='button';button.textContent='Recheck retained capture';
  button.title='Reopen this exact capture and its configured verification. No new source acquisition.';
  button.onclick=()=>{void session.recheck();};
  const note=document.createElement('p');note.textContent='Recheck reads the same captured artifact. It does not collect new measurements or grant admission.';
  const detail=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Verification scope and clocks';
  const rows=document.createElement('dl');rows.className='verification-clocks';detail.append(summary,rows);
  box.append(title,state,button,note,detail);parent.append(box);
  const original=numericObservationSummary(data);
  const fmt=(age:number|null)=>age===null?'unknown':(age/60000).toFixed(2)+' min';
  const labels={NOT_REPORTED:'No server reinspection reported; local artifact hash checked',ARTIFACT_ONLY:'Server reports ARTIFACT_ONLY',
    RETAINED_BYTES_AND_DIRECT_BINDINGS:'Server reports retained bytes and direct bindings rechecked'};
  function update(nowMs=Date.now()) {
    const snapshot=session.inspect();box.dataset.state=snapshot.state;button.disabled=snapshot.state==='CHECKING'||snapshot.state==='DISPOSED';
    state.textContent=snapshot.state==='READY'?'Loaded capture · last read succeeded; not continuously checked':
      snapshot.state==='CHECKING'?'Rechecking selected capture · data hidden until validation completes':
      snapshot.state==='DISPOSED'?'Viewer closed':'REVIEW UNAVAILABLE · '+snapshot.reason+' · data hidden; recheck after resolving access or evidence';
    const values:[string,string][]=[['Selected artifact',snapshot.selectedDigest]];
    if(snapshot.state==='READY'&&snapshot.delivery&&snapshot.receivedAt!==null){
      const f=measurementFreshness(data,nowMs);
      values.push(['Verification',labels[snapshot.delivery.scope]],['Inspection reference',snapshot.delivery.inspectionDigest??'not supplied'],
        ['Response received (browser clock)',new Date(snapshot.receivedAt).toISOString()],
        ['Server assessment at delivery',snapshot.delivery.serverFreshness===null?'not supplied':snapshot.delivery.serverFreshness+' · numeric age '+fmt(snapshot.delivery.serverObservationAgeMs)],
        ['Latest returned row',original.latestRowAt??'unknown'],['Latest numeric observation',original.latestNumericAt??'unknown'],
        ['Numeric observation age (browser clock)',fmt(f.ageMs)],['Retrieval age (browser clock)',fmt(f.retrievalAgeMs)],
        ['Source publication time','unknown'],['Terrain survey time','unknown'],
        ['Missing values',String(original.missingCount)+' of '+original.rowCount+' returned rows'],
        ['Limits','No source authentication, new raster decoding, measurement validation, admission or release']);
    }
    rows.replaceChildren(...values.flatMap(([key,value])=>{const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=key;dd.textContent=value;return [dt,dd];}));
  }
  update();return {update,dispose:()=>{button.onclick=null;box.remove();}};
}
