/**
 * The governed twin stays on the main thread. An offscreen worker render is
 * not adopted: picking, the control panel, and same-origin frames are not qualified for transfer.
 */

export type RenderThreadDecision = {
  adopted: false;
  mode: 'main-thread';
  reason: 'offscreen-transfer-not-qualified';
};

export function renderThreadDecision(): RenderThreadDecision {
  return { adopted: false, mode: 'main-thread', reason: 'offscreen-transfer-not-qualified' };
}
