import { runtimePlatformAccessTokenProvider } from '../data/platform/accessToken';
import { identifier, record, validateCatalog } from '../instrumentWorkbench/model';
import type { Catalog, ReadResult } from '../instrumentWorkbench/types';
import { ControlApi } from './api';
import { COMMAND_HELP, framePath, freshExportRequest, parseCommand, stageRequest, VIEWS, WRITE_TARGETS, WorkspaceSession, type ControlRequest, type View, type WriteTarget } from './model';
import './panel.css';

const root = document.getElementById('control-panel')!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => { const item = document.createElement(tag); item.textContent = text; if (className) item.className = className; return item; };
const button = (text: string, action: () => unknown, className = '') => { const item = el('button', text, className); item.type = 'button'; item.addEventListener('click', () => { try { const value = action(); if (value instanceof Promise) void value.catch(fail); } catch (error) { fail(error); } }); return item; };
const field = (label: string, placeholder = '') => { const item = el('input'); item.type = 'text'; item.autocomplete = 'off'; item.spellcheck = false; item.setAttribute('aria-label', label); item.placeholder = placeholder || label; return item; };
const labels: Record<View, string> = { overview: 'Overview', twin: 'Geographic twin', world: '3D world', scene: '3D scenes', instruments: 'Instruments', industrial: 'Industrial review', state: 'Evidence & state', packages: 'Packages & corrections', review: 'Action reviews', operations: 'Operations' };
const descriptions: Record<View, string> = {
  overview: 'Evidence, computation and operations in one workspace.', twin: 'Search entities, inspect geographic projections and compare routes.',
  world: 'Orbit the synthetic globe with countries, cities, night lights and a graticule. Logistics layers stay off.',
  scene: 'Inspect spatial scenes, retained geometry and local annotations.', instruments: 'Inspect versioned methods, retain inputs, review execution and compare results.',
  industrial: 'Inspect the existing bounded industrial evidence and terrain review.', state: 'Reconstruct what was valid, what was known and what later evidence corrected.',
  packages: 'Inspect exact package membership, recipient releases and correction-specific acknowledgements.', review: 'Inspect and record dispositions for an exact action digest.',
  operations: 'Inspect run status and gateway readiness. Stage bounded requests through existing services.',
};
let active: View = 'overview', catalog: Catalog | null = null, pending = false, result: ReadResult | null = null;
let exportPlan: ControlRequest | null = null;
let commandHistory: string[] = [], historyIndex = 0, draftDialog: HTMLDialogElement | null = null;
const workspace = new WorkspaceSession();
const frames = new Map<View, HTMLIFrameElement>();
const initialQuery = new URLSearchParams(location.search);
let twinProvider = initialQuery.get('provider') ?? import.meta.env.VITE_TWIN_PROVIDER ?? 'synthetic';
if (twinProvider !== 'platform' && twinProvider !== 'synthetic') twinProvider = 'synthetic';
let projectionId = initialQuery.get('projection') ?? import.meta.env.VITE_TWIN_PROJECTION_ID ?? 'current';

const header = el('header', '', 'os-header');
const brand = el('a', 'ORPHIC', 'os-brand'); brand.href = './index.html';
const identity = el('div'); identity.append(el('span', 'SYSTEMS OPERATING WORKSPACE', 'os-kicker'), el('h1', 'Control panel'));
const tenant = field('Workspace tenant', 'Tenant ID'); tenant.id = 'os-tenant';
const initialTenant = new URLSearchParams(location.search).get('tenant'); if (initialTenant) { try { tenant.value = identifier(initialTenant); } catch { /* URL values cannot establish identity. */ } }
workspace.change(tenant.value);
const tenantLabel = el('label', 'Workspace tenant', 'os-tenant'); tenantLabel.htmlFor = tenant.id; tenantLabel.append(tenant);
const sessionLink = el('a', 'Session', 'os-session'); sessionLink.href = '/oauth2/sign_in'; sessionLink.title = 'Use the configured same-origin identity gateway';
header.append(brand, identity, tenantLabel, sessionLink); root.append(header);

