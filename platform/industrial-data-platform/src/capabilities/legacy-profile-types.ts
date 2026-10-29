/** A reviewed, literal allowlist. Profile identity is independent of the runtime
 * binding; changing these conventions invalidates earlier capability envelopes. */
export type LegacyMethodProfile = {
  id: string
  version: string
  inputSchema: string
  outputSchema: string
  entrypoint: string
  units: string
  coordinates: string
  time: string
  uncertainty: string
  limits: readonly string[]
  /** JSON pointer paths; `*` visits a bounded collection in its existing order.
   * Missing paths remain explicit missing values, never defaulted conventions. */
  conventionPaths: readonly string[]
  referenceTests: readonly string[]
}
