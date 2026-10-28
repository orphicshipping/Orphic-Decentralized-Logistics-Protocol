import assert from "node:assert/strict"
import test from "node:test"
import { validateCorridorReleaseCustody } from "../src/pilot/corridor-release-custody"
import { CORRIDOR_STEPS } from "../src/pilot/corridor-workflow"
import { corridorReleaseFixture } from "./fixtures/corridor-release"

const policy = { sourceCommit: "a".repeat(40), tenantId: "unit-tenant", images: { node: `sha256:${"1".repeat(64)}`, rust: `sha256:${"2".repeat(64)}`, julia: `sha256:${"3".repeat(64)}` }, catalog: CORRIDOR_STEPS.map(stage => ({ id: stage.id, version: stage.version, runtime: stage.runtime, sourceDigest: "b".repeat(64) })) }

test("corridor document custody binds all four source/image/attempt records, parent export and mapping hold without granting authority", () => {
  assert.doesNotThrow(() => validateCorridorReleaseCustody(corridorReleaseFixture(policy), policy))
})

test("wrong source/tenant/runtime, missing stages or attempt lineage, guessed holds and authority changes cannot close corridor custody", () => {
  // Deliberately malformed JSON documents stay confined to unit fixtures.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mutations: Array<(value: any) => void> = [
    value => { value.sourceCommit = "f".repeat(40) }, value => { value.tenantId = "other" }, value => { value.children.pop() },
    value => { value.children[1].jobId = value.children[0].jobId }, value => { value.children[1].runtime = "node" },
    value => { value.children[0].imageDigest = policy.images.node }, value => { value.children[0].sourceDigest = "f".repeat(64) },
    value => { value.children[0].attemptHistory.events.pop() }, value => { value.children[0].attemptHistory.truncated = true },
    value => { value.children[0].attemptHistory.unrecordedThroughGeneration = 1 }, value => { value.children[0].attemptHistory.events[1].attemptId = "00000000-0000-0000-0000-000000000001" },
    value => { value.children[0].attemptHistory.events[1].outputDigest = "f".repeat(64) }, value => { value.children[0].attemptHistory.events.forEach((event: { generation: number }) => { event.generation = 2 }) },
    value => { value.children[0].attemptHistory.events[1].selection.imageDigest = policy.images.node }, value => { value.children[0].maxAttempts = 4 },
    value => { value.children[0].resources.gpuCount = 1 }, value => { value.parentExport.downloadMatches = false }, value => { value.parentExport.source.runId = "other" },
    value => { value.parentExport.sourceReadReceiptHash = value.parentExport.readReceiptHash }, value => { value.held.childJobs = 1 }, value => { value.held.priorRunHistoryPreserved = false },
    value => { value.mapping.observationDigest = `sha256:${"f".repeat(64)}`; value.sourceEvidence = value.sourceEvidence.filter((item: { observationId: string }) => item.observationId !== value.mapping.observationId) },
    value => { value.sourceRights = "APPROVED" }, value => { value.independentValidation = "PASSED" }, value => { value.productionAuthorized = true }, value => { value.physicalActionAuthorized = true },
  ]
  for (const mutate of mutations) { const value = corridorReleaseFixture(policy); mutate(value); assert.throws(() => validateCorridorReleaseCustody(value, policy)) }
})