const layout = el('div', '', 'os-layout'), nav = el('nav', '', 'os-nav'); nav.setAttribute('aria-label', 'Operating workspaces');
const navButtons = new Map<View, HTMLButtonElement>();
for (const view of VIEWS) { const item = button(labels[view], () => open(view)); item.dataset.view = view; navButtons.set(view, item); nav.append(item); }
const navNote = el('p', 'A connected session supplies identity. Selecting a tenant does not grant access.', 'os-nav-note'); nav.append(navNote);
const content = el('main', '', 'os-content'), inspector = el('aside', '', 'os-inspector'); inspector.setAttribute('aria-label', 'Result and custody inspector');
layout.append(nav, content, inspector); root.append(layout);
const viewHeading = el('div', '', 'os-view-heading'), title = el('h2'), subtitle = el('p'); viewHeading.append(title, subtitle); content.append(viewHeading);
const viewport = el('section', '', 'os-viewport'); viewport.setAttribute('aria-label', 'Selected workspace'); content.append(viewport);

const terminal = el('section', '', 'os-terminal'); terminal.setAttribute('aria-label', 'Query and command terminal');
const terminalHead = el('div', '', 'os-terminal-head'); terminalHead.append(el('h2', 'Query / command terminal'), el('span', 'Ctrl / ⌘ K', 'os-key'));
terminalHead.append(button('Help', () => run('help')), button('Clear', () => run('clear')));
const transcript = el('div', '', 'os-transcript'); transcript.setAttribute('role', 'log'); transcript.setAttribute('aria-label', 'Command results'); transcript.setAttribute('aria-relevant', 'additions');
const commandForm = el('form', '', 'os-command-form'), prompt = el('span', '›', 'os-prompt'), command = field('Query or application command', 'help · catalog · open twin · status <job>'); command.id = 'os-command';
const execute = el('button', 'Run'); execute.type = 'submit'; commandForm.append(prompt, command, execute); commandForm.addEventListener('submit', event => { event.preventDefault(); void run(command.value); });
terminal.append(terminalHead, transcript, commandForm); content.append(terminal);

