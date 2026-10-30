/** Root convenience commands share the backend's sealed release authority. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const commands = {
  config: ["--", "config"],
  postgres: ["--", "up", "-d", "postgres"],
  install: ["--profile", "setup", "--", "run", "--rm", "install"],
  up: ["--", "up", "-d"],
  status: ["--", "ps"],
  logs: ["--", "logs", "--tail=200"],
  down: ["--", "down"],
};

function main() {
  const [action, ...options] = process.argv.slice(2);
  if (!Object.hasOwn(commands, action) || (options.length !== 0 && (options.length !== 2 || options[0] !== "--project"))) {
    throw new Error("Usage: pilot-stack.mjs config|postgres|install|up|status|logs|down [--project LOCAL_NAME]");
  }
  const configured = process.env.PILOT_COMPOSE_PROJECT;
  const explicit = options.length ? options[1] : undefined;
  if (configured !== undefined && explicit !== undefined && configured !== explicit) throw new Error("Conflicting project selections; use one explicit local project.");
  const project = explicit ?? configured;
  if (!project || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(project) || project === "industrial-data-platform-pilot") {
    throw new Error("Set PILOT_COMPOSE_PROJECT or --project to an explicit local project; the historical default is protected.");
  }
  const root = fileURLToPath(new URL("../", import.meta.url));
  // No shell expansion or direct Docker fallback. The canonical command binds
  // the local daemon, clean source, exact images, effective configuration and
  // existing project's identities at the same invocation that performs work.
  const result = spawnSync("npm", ["run", "pilot:compose", "--", "--project", project, ...commands[action]], {
    cwd: path.join(root, "platform/industrial-data-platform"),
    env: process.env,
    stdio: "inherit",
    shell: false,
  });
  if (result.error) throw new Error("The sealed backend command could not start. Install the backend dependencies and select its supported Node runtime.");
  process.exitCode = result.status ?? 1;
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
