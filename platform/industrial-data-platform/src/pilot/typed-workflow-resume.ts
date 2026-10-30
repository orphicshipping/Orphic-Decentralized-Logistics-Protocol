import { FoundationError, hashCanonical } from "../foundation/canonical"

export type TypedNode = { id: string; operationId: string; inputSchema: string; outputSchema: string; resolvedInputDigest: string }
export type TypedEdge = { from: string; to: string }
export type TypedGraph = { workflowId: string; tenantId: string; nodes: TypedNode[]; edges: TypedEdge[] }
export type WorkflowLease = { generation: number; token: string; holderId: string }
export type CommittedStep = { stepId: string; resolvedInputDigest: string; outputDigest: string }
export type WorkflowCheckpoint = {
  contract: "pilot.typed-workflow-checkpoint.v1"
  workflowId: string
  tenantId: string
  order: string[]
  lease: WorkflowLease
  status: "RUNNING" | "CRASHED" | "CANCELLED" | "COMPLETED"
  committed: CommittedStep[]
  admission: "UNADMITTED"
  executionAuthorized: false
  digest: string
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const TENANT = /^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/
const DIGEST = /^sha256:[a-f0-9]{64}$/
const TOKEN = /^[a-f0-9]{64}$/

/** Preflight a bounded typed graph. Closed corridor and instrument owners are not replaced. */
export function preflightTypedWorkflow(graph: TypedGraph): { order: string[] } {
  if (!TENANT.test(graph.tenantId) || !ID.test(graph.workflowId)) fail("A typed workflow needs a bounded tenant and workflow identity.")
  if (!Array.isArray(graph.nodes) || graph.nodes.length < 1 || graph.nodes.length > 8 || !Array.isArray(graph.edges) || graph.edges.length > 16) fail("A typed workflow is one to eight nodes and at most sixteen edges.")
  const nodes = new Map<string, TypedNode>()
  for (const node of graph.nodes) {
    if (!ID.test(node.id) || !ID.test(node.operationId) || !ID.test(node.inputSchema) || !ID.test(node.outputSchema) || !DIGEST.test(node.resolvedInputDigest) || nodes.has(node.id)) fail("Typed nodes need unique identities, schemas and an exact resolved-input digest.")
    if (node.operationId === "instrumentation.calibrated-process" || node.operationId === "instrumentation.identified-design" || node.operationId.startsWith("logistics.corridor")) fail("Closed workflow owners cannot be nested inside a generic graph.")
    nodes.set(node.id, node)
  }
  const incoming = new Map<string, string[]>([...nodes.keys()].map(id => [id, []]))
  for (const edge of graph.edges) {
    const from = nodes.get(edge.from), to = nodes.get(edge.to)
    if (!from || !to || edge.from === edge.to) fail("Typed edges must join two distinct declared nodes.")
    if (from.outputSchema !== to.inputSchema) fail("A typed edge requires the upstream output schema to equal the downstream input schema.")
    incoming.get(edge.to)!.push(edge.from)
  }
  const pending = [...nodes.keys()].filter(id => incoming.get(id)!.length === 0)
  const order: string[] = []
  const indegree = new Map([...incoming.entries()].map(([id, edges]) => [id, edges.length]))
  while (pending.length) {
    const id = pending.sort()[0]!
    pending.splice(pending.indexOf(id), 1)
    order.push(id)
    for (const edge of graph.edges.filter(edge => edge.from === id)) {
      indegree.set(edge.to, indegree.get(edge.to)! - 1)
      if (indegree.get(edge.to) === 0) pending.push(edge.to)
    }
  }
  if (order.length !== nodes.size) fail("Typed workflow edges must be acyclic.")
  return { order }
}

export function openTypedWorkflow(graph: TypedGraph, holderId: string, token: string): WorkflowCheckpoint {
  const planned = preflightTypedWorkflow(graph)
  return seal({ workflowId: graph.workflowId, tenantId: graph.tenantId, order: planned.order, lease: lease(1, token, holderId), status: "RUNNING", committed: [] })
}

export function commitTypedStep(checkpoint: WorkflowCheckpoint, graph: TypedGraph, presented: WorkflowLease, step: CommittedStep): WorkflowCheckpoint {
  const current = verified(checkpoint, graph)
  sameLease(current.lease, presented)
  if (current.status !== "RUNNING") fail("Only a running leased workflow can commit a step.")
  const expected = current.order[current.committed.length]
  const node = graph.nodes.find(item => item.id === step.stepId)
  if (!node || step.stepId !== expected || step.resolvedInputDigest !== node.resolvedInputDigest || !DIGEST.test(step.outputDigest)) fail("A commit must be the next child and bind its preflight resolved input.")
  return seal({ ...body(current), committed: [...current.committed, { stepId: step.stepId, resolvedInputDigest: step.resolvedInputDigest, outputDigest: step.outputDigest }], status: current.committed.length + 1 === current.order.length ? "COMPLETED" : "RUNNING" })
}

export function crashTypedWorkflow(checkpoint: WorkflowCheckpoint, graph: TypedGraph, presented: WorkflowLease): WorkflowCheckpoint {
  const current = verified(checkpoint, graph)
  sameLease(current.lease, presented)
  if (current.status !== "RUNNING") fail("Only a running workflow can be marked crashed.")
  return seal({ ...body(current), status: "CRASHED" })
}

export function cancelTypedWorkflow(checkpoint: WorkflowCheckpoint, graph: TypedGraph, presented: WorkflowLease): WorkflowCheckpoint {
  const current = verified(checkpoint, graph)
  sameLease(current.lease, presented)
  if (current.status !== "RUNNING") fail("Only a running workflow can be cancelled.")
  return seal({ ...body(current), status: "CANCELLED" })
}

/** Resume after crash or cancel. The committed child prefix is kept and is not a completed result. */
export function resumeTypedWorkflow(checkpoint: WorkflowCheckpoint, graph: TypedGraph, next: WorkflowLease): WorkflowCheckpoint {
  const current = verified(checkpoint, graph)
  if (current.status !== "CRASHED" && current.status !== "CANCELLED") fail("Resume requires a crashed or cancelled prefix.")
  if (next.generation !== current.lease.generation + 1 || next.token === current.lease.token || !TOKEN.test(next.token) || !ID.test(next.holderId)) fail("Resume requires a newer fenced lease.")
  if (current.committed.length === current.order.length) fail("A finished prefix has no remaining child.")
  return seal({ ...body(current), lease: { generation: next.generation, token: next.token, holderId: next.holderId }, status: "RUNNING" })
}

function lease(generation: number, token: string, holderId: string): WorkflowLease {
  if (!Number.isSafeInteger(generation) || generation < 1 || generation > 16 || !TOKEN.test(token) || !ID.test(holderId)) fail("A workflow lease needs a bounded generation, holder and token.")
  return { generation, token, holderId }
}
function sameLease(current: WorkflowLease, presented: WorkflowLease) {
  if (current.generation !== presented.generation || current.token !== presented.token || current.holderId !== presented.holderId) fail("The presented lease does not hold the workflow fence.")
}
function body(checkpoint: WorkflowCheckpoint) {
  return { workflowId: checkpoint.workflowId, tenantId: checkpoint.tenantId, order: checkpoint.order, lease: checkpoint.lease, status: checkpoint.status, committed: checkpoint.committed }
}
function seal(value: Omit<WorkflowCheckpoint, "contract" | "admission" | "executionAuthorized" | "digest">): WorkflowCheckpoint {
  const unsigned = { contract: "pilot.typed-workflow-checkpoint.v1" as const, ...value, admission: "UNADMITTED" as const, executionAuthorized: false as const }
  return { ...unsigned, digest: `sha256:${hashCanonical(unsigned)}` }
}
function verified(checkpoint: WorkflowCheckpoint, graph: TypedGraph): WorkflowCheckpoint {
  const { digest, ...unsigned } = checkpoint
  if (checkpoint.contract !== "pilot.typed-workflow-checkpoint.v1" || digest !== `sha256:${hashCanonical(unsigned)}` || checkpoint.admission !== "UNADMITTED" || checkpoint.executionAuthorized !== false) fail("The workflow checkpoint failed custody verification.")
  const planned = preflightTypedWorkflow(graph)
  if (checkpoint.workflowId !== graph.workflowId || checkpoint.tenantId !== graph.tenantId || checkpoint.order.join() !== planned.order.join()) fail("Resume must use the same preflight order.")
  if (checkpoint.committed.some((step, index) => step.stepId !== checkpoint.order[index] || step.resolvedInputDigest !== graph.nodes.find(node => node.id === step.stepId)?.resolvedInputDigest)) fail("The committed prefix does not match the preflight inputs.")
  return checkpoint
}
function fail(message: string): never { throw new FoundationError("typed-workflow", message, 409) }
