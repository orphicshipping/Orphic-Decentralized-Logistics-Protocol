/**
 * One transport session for the current anchor. An older session cannot
 * publish after a newer one starts. A checkpoint is local view state:
 * it is not a movement record, a survey, or permission to deploy.
 */

export type TransportDomain = 'road' | 'rail' | 'aviation' | 'maritime';
export type GeometryBasis = 'routed' | 'great_circle_estimate' | 'synthetic_corridor' | 'unspecified';
export type ActorState = 'dormant' | 'noted' | 'inspected' | 'released';

export type TransportRouteInput = {
  id: string;
  mode: 'road' | 'rail' | 'air' | 'maritime';
  geometryBasis?: 'routed' | 'great_circle_estimate' | 'synthetic_corridor';
};

export type TransportActor = {
  routeId: string;
  domain: TransportDomain;
  geometryBasis: GeometryBasis;
  inferredLabel: string;
  state: ActorState;
};

export type TransportSession = {
  generation: number;
  anchorEntityId: string;
  vertical: 'unspecified';
  actors: TransportActor[];
};

export type LocalCheckpoint = {
  kind: 'local-checkpoint';
  authority: 'none';
  deployable: false;
  generation: number;
  anchorEntityId: string;
  routeId: string;
  sequence: number;
};

const DOMAIN_CLASS = {
  road: 'short-stop',
  rail: 'fixed-guideway',
  aviation: 'facility-bound',
  maritime: 'long-stop',
} as const;

export function domainOf(mode: TransportRouteInput['mode']): TransportDomain {
  if (mode === 'air') return 'aviation';
  return mode;
}

export function handlingClass(domain: TransportDomain): string {
  return DOMAIN_CLASS[domain];
}

export class TransportSandbox {
  session: TransportSession | null = null;
  checkpoint: LocalCheckpoint | null = null;
  private generation = 0;
  private opening: { generation: number; anchorEntityId: string } | null = null;

  /** Drop the current session. A later finish from this generation cannot publish. */
  begin(anchorEntityId: string): number {
    if (!anchorEntityId) throw new Error('A transport session needs an existing anchor.');
    this.session = null;
    this.checkpoint = null;
    this.generation += 1;
    this.opening = { generation: this.generation, anchorEntityId };
    return this.generation;
  }

  finish(generation: number, routes: readonly TransportRouteInput[]): TransportSession | null {
    if (!this.opening || generation !== this.generation || this.opening.generation !== generation) return null;
    const anchorEntityId = this.opening.anchorEntityId;
    this.opening = null;
    const seen = new Set<string>();
    const actors: TransportActor[] = [];
    for (const route of routes) {
      if (seen.has(route.id)) continue;
      seen.add(route.id);
      const domain = domainOf(route.mode);
      actors.push({
        routeId: route.id,
        domain,
        geometryBasis: route.geometryBasis ?? 'unspecified',
        inferredLabel: handlingClass(domain),
        state: 'dormant',
      });
    }
    this.session = { generation, anchorEntityId, vertical: 'unspecified', actors };
    return this.session;
  }

  note(routeId: string): TransportActor {
    const actor = this.actor(routeId);
    if (actor.state === 'dormant') actor.state = 'noted';
    return actor;
  }

  inspect(routeId: string): TransportActor {
    const actor = this.note(routeId);
    if (actor.state === 'noted') actor.state = 'inspected';
    return actor;
  }

  release(routeId: string): TransportActor {
    const actor = this.actor(routeId);
    actor.state = 'released';
    return actor;
  }

  mark(routeId: string, sequence: number): LocalCheckpoint {
    const session = this.session;
    if (!session) throw new Error('No transport session is open.');
    const actor = this.note(routeId);
    if (actor.state === 'released') throw new Error('A released actor cannot be checkpointed.');
    if (!Number.isInteger(sequence) || sequence < 0) throw new Error('Checkpoint sequence must be a whole number.');
    const checkpoint: LocalCheckpoint = {
      kind: 'local-checkpoint',
      authority: 'none',
      deployable: false,
      generation: session.generation,
      anchorEntityId: session.anchorEntityId,
      routeId,
      sequence,
    };
    this.checkpoint = checkpoint;
    return checkpoint;
  }

  /** A stale checkpoint is refused. The current session stays as it was. */
  resume(checkpoint: LocalCheckpoint): { ok: false; reason: 'stale'; priorRetained: true } | { ok: true; routeId: string; sequence: number } {
    const session = this.session;
    if (!session || checkpoint.generation !== session.generation || checkpoint.anchorEntityId !== session.anchorEntityId || checkpoint.authority !== 'none' || checkpoint.deployable !== false) {
      return { ok: false, reason: 'stale', priorRetained: true };
    }
    const actor = session.actors.find((item) => item.routeId === checkpoint.routeId);
    if (!actor || actor.state === 'released') return { ok: false, reason: 'stale', priorRetained: true };
    return { ok: true, routeId: checkpoint.routeId, sequence: checkpoint.sequence };
  }

  close(): void {
    this.session = null;
    this.checkpoint = null;
    this.opening = null;
    this.generation += 1;
  }

  private actor(routeId: string): TransportActor {
    const session = this.session;
    if (!session) throw new Error('No transport session is open.');
    const actor = session.actors.find((item) => item.routeId === routeId);
    if (!actor) throw new Error('That route is not in the current transport session.');
    return actor;
  }
}
