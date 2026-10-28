import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { loadAcquisitionControllerConfig } from "../src/pilot/acquisition-controller"
import { loadWorkflowControllerConfig } from "../src/pilot/workflow-controller"
import { repoRoot } from "./support"

const compose = fs.readFileSync(path.join(repoRoot, "deploy/pilot/compose.yml"), "utf8")
const dockerfile = fs.readFileSync(path.join(repoRoot, "Dockerfile"), "utf8")
const base = { NODE_ENV: "test" as const, PILOT_LOCAL_REHEARSAL: "true", PILOT_TENANT_ID: "pilot-huron-south" }
const acquisition = { ...base, PILOT_ACQUISITION_SYNTHETIC: "true", PILOT_ACQUISITION_SYNTHETIC_URL: "http://127.0.0.1:9999/acquisition/pages", PILOT_ACQUISITION_TOKEN_FILE: "/run/secrets/acquisition_controller_token", PILOT_ACQUISITION_PLAN_ID: "source-coherence" }
const workflow = { ...base, PILOT_WORKFLOW_LOCAL: "true", PILOT_WORKFLOW_TOKEN_FILE: "/run/secrets/workflow_controller_token", PILOT_WORKFLOW_PLAN_ID: "source-coherence" }

test("both canonical controller endpoints reach the declared application listener and pass their real configuration contracts", () => {
  const port = /^\s*PORT=([0-9]+)\s*$/m.exec(dockerfile)?.[1]
  assert.ok(port, "The application image must declare its listener.")
  for (const [variable, endpoint, configure] of [
    ["PILOT_ACQUISITION_API", "/api/pilot/acquisition", (api: string) => loadAcquisitionControllerConfig({ ...acquisition, PILOT_ACQUISITION_API: api })],
    ["PILOT_WORKFLOW_API", "/api/pilot/workflows", (api: string) => loadWorkflowControllerConfig({ ...workflow, PILOT_WORKFLOW_API: api })],
  ] as const) {
    const declared = new RegExp(`^\\s+${variable}:\\s*(http://app:[0-9]+/[^\\s]+)\\s*$`, "m").exec(compose)?.[1]
    assert.ok(declared, "The canonical controller must declare one fixed private API endpoint.")
    const url = new URL(declared); assert.equal(url.port, port); assert.equal(url.pathname, endpoint)
    assert.equal(configure(declared).api, declared)
    for (const incorrect of ["3000", "4318", "80"]) { const wrong = new URL(declared); wrong.port = incorrect; assert.throws(() => configure(wrong.href)) }
  }
})

test("local workflow enablement reaches the application while each controller still rejects a missing local opt-in", () => {
  const app = /^  app:\n([\s\S]*?)(?=^  [A-Za-z0-9_-]+:)/m.exec(compose)?.[1]
  assert.ok(app?.includes('PILOT_LOCAL_REHEARSAL: ${PILOT_LOCAL_REHEARSAL:-false}'))
  assert.ok(app?.includes('PILOT_WORKFLOW_LOCAL: ${PILOT_WORKFLOW_LOCAL:-false}'))
  assert.throws(() => loadWorkflowControllerConfig({ ...workflow, PILOT_WORKFLOW_API: "http://app:4317/api/pilot/workflows", PILOT_WORKFLOW_LOCAL: "false" }))
  assert.throws(() => loadAcquisitionControllerConfig({ ...acquisition, PILOT_ACQUISITION_API: "http://app:4317/api/pilot/acquisition", PILOT_LOCAL_REHEARSAL: "false" }))
})
