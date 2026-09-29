/** Local request lifecycle only. No recurring timers, credentials, capture or evidence store. */
import {loadLocalReviewTransfer, type ReviewTransfer, type ReviewLoadOptions} from './contract.ts';
import {scopeRank, type VerificationScope} from './delivery.ts';
export type ReviewAccessState = 'READY' | 'CHECKING' | 'UNAVAILABLE' | 'DISPOSED';
const CODES = new Set(['LOCAL_REVIEW_UNAVAILABLE','REVIEW_HASH_MISMATCH','REVIEW_SIZE_LIMIT',
  'INVALID_DELIVERY_METADATA','DELIVERY_VERIFICATION_DOWNGRADE','REVIEW_REQUEST_ABORTED',
  'REVIEW_RECHECK_TIMEOUT','REVIEW_SELECTION_CHANGED']);
export class ReviewSession {
  private transfer: ReviewTransfer;
  private state: ReviewAccessState = 'READY';
  private reason: string | null = null;
  private floor: VerificationScope;
  private pending: Promise<void> | null = null;
  private controller: AbortController | null = null;
  private generation = 0;
  private loader: (options: ReviewLoadOptions) => Promise<ReviewTransfer>;
  private timeoutMs: number;
  onChange: () => void = () => {};
  constructor(initial: ReviewTransfer, loader: (options: ReviewLoadOptions) => Promise<ReviewTransfer> = loadLocalReviewTransfer,
    timeoutMs = 15000) {
    this.loader=loader;this.timeoutMs=timeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000) throw new Error('INVALID_TIMEOUT');
    this.transfer = initial;this.floor = initial.delivery.scope;
  }
  inspect() {return {state:this.state,reason:this.reason,selectedDigest:this.transfer.index.sha256,
    receivedAt:this.state === 'READY' ? this.transfer.receivedAt : null,
    delivery:this.state === 'READY' ? {...this.transfer.delivery} : null};}
  recheck(): Promise<void> {
    if (this.state === 'DISPOSED') return Promise.resolve();
    if (this.pending) return this.pending;
    const generation = ++this.generation;
    const controller = new AbortController();this.controller = controller;
    this.state = 'CHECKING';this.reason = null;
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_,reject) => {timer=setTimeout(() => {
      reject(new Error('REVIEW_RECHECK_TIMEOUT'));controller.abort();
    },this.timeoutMs);});
    // Schedule the loader after publishing pending, so reentrant notifications also coalesce.
    let rejectAborted: () => void;
    const aborted = new Promise<never>((_,reject) => {rejectAborted=()=>reject(new Error('REVIEW_REQUEST_ABORTED'));
      controller.signal.addEventListener('abort',rejectAborted,{once:true});});
    const job = Promise.resolve().then(() => this.loader({signal:controller.signal,
      pinned:structuredClone(this.transfer.index),minimumScope:this.floor}));
    this.pending = Promise.race([job,timeout,aborted]).then(next => {
      if (generation !== this.generation) return;
      if (next.index.sha256 !== this.transfer.index.sha256) throw new Error('REVIEW_SELECTION_CHANGED');
      if (scopeRank(next.delivery.scope) < scopeRank(this.floor)) throw new Error('DELIVERY_VERIFICATION_DOWNGRADE');
      this.transfer = next;this.floor = next.delivery.scope;this.state = 'READY';
    }).catch(error => {
      if (generation !== this.generation) return;
      this.state = 'UNAVAILABLE';this.reason = error instanceof Error && CODES.has(error.message) ? error.message : 'REVIEW_RECHECK_FAILED';
    }).finally(() => {
      clearTimeout(timer);controller.signal.removeEventListener('abort',rejectAborted);
      if (generation === this.generation) {this.pending=null;this.controller=null;this.onChange();}
    });
    this.onChange();return this.pending;
  }
  dispose() {
    if(this.state === 'DISPOSED') return;
    this.generation++;this.controller?.abort();this.state='DISPOSED';this.reason=null;
    this.onChange();this.onChange=()=>{};
  }
}
