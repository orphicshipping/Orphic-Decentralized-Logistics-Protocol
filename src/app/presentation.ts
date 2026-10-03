/** An opt-in view, never a provider or evidence-admission mode. */
export type Presentation = 'inspection' | 'exhibit';

export function readPresentation(search: string): Presentation {
  const values = new URLSearchParams(search).getAll('presentation');
  return values.length === 1 && values[0] === 'exhibit' ? 'exhibit' : 'inspection';
}
