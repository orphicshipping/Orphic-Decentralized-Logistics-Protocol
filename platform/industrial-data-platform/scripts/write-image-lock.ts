import fs from "node:fs"
import path from "node:path"
import { captureCleanReleaseSource } from "../src/pilot/release-source"
import { immutableReleaseImageIds } from "../src/pilot/release-readiness"

const [release, app, node, python, rust, julia, twin, gateway] = process.argv.slice(2)
if (!release || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(release) || release.includes("..")) throw new Error("Invalid bounded release name.")
immutableReleaseImageIds({ app, node, python, rust, julia, twin, gateway })
const source = captureCleanReleaseSource(process.cwd())
if (process.env.PILOT_BUILD_SOURCE_COMMIT && process.env.PILOT_BUILD_SOURCE_COMMIT !== source.commit) throw new Error("Source commit changed during image construction.")
const value = {
  contract: "pilot.image-lock.v2",
  release,
  generatedAt: new Date().toISOString(),
  source: {
    commit: source.commit,
    dirty: false,
  },
  images: { app, node, python, rust, julia, twin, gateway },
}
fs.writeFileSync(path.join(process.cwd(), "deploy/pilot/image-lock.json"), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
