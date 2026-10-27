import fs from "node:fs"
import path from "node:path"

import { FoundationError, isFoundationError } from "./canonical"
import type { Foundation } from "./foundation"
import { evaluateGates, inspectHandoff, loadPillars } from "./handoff"
import { BLOCKED_PROFILES } from "./owners"
import { qualifyPortfolio } from "../platform/pipeline"
import { INVENTORY } from "../platform/inventory"
import { industrialReport } from "../industrial/report"
import { productReport } from "../products/report"
import { COPPER_CANDIDATE } from "../decision/example"
import { openCase } from "../decision/workflow"
import { planEnquiry, WORKED_ENQUIRY } from "../logistics/workflow"
import { openingChain } from "../flow/chain"
import { operatorReplaySchedule } from "../platform/schedule"
import { SYSTEM } from "../platform/system"
import { LOCAL, deskView, runEngineeringQualification } from "./qualification"

export const API_PATHS = [
  "desk",
  "query",
  "assess",
  "drilldown",
  "correct",
  "revoke-right",
  "projection",
  "execute",
  "reopen",
  "rerun",
  "release",
  "restore-probe",
  "gates",
  "seams",
  "pillars",
  "qualification",
  "reset",
  "exact-scan",
  "list",
  "portfolio",
  "retrieve",
  "spatial",
  "commerce",
  "industrial",
  "products",
  "decision",
  "operations",
  "flows",
] as const

export type HandlerDeps = {
  foundation: () => Foundation
  reset?: () => Foundation
}

function tokenFrom(request: Request, body: Record<string, unknown> | null): string | undefined {
  const header = request.headers.get("authorization")
  if (header?.toLowerCase().startsWith("bearer ")) return header.slice(7).trim()
  if (typeof body?.token === "string") return body.token
  return undefined
}

function json(status: number, body: unknown): Response {
  return Response.json(body, { status })
}

function fail(error: unknown): Response {
  if (isFoundationError(error)) {
    return json(error.http, { error: error.code, message: error.message })
  }
  const message = error instanceof Error ? error.message : "The desk failed closed."
  return json(500, { error: "internal", message })
}

