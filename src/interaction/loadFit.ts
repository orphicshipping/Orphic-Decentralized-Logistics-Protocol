/**
 * Declared-envelope fit check. It does not pack a vehicle, call a model,
 * or authorize stowage. Items stay in the order given and are not rotated.
 */

export type LoadBox = { lengthM: number; widthM: number; heightM: number };

export type LoadFit = {
  authority: 'none';
  status: 'no-envelope' | 'fits' | 'does-not-fit';
  placed: number;
  utilization: number | null;
};

export function assessDeclaredLoad(envelope: LoadBox | null, items: readonly LoadBox[]): LoadFit {
  if (!envelope) return { authority: 'none', status: 'no-envelope', placed: 0, utilization: null };
  for (const box of [envelope, ...items]) {
    if (![box.lengthM, box.widthM, box.heightM].every((value) => Number.isFinite(value) && value > 0)) {
      throw new Error('Load dimensions must be finite positive metres.');
    }
  }
  const volume = envelope.lengthM * envelope.widthM * envelope.heightM;
  let cursor = 0;
  let placed = 0;
  let used = 0;
  for (const item of items) {
    if (item.widthM > envelope.widthM || item.heightM > envelope.heightM || cursor + item.lengthM > envelope.lengthM) break;
    cursor += item.lengthM;
    used += item.lengthM * item.widthM * item.heightM;
    placed += 1;
  }
  return {
    authority: 'none',
    status: placed === items.length ? 'fits' : 'does-not-fit',
    placed,
    utilization: used / volume,
  };
}
