import fs from "node:fs/promises"
import path from "node:path"
import { createHash } from "node:crypto"

export type BenchmarkOptions = {
  output: string; phaseJobs: number; soakSeconds: number; soakJobs: number; wallSeconds: number;
  storageMiB: number; parentMemoryMiB: number; descendantMemoryMiB: number;
}

/** These are harness safety ceilings, not production performance objectives. */
export function benchmarkOptions(args: string[]): BenchmarkOptions {
  const defaults = { "phase-jobs": 12, "soak-seconds": 30, "soak-jobs": 48, "wall-seconds": 600,
    "storage-mib": 512, "parent-memory-mib": 512, "descendant-memory-mib": 4096 }
  const maxima = { "phase-jobs": 48, "soak-seconds": 300, "soak-jobs": 240, "wall-seconds": 1200,
    "storage-mib": 1024, "parent-memory-mib": 1024, "descendant-memory-mib": 8192 }
  const seen = new Set<string>(); let output = ""
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.replace(/^--/, ""), value = args[i + 1]
    if (!args[i]?.startsWith("--") || !value || seen.has(key)) throw new Error("Expected unique --option value pairs.")
    seen.add(key)
    if (key === "output") { output = value; continue }
    if (!(key in defaults) || !/^[1-9]\d*$/.test(value)) throw new Error(`Invalid benchmark option: ${key}`)
    const name = key as keyof typeof defaults, n = Number(value)
    if (!Number.isSafeInteger(n) || n > maxima[name]) throw new Error(`Benchmark safety ceiling exceeded: ${key}`)
    defaults[name] = n
  }
  if (!output || defaults["phase-jobs"] % 6 || defaults["soak-jobs"] % 6) throw new Error("Output and complete six-family workload batches are required.")
  if (defaults["wall-seconds"] < defaults["soak-seconds"] + 60) throw new Error("Wall ceiling must allow at least60 seconds beyond the soak window.")
  return { output, phaseJobs: defaults["phase-jobs"], soakSeconds: defaults["soak-seconds"], soakJobs: defaults["soak-jobs"], wallSeconds: defaults["wall-seconds"],
    storageMiB: defaults["storage-mib"], parentMemoryMiB: defaults["parent-memory-mib"], descendantMemoryMiB: defaults["descendant-memory-mib"] }
}

/** Nearest-rank empirical quantiles; null is deliberately different from zero. */
export function distribution(values: readonly number[]) {
  if (values.some(n => !Number.isFinite(n) || n < 0)) throw new Error("Durations must be finite and nonnegative.")
  const sorted = [...values].sort((a, b) => a - b)
  const q = (p: number) => sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]! : null
  return { samples: sorted.length, p50Ms: q(.5), p95Ms: q(.95), p99Ms: q(.99), maxMs: sorted.at(-1) ?? null }
}

/** Execution success and scientific coverage are different dimensions. */
export function resultPartiality(value: unknown): "PARTIAL" | "DECLARED_COMPLETE" | "UNDECLARED" {
  if (!value || typeof value !== "object") return "UNDECLARED"
  const row = value as Record<string, unknown>
  if (typeof row.partial === "boolean") return row.partial ? "PARTIAL" : "DECLARED_COMPLETE"
  if (row.observation && typeof row.observation === "object") {
    const presence = (row.observation as Record<string, unknown>).presence
    if (presence === "partial") return "PARTIAL"
    if (presence === "complete") return "DECLARED_COMPLETE"
  }
  if (Array.isArray(row.missingSourceIds) && row.missingSourceIds.length) return "PARTIAL"
  return "UNDECLARED"
}

/** Linux RSS samples for this harness's descendants only. No argv/env is read. */
export async function descendantResources(parent: number) {
  const entries = await fs.readdir("/proc"), rows = new Map<number, { ppid: number; rssBytes: number }>()
  await Promise.all(entries.filter(name => /^\d+$/.test(name)).map(async name => {
    try {
      const stat = await fs.readFile(`/proc/${name}/stat`, "utf8"), tail = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
      rows.set(Number(name), { ppid: Number(tail[1]), rssBytes: 0 })
    } catch (error) { if (!["ENOENT", "ESRCH", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error }
  }))
  const descendants = new Set<number>(); let changed = true
  while (changed) {
    changed = false
    for (const [pid, row] of rows) if (!descendants.has(pid) && pid !== parent && (row.ppid === parent || descendants.has(row.ppid))) { descendants.add(pid); changed = true }
  }
  await Promise.all([...descendants].map(async pid => {
    try {
      const status = await fs.readFile(`/proc/${pid}/status`, "utf8")
      rows.get(pid)!.rssBytes = Number(/^VmRSS:\s+(\d+)\s+kB$/m.exec(status)?.[1] ?? 0) * 1024
    } catch (error) { if (!["ENOENT", "ESRCH", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error }
  }))
  return { count: descendants.size, rssBytes: [...descendants].reduce((sum, pid) => sum + rows.get(pid)!.rssBytes, 0) }
}

/** Same server/static scope as unified qualification, plus root runtime metadata.
 * No redirected paths; explicitly exclude mutable cache, diagnostics and build tooling. */
export async function compiledBuildArtifacts(directory: string, limits = { files: 20_000, bytes: 512 * 1024 * 1024 }) {
  const files: { path: string; bytes: number; sha256: string }[] = []; let bytes = 0
  async function walk(file: string) {
    const stat = await fs.lstat(file)
    if (stat.isSymbolicLink()) throw new Error("Build evidence must not follow redirected artifact paths.")
    if (stat.isDirectory()) { for (const name of (await fs.readdir(file)).sort()) await walk(path.join(file, name)); return }
    if (!stat.isFile()) throw new Error("Build artifacts must be regular files.")
    bytes += stat.size
    if (files.length >= limits.files || bytes > limits.bytes) throw new Error("Compiled artifact inventory safety ceiling exceeded.")
    const value = await fs.readFile(file)
    if (value.length !== stat.size) throw new Error("Compiled artifact changed during inventory.")
    files.push({ path: path.relative(directory, file), bytes: value.length, sha256: createHash("sha256").update(value).digest("hex") })
  }
  for (const name of ["server", "static"]) await walk(path.join(directory, name))
  for (const name of (await fs.readdir(directory)).sort()) {
    if (["server", "static", "cache", "trace", "types", "diagnostics", "build", "turbopack"].includes(name)) continue
    await walk(path.join(directory, name))
  }
  files.sort((a, b) => a.path.localeCompare(b.path))
  return { files, bytes, digest: createHash("sha256").update(JSON.stringify(files)).digest("hex"),
    scope: ".next/server, .next/static and runtime root files; cache, trace, types, diagnostics, build tooling and turbopack bookkeeping excluded" }
}
