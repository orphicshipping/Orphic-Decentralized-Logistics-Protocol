/** An opt-in view, never a provider or evidence-admission mode. */
export type Presentation = 'inspection' | 'exhibit';

export function readPresentation(search: string): Presentation {
  const values = new URLSearchParams(search).getAll('presentation');
  return values.length === 1 && values[0] === 'exhibit' ? 'exhibit' : 'inspection';
}

/** The same globe, with logistics layers left off. Not a second earth or a live feed. */
export function worldViewRequested(search: string): boolean {
  const values = new URLSearchParams(search).getAll('world');
  return values.length === 1 && values[0] === '1';
}