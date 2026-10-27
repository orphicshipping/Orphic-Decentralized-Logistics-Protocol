import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { Journal } from "../foundation/journal"
import { ACCEPTANCE_CRITERIA, type Criterion } from "./operating-contract"

/**
 * Local envelope for the existing fifteen criteria.
 * Thresholds stay unresolved. A measurement is not a pass.
 */

export type WorkloadOutcome = "met" | "not-met" | "not-executed" | "not-evaluable"

export type WorkloadRow = {
  id: (typeof ACCEPTANCE_CRITERIA)[number]
  version: "industrial.operating.v1"
  value: null
  threshold: null
  thresholdAuthority: "unresolved"
  outcome: WorkloadOutcome
  sampleCount: number | null
  durationMilliseconds: number | null
  unit: string | null
  method: string
  result: number | null
  remaining: string
}

const WORDING: Record<(typeof ACCEPTANCE_CRITERIA)[number], string> = {
  availability: "Share of successful reads of the retained journal during the sample.",
  "tail-latency": "Upper tail of append latency. One sample is not a production tail claim.",
  "freshness-lag": "Delay from a new journal event until a following read can see it. Archive cadence is not stream latency.",
  "positional-uncertainty": "Position error bound for a program workload. A header approximation is not that bound.",
  "time-uncertainty": "Time-scale uncertainty required by the program. Coverage of a leap table is not that threshold.",
  "quantity-uncertainty": "Quantity uncertainty across extraction, production, and movement.",
  "reconciliation-error": "Disagreement after identity and blob-digest reconciliation.",
  "recovery-point-objective": "Permitted data loss. An unapproved number is not a recovery objective.",
  "recovery-time-objective": "Permitted recovery duration. A measured local copy time is not that objective.",
  retention: "How long retained records must remain available.",
  "operating-cost": "Cost to operate the program.",
  "support-coverage": "Hours and roles available to support the program.",
  "event-rate": "Sustained events accepted per unit time.",
  "concurrent-jobs": "Concurrent acquisition jobs the program must carry.",
  "historical-volume": "Retained history the program must hold and replay.",
}

