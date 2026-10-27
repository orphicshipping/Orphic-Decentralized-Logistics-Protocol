import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"

const kind = process.argv[2]
if (kind !== "rust") throw new Error("Supported local qualification runtime: rust.")
const version = "1.99.1"
const local = path.resolve(process.cwd(), `../../.tools/rust-${version}/bin`)
const env = { ...process.env }
// Debug symbols and incremental caches are unnecessary for the native kernel's
// numerical assertions and can exceed bounded cloud workspace storage.
env.CARGO_PROFILE_DEV_DEBUG ??= "0"
env.CARGO_PROFILE_TEST_DEBUG ??= "0"
env.CARGO_INCREMENTAL ??= "0"
if (fs.existsSync(path.join(local, "cargo"))) {
  env.PATH = `${local}${path.delimiter}${env.PATH ?? ""}`
  env.CARGO_HOME ??= path.resolve(process.cwd(), "../../.tools/cargo-cache")
}
const compiler = execFileSync("rustc", ["--version"], { env, encoding: "utf8" }).trim()
if (!compiler.startsWith(`rustc ${version} `)) throw new Error(`This qualification requires Rust ${version}.`)
console.log(JSON.stringify({ contract: "pilot.native-runtime-check.v1", runtime: kind, compiler }))
for (const operation of ["test", "build"]) execFileSync("cargo", [operation, "--locked", "--manifest-path", "rust/spatial-index/Cargo.toml"], { env, stdio: "inherit" })
