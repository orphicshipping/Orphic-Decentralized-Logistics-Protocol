import { BUILT_IMAGE_NAMES, BUILT_IMAGE_TARGETS } from "../src/pilot/release-image-map"
import { REDIS_SOURCE } from "../src/pilot/release-inventory"
import { validateBuildImageInputs } from "../src/pilot/build-image-inputs"
import { runLocalDocker } from "../src/pilot/local-docker"
import { assertGuardianBuildOrder } from "../src/pilot/julia-guardian-build"

const [command] = process.argv.slice(2)
if (process.argv.length !== 3) throw new Error("Supply one bounded release build-plan operation.")
if (command === "services") {
  // Build the largest remaining runtime before accumulating the smaller final
  // images. Julia still requires the completed same-source Node guardian.
  const peakFirst = ["app", "node", "julia"] as const
  const order = [...peakFirst, ...BUILT_IMAGE_NAMES.filter(role => !(peakFirst as readonly string[]).includes(role))]
  const services = order.map(role => BUILT_IMAGE_TARGETS[role].service)
  assertGuardianBuildOrder(services)
  process.stdout.write(services.join("\n"))
}
else if (command === "vendor-reference") process.stdout.write(REDIS_SOURCE.reference)
else if (command === "validate-inputs" || command === "image-environment") {
  const result = validateBuildImageInputs(process.cwd(), process.env, image => {
    const value = JSON.parse(runLocalDocker(["image", "inspect", image], { stdio: ["ignore", "pipe", "pipe"] })) as { Id: string; RepoDigests?: string[]; Os: string; Architecture: string }[]
    if (value.length !== 1) throw new Error("Ambiguous local build input identity.")
    return { id: value[0].Id, repoDigests: value[0].RepoDigests ?? [], os: value[0].Os, architecture: value[0].Architecture }
  })
  if (command === "image-environment") process.stdout.write(Object.entries(result.references).map(([variable, value]) => `${variable}=${value.reference}`).join("\n"))
  else process.stdout.write(JSON.stringify({ contract: result.contract, validatedInputs: Object.keys(result.references).length, productionAuthorized: false }))
}
else throw new Error("Unknown release build-plan operation.")
