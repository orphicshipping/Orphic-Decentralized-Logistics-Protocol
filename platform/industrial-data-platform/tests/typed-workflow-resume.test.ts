import assert from "node:assert/strict"
import test from "node:test"
import { cancelTypedWorkflow, commitTypedStep, crashTypedWorkflow, openTypedWorkflow, resumeTypedWorkflow, type TypedGraph } from "../src/pilot/typed-workflow-resume"

const token = "a".repeat(64)
const nextToken = "b".repeat(64)
const digest = (value: string) => `sha256:${value.repeat(64)}`
function graph(): TypedGraph {
  return { workflowId: "resin-review", tenantId: "pilot-huron-south", nodes: [
    { id: "intake", operationId: "evidence.intake", inputSchema: "evidence.intake.v1", outputSchema: "evidence.claim.v1", resolvedInputDigest: digest("1") },
    { id: "review", operationId: "evidence.review", inputSchema: "evidence.claim.v1", outputSchema: "evidence.review.v1", resolvedInputDigest: digest("2") },
  ], edges: [{ from: "intake", to: "review" }] }
}

test("a crashed child prefix resumes only under a new fence and does not rerun the committed step", () => {
  const declared = graph()
  const opened = openTypedWorkflow(declared, "worker-a", token)
  const committed = commitTypedStep(opened, declared, opened.lease, { stepId: "intake", resolvedInputDigest: digest("1"), outputDigest: digest("3") })
  const crashed = crashTypedWorkflow(committed, declared, opened.lease)
  assert.equal(crashed.status, "CRASHED")
  assert.equal(crashed.executionAuthorized, false)
  assert.equal(crashed.committed.length, 1)
  assert.throws(() => commitTypedStep(crashed, declared, opened.lease, { stepId: "review", resolvedInputDigest: digest("2"), outputDigest: digest("4") }), /running/)
  const resumed = resumeTypedWorkflow(crashed, declared, { generation: 2, token: nextToken, holderId: "worker-b" })
  assert.equal(resumed.status, "RUNNING")
  assert.deepEqual(resumed.committed, crashed.committed)
  assert.throws(() => commitTypedStep(resumed, declared, opened.lease, { stepId: "review", resolvedInputDigest: digest("2"), outputDigest: digest("4") }), /fence/)
  const finished = commitTypedStep(resumed, declared, resumed.lease, { stepId: "review", resolvedInputDigest: digest("2"), outputDigest: digest("4") })
  assert.equal(finished.status, "COMPLETED")
  assert.equal(finished.admission, "UNADMITTED")
})

test("cancel retains the prefix, schema mismatches and closed owners are refused", () => {
  const declared = graph()
  const opened = openTypedWorkflow(declared, "worker-a", token)
  const cancelled = cancelTypedWorkflow(opened, declared, opened.lease)
  assert.equal(cancelled.status, "CANCELLED")
  assert.deepEqual(cancelled.committed, [])
  const resumed = resumeTypedWorkflow(cancelled, declared, { generation: 2, token: nextToken, holderId: "worker-a" })
  assert.equal(resumed.order[0], "intake")
  const mismatched = graph()
  mismatched.nodes[1]!.inputSchema = "other.v1"
  assert.throws(() => openTypedWorkflow(mismatched, "worker-a", token), /schema/)
  const closed = graph()
  closed.nodes[0]!.operationId = "instrumentation.calibrated-process"
  assert.throws(() => openTypedWorkflow(closed, "worker-a", token), /Closed workflow/)
  const wrong = graph()
  assert.throws(() => commitTypedStep(opened, wrong, opened.lease, { stepId: "intake", resolvedInputDigest: digest("9"), outputDigest: digest("3") }), /resolved input/)
})