const status = el('p', 'Ready for a command. No backend calls have been made.', 'os-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); root.append(status);
const inspectorTitle = el('h2', 'Result inspector'), custody = el('dl'), resultBody = el('pre', 'Select a workspace or run an explicit inspection.'); resultBody.tabIndex = 0; resultBody.setAttribute('aria-label', 'Exact response JSON');
const exportResult = button('Review fresh export…', () => {
  if (!exportPlan) throw new Error('Choose an authenticated data inspection to export.');
  review(exportPlan, reply => {
    const href = URL.createObjectURL(new Blob([JSON.stringify(reply.value, null, 2)], { type: 'application/json' }));
    const download = el('a'); download.href = href; download.download = 'orphic-inspection.json'; download.click(); setTimeout(() => URL.revokeObjectURL(href), 1000);
  });
}); exportResult.disabled = true;
inspector.append(el('p', 'SCOPE / LINEAGE / RESPONSE', 'os-kicker'), inspectorTitle, custody, exportResult, resultBody);

const editor = el('textarea'); editor.rows = 12; editor.spellcheck = false; editor.setAttribute('aria-label', 'Exact request JSON'); editor.placeholder = 'Paste the exact API request body. Source IDs and digests must already refer to retained evidence. Unknown fields remain absent.';
const target = el('select'); target.setAttribute('aria-label', 'Request target');
for (const value of WRITE_TARGETS) { const option = el('option', value); option.value = value; target.append(option); }
const editorPanel = el('details', '', 'os-editor'); editorPanel.append(el('summary', 'Prepare an exact request'), el('p', 'Staging is local. Only confirmation sends a request. The server enforces permissions, retained inputs, budgets and action reviews.'), target, editor, button('Review exact request…', () => prepare(target.value as WriteTarget)));

function log(text: string, error = false): void {
  const line = el('pre', text, error ? 'os-log os-error' : 'os-log'); transcript.append(line);
  while (transcript.children.length > 80) transcript.firstElementChild?.remove();
  transcript.scrollTop = transcript.scrollHeight;
}
function fail(error: unknown): void { const text = error instanceof Error ? error.message : 'The request could not be completed.'; status.textContent = text; status.classList.add('os-error'); log(text, true); }
function describe(reply: ReadResult, request: ControlRequest): void {
  result = reply; resultBody.textContent = JSON.stringify(reply.value, null, 2); exportPlan = freshExportRequest(request); exportResult.disabled = exportPlan === null; custody.replaceChildren();
  const raw = record(reply.value), receipt = raw.readReceipt && typeof raw.readReceipt === 'object' && !Array.isArray(raw.readReceipt) ? raw.readReceipt.receiptHash : null;
  const receiptHash = reply.readReceiptHash || (typeof receipt === 'string' ? receipt : null);
  for (const [name, value] of [['Tenant', tenant.value.trim()], ['Route', request.path], ['Purpose', request.purpose || 'Explicit mutation'], ['Read receipt', receiptHash || 'Not supplied by this response'], ['Source read receipt', reply.sourceReadReceiptHash || 'Not projected from another read'], ['Result digest', reply.resultDigest || 'Not supplied by this response'], ['Canonical response digest',reply.responseCanonicalDigest || 'Not supplied by this response']]) custody.append(el('dt', name), el('dd', value));
  inspectorTitle.textContent = request.effect === 'release' ? 'Released package' : request.method === 'POST' ? 'Request outcome' : 'Inspection result';
}
async function request(spec: ControlRequest, captured = workspace.capture()): Promise<ReadResult> {
  if (pending) throw new Error('Another request is pending. Wait for its outcome before retrying.');
  captured.assertCurrent(); pending = true; execute.disabled = true; status.classList.remove('os-error'); status.textContent = `${spec.method} ${spec.path.split('?')[0]} · pending`;
  try {
    const api = new ControlApi({ origin: location.origin, tenantId: captured.tenantId, accessToken: runtimePlatformAccessTokenProvider() });
    const reply = await api.request(spec, captured.signal); captured.assertCurrent(); describe(reply, spec);
    status.textContent = 'Response received. Inspect the exact result and custody; no unreported execution success is assumed.';
    log(`${spec.method} ${spec.path} · response received${reply.readReceiptHash ? ' · read custody recorded' : ''}`); return reply;
  } finally { pending = false; execute.disabled = false; }
}
function review(spec: ControlRequest, completed?: (reply: ReadResult) => void): void {
  const captured = workspace.capture(), snapshot = structuredClone(spec);
  if (draftDialog) throw new Error('Close the current exact-request review first.');
  const dialog = el('dialog', '', 'os-dialog'); draftDialog = dialog;
  const heading = el('h2', snapshot.effect === 'release' ? 'Review package release' : 'Review exact request'); heading.id = 'os-review-heading'; dialog.setAttribute('aria-labelledby', heading.id);
  dialog.append(el('p', 'EXACT REQUEST / SELECTED TENANT', 'os-kicker'), heading,
    el('p', snapshot.purpose === 'read-surface:export' ? 'This reopens the exact selected resource using current permissions and records export custody. Exporting a delivered package rechecks the current grant and reviews. Previously cached bytes will not be downloaded.' : snapshot.effect === 'release' ? 'This GET releases a package to your authenticated recipient identity and creates delivery custody. Current grants and reviews are checked again by the server.' : 'Confirmation sends the exact body shown below. A timeout or tenant change does not prove that a sent request was rolled back. Inspect its identifiers before retrying.'),
    el('pre', JSON.stringify({ tenantId: captured.tenantId, ...snapshot }, null, 2)));
  const actions = el('div', '', 'os-dialog-actions');
  const cancel = button('Cancel', () => dialog.close());
  const confirm = button(snapshot.effect === 'release' ? 'Confirm this release' : 'Confirm this exact request', async () => {
    try { captured.assertCurrent(); confirm.disabled = true; cancel.disabled = true; const reply = await request(snapshot, captured); captured.assertCurrent(); completed?.(reply); dialog.close(); } catch (error) { if (!captured.signal.aborted) fail(error); dialog.close(); }
  }, 'os-primary');
  actions.append(cancel, confirm); dialog.append(actions); document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (draftDialog === dialog) draftDialog = null; command.focus(); });
  dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); }); dialog.showModal(); cancel.focus();
}
function prepare(writeTarget: WriteTarget): void { target.value = writeTarget; editorPanel.open = true; review(stageRequest(writeTarget, editor.value, tenant.value.trim())); }