export function measureCriteria(input: { revision: string | null; node: string }): {
  environment: { revision: string | null; node: string; arch: string; cpu: string | null }
  rows: WorkloadRow[]
  criteriaRemainNull: true
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "closure-workload-"))
  try {
    const journal = new Journal(root)
    const appends: number[] = []
    for (let index = 0; index < 50; index += 1) {
      const started = process.hrtime.bigint()
      journal.append("workload.sample", { index, fixture: false }, "2026-10-24T22:00:00.000Z")
      appends.push(Number(process.hrtime.bigint() - started) / 1e6)
    }
    const batchStarted = process.hrtime.bigint()
    for (let index = 50; index < 250; index += 1) {
      journal.append("workload.sample", { index, fixture: false }, "2026-10-24T22:00:00.000Z")
    }
    const batchMilliseconds = Number(process.hrtime.bigint() - batchStarted) / 1e6
    const replays: number[] = []
    let replayFailures = 0
    for (let index = 0; index < 20; index += 1) {
      const started = process.hrtime.bigint()
      try {
        const events = journal.read()
        if (events.length !== 250) replayFailures += 1
      } catch {
        replayFailures += 1
      }
      replays.push(Number(process.hrtime.bigint() - started) / 1e6)
    }
    const seenStarted = process.hrtime.bigint()
    journal.append("workload.sample", { index: 250, fixture: false }, "2026-10-24T22:00:00.000Z")
    const seen = journal.read().length === 251
    const freshnessMilliseconds = Number(process.hrtime.bigint() - seenStarted) / 1e6
    const environment = {
      revision: input.revision,
      node: input.node,
      arch: process.arch,
      cpu: os.cpus()[0]?.model ?? null,
    }
    const rows: WorkloadRow[] = ACCEPTANCE_CRITERIA.map((id) => ({
      id,
      version: "industrial.operating.v1",
      value: null,
      threshold: null,
      thresholdAuthority: "unresolved",
      outcome: "not-evaluable",
      sampleCount: null,
      durationMilliseconds: null,
      unit: null,
      method: WORDING[id],
      result: null,
      remaining: "The numeric threshold has no owner decision.",
    }))
    fill(rows, "availability", {
      sampleCount: 20,
      durationMilliseconds: sum(replays),
      unit: "successful-read-fraction",
      result: (20 - replayFailures) / 20,
      method: "Twenty full journal replays after 250 appends. No availability threshold is approved.",
    })
    fill(rows, "tail-latency", {
      sampleCount: appends.length,
      durationMilliseconds: sum(appends),
      unit: "milliseconds",
      result: percentile(appends, 0.99),
      method: "Sample p99 of 50 single appends. This is the sample envelope, not a production tail.",
    })
    fill(rows, "freshness-lag", {
      sampleCount: seen ? 1 : 0,
      durationMilliseconds: freshnessMilliseconds,
      unit: "milliseconds",
      result: seen ? freshnessMilliseconds : null,
      outcome: seen ? "not-evaluable" : "not-executed",
      method: "One local append followed by a read. No stream and no freshness threshold.",
      remaining: "No live feed was measured. A predicted stamp is not an observation.",
    })
    fill(rows, "positional-uncertainty", {
      outcome: "not-executed",
      method: "No surveyed tie or attached receiver was measured.",
      remaining: "Physical survey or an attached receiver, plus an approved uncertainty threshold.",
    })
    fill(rows, "time-uncertainty", {
      outcome: "not-evaluable",
      method: "Leap-second coverage is pinned separately. This row does not convert that coverage into a criterion.",
      remaining: "An approved time-uncertainty threshold.",
    })
    fill(rows, "quantity-uncertainty", {
      outcome: "not-executed",
      method: "Huron South remains a regression fixture. No program quantity workload was measured.",
      remaining: "A program quantity workload and an approved threshold.",
    })
    fill(rows, "reconciliation-error", {
      outcome: "not-evaluable",
      method: "Identity reconciliation belongs to the migration rehearsal. No error threshold is approved.",
      remaining: "An approved reconciliation tolerance. Row counts are not that tolerance.",
    })
    fill(rows, "recovery-point-objective", {
      outcome: "not-evaluable",
      method: "Local restore loss is recorded by the custody rehearsal. No recovery-point threshold is approved.",
      remaining: "An approved recovery-point objective and a remote destination.",
    })
    fill(rows, "recovery-time-objective", {
      outcome: "not-evaluable",
      method: "Local restore duration is recorded by the custody rehearsal. No recovery-time threshold is approved.",
      remaining: "An approved recovery-time objective.",
    })
    fill(rows, "retention", {
      sampleCount: 251,
      unit: "events-retained-in-sample",
      result: journal.read().length,
      method: "Events written in this sample were still readable at the end of the sample. Retention duration is not approved.",
      remaining: "An approved retention period.",
    })
    fill(rows, "operating-cost", {
      outcome: "not-executed",
      method: "No cost ledger was read.",
      remaining: "A cost source and an approved budget. This rehearsal does not invent a cost.",
    })
    fill(rows, "support-coverage", {
      outcome: "not-executed",
      method: "No support roster was read.",
      remaining: "A support roster and an approved coverage window.",
    })
    fill(rows, "event-rate", {
      sampleCount: 200,
      durationMilliseconds: batchMilliseconds,
      unit: "events-per-second",
      result: batchMilliseconds > 0 ? 200 / (batchMilliseconds / 1000) : null,
      method: "Two hundred sequential local appends. No accepted event-rate threshold.",
    })
    fill(rows, "concurrent-jobs", {
      outcome: "not-executed",
      sampleCount: 0,
      unit: "jobs",
      result: null,
      method: "The acquisition runtime default of 2 is an engineering cap, not this criterion. No concurrent program job mix was run.",
      remaining: "A program concurrency threshold and a real job mix.",
    })
    fill(rows, "historical-volume", {
      sampleCount: 251,
      unit: "events",
      result: 251,
      method: "Sample volume only. It is not the extraction, production, and movement history.",
      remaining: "The retained program history and an approved volume threshold.",
    })
    return { environment, rows, criteriaRemainNull: true }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

export function criteriaStillUnresolved(criteria: Criterion[]): boolean {
  return criteria.every((item) => item.value === null && item.presence === "unavailable")
}

function fill(rows: WorkloadRow[], id: WorkloadRow["id"], patch: Partial<WorkloadRow>) {
  const row = rows.find((item) => item.id === id)
  if (!row) return
  Object.assign(row, patch)
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[index]
}
