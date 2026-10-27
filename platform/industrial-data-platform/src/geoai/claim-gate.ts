import type { Chain } from "../flow/chain"

/**
 * Pin of https://github.com/muend/geoai-skills at the commit inspected on 25 Oct 2026.
 * MIT, copyright Muhammed Enes Duran. The skills are not installed here.
 * Their published behavior gate fails both of its own conditions, so those scores are not our qualification.
 */

export const GEOAI_PIN = {
  repository: "muend/geoai-skills",
  commit: "19937ce14c7d60d764732cc2688c6a3dd92f6d0e",
  license: "MIT",
  copyright: "Muhammed Enes Duran",
  installed: false,
  benchmarkAdopted: false,
  routingPooledWithBehavior: false,
  behavior: {
    judgedBy: "model",
    humanVerified: false,
    casesMeetingEveryCriterion: "18/92",
    criticalFailures: "4/92",
    requiredCasePass: "85%",
    requiredCriticalFailures: "2%",
    gatePassed: false,
  },
} as const

export const GEOAI_SKILLS = [
  "geoai-orchestrator",
  "geo-data-engineering",
  "google-earth-engine",
  "remote-sensing-analysis",
  "point-cloud-lidar",
  "terrain-hydrology",
  "movement-trajectory",
  "geo-deep-learning",
  "change-detection",
  "ml-experiment-standards",
  "spatial-statistics",
  "geostatistics-interpolation",
  "mcda-suitability-analysis",
  "network-accessibility-analysis",
  "postgis-spatial-sql",
  "cartography-geoviz",
  "swe-devops-standards",
  "arcgis-pro-automation",
] as const

export type SkillName = (typeof GEOAI_SKILLS)[number]

export type Claim =
  | { kind: "area"; crs: string | null; unit: string | null }
  | { kind: "changed-area"; sameSensor: boolean; sameSeason: boolean; registered: boolean; uncertainty: string | null }
  | { kind: "distance"; crs: string | null; unit: string | null }
  | { kind: "trajectory"; timeScale: string | null; positions: number }
  | { kind: "interpolation"; sampleCount: number; uncertainty: string | null }
  | { kind: "route-barrier"; capacityConfirmed: boolean; missingCosts: string[] }
  | { kind: "map-certificate"; frame: string | null; uncertainty: string | null }

export type ClaimStop = {
  stopped: boolean
  skill: SkillName
  invoked: false
  reason: string
  needed: string[]
}

export function assessClaim(claim: Claim): ClaimStop {
  if (claim.kind === "area" || claim.kind === "distance") {
    const geographic = claim.crs === "EPSG:4326" || claim.crs === "OGC:CRS84" || claim.crs == null
    if (geographic || !claim.unit) {
      return stop("geo-data-engineering", "A geographic CRS does not support an area or distance claim.", ["projected CRS", "unit"])
    }
  }
  if (claim.kind === "changed-area") {
    const needed = [
      !claim.sameSensor ? "same sensor and processing level" : null,
      !claim.sameSeason ? "comparable season" : null,
      !claim.registered ? "registration" : null,
      !claim.uncertainty ? "error-adjusted uncertainty" : null,
    ].filter((item): item is string => Boolean(item))
    if (needed.length) return stop("change-detection", "Two scenes do not support a changed-area claim.", needed)
  }
  if (claim.kind === "trajectory") {
    if (!claim.timeScale || claim.positions < 2) return stop("movement-trajectory", "A trajectory needs a time scale and at least two positions.", ["time scale", "positions"])
  }
  if (claim.kind === "interpolation") {
    if (claim.sampleCount < 3 || !claim.uncertainty) return stop("geostatistics-interpolation", "An interpolated surface needs samples and an uncertainty.", ["samples", "uncertainty"])
  }
  if (claim.kind === "route-barrier") {
    if (!claim.capacityConfirmed || claim.missingCosts.length > 0) {
      return stop("network-accessibility-analysis", "A route with open capacity or missing costs is not an executable plan.", ["confirmed capacity", ...claim.missingCosts])
    }
  }
  if (claim.kind === "map-certificate") {
    if (!claim.frame || !claim.uncertainty) return stop("cartography-geoviz", "A drawing without frame and uncertainty is not a location certificate.", ["frame", "uncertainty"])
  }
  return { stopped: false, skill: "geoai-orchestrator", invoked: false, reason: "The stated preconditions hold. This is not a qualification of the upstream skill suite.", needed: [] }
}

export function reviewChainClaims(chain: Chain): ClaimStop[] {
  const current = chain.versions[chain.versions.length - 1]
  const weather = current.observations.find((item) => item.property === "weather")
  return [
    assessClaim({ kind: "changed-area", sameSensor: false, sameSeason: false, registered: false, uncertainty: weather?.uncertainty ?? null }),
    assessClaim({ kind: "route-barrier", capacityConfirmed: current.lane.capacity === "confirmed", missingCosts: current.opportunity.missingCosts }),
    assessClaim({ kind: "map-certificate", frame: null, uncertainty: current.flow.uncertainty }),
    assessClaim({ kind: "area", crs: "EPSG:4326", unit: null }),
  ]
}

function stop(skill: SkillName, reason: string, needed: string[]): ClaimStop {
  return { stopped: true, skill, invoked: false, reason, needed }
}
