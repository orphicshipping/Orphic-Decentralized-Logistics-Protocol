import { FoundationError } from "./canonical"

/** Explicit local opt-in only. A production process cannot enable fixture identities. */
export function fixtureDeskEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.NODE_ENV === "development" || env.NODE_ENV === "test")
    && env.ORPHIC_FIXTURE_API === "true" && env.PILOT_DEPLOYMENT !== "true"
}

export function requireFixtureDesk(): void {
  if (!fixtureDeskEnabled()) throw new FoundationError("fixture-disabled", "Local fixture APIs are disabled.", 404)
}
