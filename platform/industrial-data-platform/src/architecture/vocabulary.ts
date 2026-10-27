/** Closed vocabularies for the skeleton. Instances do not add values here. */

export const CYCLE = [
  "acquire",
  "preserve-evidence",
  "compile-corpus",
  "establish-state",
  "project",
  "compute",
  "investigate",
  "act",
  "observe",
] as const

export type CycleStage = (typeof CYCLE)[number]

export const RULES = [
  { id: "evidence-is-not-state", statement: "Evidence is not state." },
  { id: "canonical-is-not-the-corpus", statement: "Canonical state is not the entire corpus." },
  { id: "inquiry-may-be-wrong", statement: "Inquiry is allowed to be wrong." },
  { id: "computation-is-not-truth", statement: "Computation produces derived objects, not truth automatically." },
  { id: "projection-does-not-mutate", statement: "Projection never mutates its source." },
  { id: "identity-survives-representation", statement: "Identity survives representation changes." },
  { id: "promotion-crosses-validation", statement: "Every promoted result crosses an explicit validation boundary." },
] as const

export const PRODUCTS = [
  { id: "caravan", covers: "Logistics, freight, cargo, and supply-chain movement." },
  { id: "tradewind", covers: "Markets, instruments, pricing, and risk." },
  { id: "landshark", covers: "Parcels, zoning, entitlements, and development state." },
] as const

export const ACTIVITIES = [
  { id: "platform", href: "/area/platform", label: "Platform" },
  { id: "acquisition", href: "/area/acquisition", label: "Acquisition" },
  { id: "corpus", href: "/area/corpus", label: "Corpus" },
  { id: "notations", href: "/area/notations", label: "Notations" },
  { id: "inquiry", href: "/area/inquiry", label: "Inquiry" },
  { id: "coordination", href: "/area/coordination", label: "Coordination" },
] as const

export type ActivityId = (typeof ACTIVITIES)[number]["id"]

export type Standing = "PRESENT" | "BOUNDED" | "FIXTURE" | "CONTRACT" | "DOCTRINE" | "ABSENT"

export type Fabric =
  | "firm"
  | "doctrine"
  | "runtime"
  | "world"
  | "acquisition"
  | "corpus"
  | "state"
  | "compute"
  | "projection"
  | "application"
  | "space"
  | "coordination"
