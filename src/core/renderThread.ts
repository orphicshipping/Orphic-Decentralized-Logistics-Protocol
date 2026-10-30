/**
 * The governed twin stays on the main thread. An offscreen worker render is
 * not adopted: picking, the control panel, and same-origin frames are not qualified for transfer.
 */

import { assertConfigurable } from './sharedIntegration.ts';

export type RenderThreadDecision = {
  adopted: false;
  mode: 'main-thread';
  reason: 'offscreen-transfer-not-qualified';
};

export function renderThreadDecision(requested: 'main-thread' | 'worker' = 'main-thread'): RenderThreadDecision {
  if (requested === 'worker') assertConfigurable('worker-render');
  return { adopted: false, mode: 'main-thread', reason: 'offscreen-transfer-not-qualified' };
}