function open(view: View, operation?: string): void {
  active = view; for (const [name, item] of navButtons) item.setAttribute('aria-current', name === view ? 'page' : 'false');
  title.textContent = labels[view]; subtitle.textContent = descriptions[view];
  // Keep frame state when switching views; remove frames completely on tenant change.
  for (const frame of frames.values()) frame.hidden = true;
  for (const child of Array.from(viewport.children)) if (!(child instanceof HTMLIFrameElement)) child.remove();
  const path = framePath(view);
  if (path) {
    if (view === 'instruments' || (view === 'twin' && twinProvider === 'platform')) identifier(tenant.value.trim());
    if (view === 'twin') {
      const controls = el('div', '', 'os-view-controls'), provider = el('select'); provider.setAttribute('aria-label', 'Twin data source');
      for (const [value, label] of [['synthetic','Synthetic demonstration'], ['platform','Retained platform projection']]) { const option = el('option', label); option.value = value; provider.append(option); } provider.value = twinProvider;
      const projection = field('Projection ID', 'Retained projection ID'); projection.value = projectionId;
      controls.append(provider, projection, button('Load selected source', () => {
        const nextProjection = identifier(projection.value.trim()); if (provider.value === 'platform') identifier(tenant.value.trim());
        twinProvider = provider.value; projectionId = nextProjection; frames.get('twin')?.remove(); frames.delete('twin'); open('twin');
      }), el('span', twinProvider === 'synthetic' ? 'Synthetic display · not a live feed' : 'Retained projection requested · source custody shown in the twin', 'os-note'));
      viewport.append(controls);
    }
    let frame = frames.get(view);
    if (!frame || operation) {
      frame?.remove(); frame = el('iframe'); frame.title = labels[view]; frame.className = 'os-frame';
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads'); frame.referrerPolicy = 'no-referrer';
      const url = new URL(`./${path}`, location.href); url.searchParams.set('embed', '1');
      if (tenant.value.trim()) url.searchParams.set('tenant', identifier(tenant.value.trim()));
      if (operation) url.searchParams.set('operation', identifier(operation));
      if (view === 'twin') { url.searchParams.set('provider', twinProvider); url.searchParams.set('projection', identifier(projectionId)); }
      if (view === 'world') url.searchParams.set('world', '1');
      frame.src = url.href; frames.set(view, frame); viewport.append(frame);
    }
    frame.hidden = false;
  } else {
    const panel = el('section', '', 'os-workspace-panel');
    if (view === 'overview') {
      panel.append(el('h3', 'One workspace. Traceable decisions.'), el('p', 'Move from retained evidence and geographic views to versioned computation, state history, reviewed releases and correction custody. Each view keeps its existing tools.'));
      const cards = el('div', '', 'os-cards');
      for (const name of ['world','twin','instruments','state','packages','review','operations'] as View[]) { const card = button(labels[name], () => open(name), 'os-card'); card.append(el('span', descriptions[name])); cards.append(card); }
      panel.append(cards, button('Inspect connected method catalog', () => run('catalog'), 'os-primary'), el('p', 'The twin and 3D scene retain their own source/mode labels. Demo views are not evidence of a live feed. Backend data is loaded only by an explicit request.', 'os-note'));
    } else if (view === 'state') {
      const entity = field('Entity ID'), valid = field('Valid at UTC', '2026-10-27T12:00:00.000Z'), known = field('Known at UTC', '2026-10-27T12:00:00.000Z');
      panel.append(el('h3', 'Inspect valid-time / known-time state'), entity, valid, known, button('Inspect state', () => run(`state ${entity.value} ${valid.value} ${known.value}`)), el('p', 'A claim remains unadmitted. Corrections preserve the earlier known-at view.', 'os-note'));
      target.value = 'state'; panel.append(editorPanel);
    } else if (view === 'packages') {
      const mode = el('select'); mode.setAttribute('aria-label', 'Package inspection');
      for (const name of ['package','delivery','correction','notice']) { const option = el('option', name); option.value = name; mode.append(option); }
      const args = field('Package command arguments', '<package-id> <version>');
      const hints: Record<string, string> = { package: '<package-id> <version>', delivery: '<grant-id> <delivery-id> <exact-purpose>', correction: '<correction-id>', notice: '<correction-id> <delivery-id>' };
      mode.addEventListener('change', () => { args.placeholder = hints[mode.value]; });
      panel.append(el('h3', 'Packages, recipients and corrections'), mode, args, button('Inspect / review release', () => run(`${mode.value} ${args.value}`)), el('p', 'Delivery requires an explicit preview. A correction notice remains distinct from its original delivery acknowledgement.', 'os-note'));
      target.value = 'package'; panel.append(editorPanel);
    } else if (view === 'review') {
      const digest = field('Exact action digest', '64-character SHA-256 action digest');
      panel.append(el('h3', 'Exact-action review status'), digest, button('Inspect reviews', () => run(`reviews ${digest.value}`)), el('p', 'Review requests use the separate reviewer service and its authenticated role. Current policy separates service capabilities; it does not enforce distinct human reviewers.', 'os-note'));
      target.value = 'review'; panel.append(editorPanel);
    } else {
      const plan = field('Workflow plan ID'), parentRun = field('Workflow run ID');
      panel.append(el('h3', 'Parent workflow evidence'), plan, parentRun, button('Inspect parent evidence', () => run(`workflow-run ${plan.value} ${parentRun.value}`)), el('p', 'Inspect the retained parent definition, child jobs, handoffs and result/failure occurrences. Use each child job ID for its protected attempt history. Solver success, candidate checking, independent validation and admission remain separate. Fresh export rechecks the same parent scope.', 'os-note'));
      const job = field('Compute job ID'); panel.append(el('h3', 'Runs and service readiness'), job, button('Run status', () => run(`status ${job.value}`)), button('Retained result', () => run(`result ${job.value}`)), button('Gateway health', () => run('health')),
        el('p', 'Shadow evaluation is the existing bounded Huron South / PE-HD-4360 workflow. It stays held and does not authorize dispatch or universal corridor execution.', 'os-note'), editorPanel);
    }
    viewport.append(panel);
  }
}
async function run(raw: string): Promise<void> {
  const captured = workspace.capture();
  try {
    if (pending) throw new Error('Another request is pending. Wait for its outcome.');
    const parsed = parseCommand(raw); log(`› ${raw || 'help'}`); if (raw.trim()) { commandHistory.push(raw); if (commandHistory.length > 100) commandHistory.shift(); historyIndex = commandHistory.length; }
    command.value = '';
    if (parsed.kind === 'clear') { transcript.replaceChildren(); result = null; exportPlan = null; resultBody.textContent = 'No inspection selected.'; custody.replaceChildren(); exportResult.disabled = true; return; }
    if (parsed.kind === 'help') { log(COMMAND_HELP); return; }
    if (parsed.kind === 'open') { open(parsed.view); return; }
    if (parsed.kind === 'stage') { if (!editorPanel.isConnected) open('operations'); prepare(parsed.target); return; }
    if (parsed.kind === 'request') { if (parsed.request.effect === 'release') review(parsed.request); else await request(parsed.request); return; }
    if (parsed.kind === 'health') { await request({ path: '/health', method: 'GET', purpose: null, effect: 'inspect' }); return; }
    if (parsed.kind === 'catalog') {
      const reply = await request({ path: '/api/pilot/instruments', method: 'GET', purpose: 'instrumentation-catalog-inspection', effect: 'inspect' });
      catalog = validateCatalog(reply.value, tenant.value.trim()); const methods = catalog.transformations.filter(item => item.id.toLowerCase().includes(parsed.filter.toLowerCase()));
      log(`${methods.length} matching methods / ${catalog.transformations.length} declared. Inspect a method with: method <operation-id>\n${methods.map(item => `${item.id} · ${item.version} · ${item.runtime}`).join('\n')}`); return;
    }
    if (parsed.kind === 'method') {
      const method = catalog?.transformations.find(item => item.id === parsed.id); if (!method) throw new Error('Inspect the catalog first, then choose an exact operation ID from that response.');
      inspectorTitle.textContent = method.id; resultBody.textContent = JSON.stringify(method, null, 2); result = null; exportPlan = null; exportResult.disabled = true; open('instruments', method.id); return;
    }
    if (parsed.kind === 'twin' || parsed.kind === 'scene') {
      open(parsed.kind); const frame = frames.get(parsed.kind);
      const child = frame?.contentWindow as (Window & { payloadEarth?: { api?: { runCommand: (text: string) => unknown } }; sceneWorkbench?: { execute: (text: string) => unknown } }) | null;
      const invoke = parsed.kind === 'twin' ? child?.payloadEarth?.api?.runCommand.bind(child.payloadEarth.api) : child?.sceneWorkbench?.execute;
      if (!invoke) throw new Error('Workspace is initializing. Run the command again after its existing tools become ready.');
      const value = await invoke(parsed.text); captured.assertCurrent(); log(JSON.stringify(value)); return;
    }
  } catch (error) { if (!captured.signal.aborted) fail(error); }
}

