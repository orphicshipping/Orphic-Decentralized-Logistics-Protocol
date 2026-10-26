import fs from "node:fs"
import path from "node:path"

const [release, app, node, python, rust, julia] = process.argv.slice(2)
if (![app, node, python, rust, julia].every((value) => /^sha256:[a-f0-9]{64}$/i.test(value ?? ""))) throw new Error("Every image lock entry must be a sha256 image ID.")
const value = {
  contract: "pilot.image-lock.v1",
  release,
  generatedAt: new Date().toISOString(),
  images: { app, node, python, rust, julia },
}
fs.writeFileSync(path.join(process.cwd(), "deploy/pilot/image-lock.json"), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