export async function handleRequest(
  request: Request,
  segments: string[],
  deps: HandlerDeps,
): Promise<Response> {
  const route = segments.join("/")
  if (!API_PATHS.includes(route as (typeof API_PATHS)[number])) {
    try {
      deps.foundation().identify(tokenFrom(request, null))
    } catch (error) {
      return fail(error)
    }
    return json(404, { error: "not-found", message: "No such route." })
  }
  let body: Record<string, unknown> | null = null
  if (request.method === "POST") {
    try {
      body = (await request.json()) as Record<string, unknown>
    } catch {
      body = null
    }
  }
  const token = tokenFrom(request, body)
  if (!token) {
    return json(401, {
      error: "unauthenticated",
      message: "Every route requires a trusted session.",
    })
  }
  try {
    const fx = deps.foundation()
    fx.identify(token)
    switch (route) {
      case "desk":
        fx.authorize(token, "publish")
        return json(200, view(fx))
      case "query":
        return json(
          200,
          fx.query({
            token,
            text: String(body?.text ?? ""),
            freshness: body?.freshness === "published" ? "published" : "current",
          }),
        )
      case "assess":
        return json(
          200,
          fx.assess(token, body?.freshness === "published" ? "published" : "current"),
        )
      case "drilldown":
        return json(200, fx.drilldown(token, String(body?.assertionId ?? "")))
      case "correct":
        return json(200, fx.recordGoverningDecision(token))
      case "revoke-right":
        return json(200, fx.revokeRight(token, String(body?.rightId ?? LOCAL.rights.ben)))
      case "projection": {
        const op = String(body?.op ?? "catchup")
        if (op === "begin") return json(200, fx.beginPublication(token))
        if (op === "abort") return json(200, fx.abortPublication(token))
        if (op === "commit") return json(200, fx.commitPublication(token))
        if (op === "rebuild") return json(200, fx.rebuildProjection(token))
        return json(200, fx.publishUntilCurrent(token))
      }
      case "execute":
        return json(
          200,
          fx.execute({
            token,
            profileId: String(body?.profileId ?? ""),
            documentId: String(body?.documentId ?? ""),
          }),
        )
      case "reopen":
        return json(200, fx.reopen(token, String(body?.resultId ?? "")))
      case "rerun":
        return json(200, fx.rerun(token, String(body?.resultId ?? "")))
      case "release":
        return json(200, fx.release(token))
      case "exact-scan":
        return json(200, fx.projectionParity(token))
      case "list":
        return json(
          200,
          fx.list({
            token,
            afterSeq: Number(body?.afterSeq ?? 0),
            limit: body?.limit === undefined ? undefined : Number(body.limit),
          }),
        )
      case "restore-probe": {
        const dest = path.join(fx.root, "..", "restore-probe")
        const restored = fx.restoreTo(token, dest)
        let expired = "served"
        try {
          restored.query({ token: LOCAL.tokens.expired, text: "PE-HD-4360" })
        } catch (error) {
          expired = error instanceof FoundationError ? error.code : "error"
        }
        let ada = "served"
        try {
          restored.query({ token: LOCAL.tokens.ada, text: "PE-HD-4360" })
        } catch (error) {
          ada = error instanceof FoundationError ? error.code : "error"
        }
        return json(200, {
          sealed: restored.sealStatus(),
          owner: restored.policyOwner(),
          expired,
          ada,
          keptAt: dest,
        })
      }
      case "gates":
        fx.authorize(token, "read")
        return json(200, evaluateGates(fx.repoRoot))
      case "seams": {
        fx.authorize(token, "read")
        const inspection = inspectHandoff(fx.repoRoot)
        return json(200, inspection)
      }
      case "pillars":
        fx.authorize(token, "read")
        return json(200, { pillars: loadPillars(fx.repoRoot) })
      case "qualification": {
        fx.authorize(token, "publish")
        const workRoot = path.join(fx.root, "..", "qualification-run")
        fs.rmSync(workRoot, { recursive: true, force: true })
        const trace = runEngineeringQualification({
          repoRoot: fx.repoRoot,
          workRoot,
        })
        return json(200, trace)
      }
      case "spatial":
        return json(200, fx.spatialReport(token))
      case "commerce":
        return json(200, fx.commerceReport(token))
      case "industrial":
        fx.authorize(token, "read")
        return json(200, industrialReport(fx.repoRoot))
      case "products":
        fx.authorize(token, "read")
        return json(200, productReport(fx.repoRoot))
      case "decision":
        fx.authorize(token, "read")
        return json(200, openCase(String(body?.id ?? "copper-worked"), COPPER_CANDIDATE))
      case "operations":
        fx.authorize(token, "read")
        return json(200, planEnquiry(WORKED_ENQUIRY))
      case "flows":
        fx.authorize(token, "read")
        return json(200, openingChain())
      case "retrieve": {
        const mode = body?.mode
        const selected =
          mode === "authoritative" || mode === "refusal" || mode === "decision" || mode === "review"
            ? mode
            : "review"
        return json(200, fx.retrieve(token, { text: String(body?.text ?? ""), mode: selected }))
      }
      case "portfolio": {
        if (request.method === "GET") {
          fx.identify(token)
          return json(200, portfolioReport(fx))
        }
        fx.authorize(token, "publish")
        const report = await qualifyPortfolio(fx)
        fs.mkdirSync(path.join(fx.repoRoot, "evidence"), { recursive: true })
        fs.writeFileSync(
          path.join(fx.repoRoot, "evidence/ingestion-matrix.json"),
          `${JSON.stringify(report, null, 2)}\n`,
        )
        fx.publishUntilCurrent(token)
        return json(200, report)
      }
      case "reset": {
        fx.authorize(token, "publish")
        if (!deps.reset) {
          return json(409, { error: "reset-unavailable", message: "This process cannot reset the desk." })
        }
        const next = deps.reset()
        return json(200, view(next))
      }
      default:
        return json(404, { error: "not-found", message: "No such route." })
    }
  } catch (error) {
    return fail(error)
  }
}

function view(fx: Foundation) {
  const gates = evaluateGates(fx.repoRoot)
  const inspection = inspectHandoff(fx.repoRoot)
  const pillars = loadPillars(fx.repoRoot)
  return {
    ...deskView(fx, {
      gates: gates.gates,
      seams: {
        count: 12,
        resolved: inspection.ok ? 12 : 12 - inspection.problems.length,
      },
      pillars,
      protectedInputCount: 12,
      evidenceAgrees: inspection.ok,
    }),
    blockedProfiles: BLOCKED_PROFILES,
    inspectionOk: inspection.ok,
  }
}

export function deskPayload(fx: Foundation) {
  return view(fx)
}

export function portfolioReport(fx: Foundation) {
  const qualified = [...fx.fold().candidates.values()].filter((item) => item.standing === "UNADMITTED")
  return {
    system: SYSTEM,
    production: "NO-GO" as const,
    schedule: operatorReplaySchedule("ws-source-qualification"),
    denominator: INVENTORY.length,
    programOf21: INVENTORY.filter((source) => source.inProgramOf21).length,
    inventory: INVENTORY,
    unadmittedCandidates: qualified.length,
    admittedInQualificationWorkspace: [...fx.fold().assertions.values()].filter(
      (item) => item.workspaceId === "ws-source-qualification" && item.status === "admitted",
    ).length,
  }
}
