/** Explicit host-only qualification bootstrap. Production keeps its stricter
 * network/UID/image startup in run-kernel-executor.ts unchanged. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { configuredCapabilityRuntimeCatalog } from "../../platform/industrial-data-platform/src/capabilities/runtime-catalog";
import { registerTransformation, type RuntimeKind } from "../../platform/industrial-data-platform/src/scaling/contracts";
import { startKernelExecutor } from "../../platform/industrial-data-platform/src/pilot/kernel-executor";
import { processGuardianCommand } from "../../platform/industrial-data-platform/src/pilot/process-guardian";

assert.equal(process.env.ORPHIC_HOST_ACCEPTANCE, "true", "Host acceptance must be explicit.");
assert.equal(process.versions.node, "22.23.4", "Use the declared backend Node runtime.");
const [runtime, socketPath, readyPath] = process.argv.slice(2);
assert.ok(["node", "python", "rust", "julia"].includes(runtime));
assert.ok(socketPath && readyPath && path.dirname(socketPath) === path.dirname(readyPath));
const parent = fs.lstatSync(path.dirname(socketPath));
assert.ok(parent.isDirectory() && !parent.isSymbolicLink() && parent.uid === process.getuid?.() && (parent.mode & 0o077) === 0);
assert.ok(path.basename(path.dirname(socketPath)).startsWith("orphic-host-"));
assert.equal(Object.keys(process.env).filter(key => /CLOSURE_|DATABASE|OBJECT_|TOKEN|PASSWORD|SECRET|CREDENTIAL|OIDC|METRICS/.test(key)).length, 0, "Host kernel environment must contain no service credentials.");
const specs = configuredCapabilityRuntimeCatalog(process.cwd()).filter(s => s.runtime === runtime).map(registerTransformation);
processGuardianCommand();
const executor = await startKernelExecutor({ socketPath, runtime: runtime as RuntimeKind, specs });
fs.writeFileSync(readyPath, JSON.stringify({ contract: "orphic.host-kernel-ready.v1", runtime, node: process.version, pid: process.pid, specifications: specs.length,
  environmentKeys: Object.keys(process.env).sort(), serviceCredentialsPresent: false, isolation: "HOST_PROCESS_AND_GUARDIAN_NOT_NETWORK_NAMESPACE", imageIdentity: "PROTOCOL_TEST_STAND_IN" }), { flag: "wx", mode: 0o600 });
try {
  await new Promise<void>(resolve => { process.once("SIGTERM", resolve); process.once("SIGINT", resolve); });
} finally { await executor.close(); }
