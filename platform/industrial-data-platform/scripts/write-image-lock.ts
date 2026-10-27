import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"

const [release, app, node, python, rust, julia, twin] = process.argv.slice(2)
if (![app, node, python, rust, julia, twin].every((value) => /^sha256:[a-f0-9]{64}$/i.test(value ?? ""))) throw new Error("Every image lock entry must be a sha256 image ID.")
const value = {
  contract: "pilot.image-lock.v1",
  release,
  generatedAt: new Date().toISOString(),
  source: {
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    dirty: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim().length > 0,
  },
  images: { app, node, python, rust, julia, twin },
}
fs.writeFileSync(path.join(process.cwd(), "deploy/pilot/image-lock.json"), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