tenant.addEventListener('input', () => {
  workspace.change(tenant.value.trim()); draftDialog?.close();
  for (const frame of frames.values()) { frame.src = 'about:blank'; frame.remove(); } frames.clear(); catalog = null; result = null; exportPlan = null;
  editor.value = ''; command.value = ''; commandHistory = []; historyIndex = 0; transcript.replaceChildren(); custody.replaceChildren(); resultBody.textContent = 'Tenant changed. Previous responses, drafts and workspace views were cleared.'; exportResult.disabled = true;
  status.classList.remove('os-error'); status.textContent = 'Tenant changed. Sent requests may still exist under their original tenant; no response from the old scope will be displayed.'; open('overview');
});
command.addEventListener('keydown', event => {
  if (event.key === 'ArrowUp') { event.preventDefault(); historyIndex = Math.max(0, historyIndex - 1); command.value = commandHistory[historyIndex] || ''; }
  if (event.key === 'ArrowDown') { event.preventDefault(); historyIndex = Math.min(commandHistory.length, historyIndex + 1); command.value = commandHistory[historyIndex] || ''; }
});
window.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); command.focus(); } });
window.addEventListener('message', event => {
  if (event.origin !== location.origin || !Array.from(frames.values()).some(frame => frame.contentWindow === event.source)) return;
  if (event.data?.contract === 'orphic.workspace.navigate.v1' && (VIEWS as readonly unknown[]).includes(event.data.view)) open(event.data.view);
  if (event.data?.contract === 'orphic.workspace.terminal-focus.v1') command.focus();
});
open('overview'); log('ORPHIC workspace ready. Use help, select a workspace, or inspect the connected method catalog.');
