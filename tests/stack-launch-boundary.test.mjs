import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const backend = path.join(root, "platform/industrial-data-platform");
const script = path.join(root, "scripts/pilot-stack.mjs");
const actions = {
  config: ["config"],
  postgres: ["up", "-d", "postgres"],
  install: ["--profile", "setup", "--", "run", "--rm", "install"],
  up: ["up", "-d"],
  status: ["ps"],
  logs: ["logs", "--tail=200"],
  down: ["down"],
};

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-stack-wrapper-"));
  const marker = path.join(directory, "calls.jsonl");
  // This executable only records delegation. It never runs npm, Docker, a
  // shell, a network request or a service. Canonical Docker preflight has its
  // own inert-Docker regressions in the backend release-launch suite.
  fs.writeFileSync(path.join(directory, "npm"), `#!${process.execPath}\nconst fs=require('node:fs');fs.appendFileSync(process.env.STACK_TEST_MARKER,JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),project:process.env.PILOT_COMPOSE_PROJECT??null})+'\\n');process.exit(Number(process.env.STACK_TEST_EXIT??0));\n`, { mode: 0o700 });
  const environment = { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH ?? ""}`, STACK_TEST_MARKER: marker };
  delete environment.PILOT_COMPOSE_PROJECT;
  const invoke = (args, overrides = {}) => spawnSync(process.execPath, [script, ...args], { cwd: directory, env: { ...environment, ...overrides }, encoding: "utf8", timeout: 15_000 });
  const calls = () => fs.existsSync(marker) ? fs.readFileSync(marker, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  return { directory, invoke, calls, close: () => fs.rmSync(directory, { recursive: true, force: true }) };
}

test("every root stack action delegates to the sealed compose owner with one exact project", () => {
  const scripts = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts;
  const f = fixture();
  try {
    for (const [action, command] of Object.entries(actions)) {
      assert.equal(scripts[`stack:${action}`], `node scripts/pilot-stack.mjs ${action}`);
      const run = f.invoke([action], { PILOT_COMPOSE_PROJECT: "orphic-local-check" });
      assert.equal(run.status, 0, run.stderr);
      const call = f.calls().at(-1);
      const tail = action === "install" ? command : ["--", ...command];
      assert.deepEqual(call.args, ["run", "pilot:compose", "--", "--project", "orphic-local-check", ...tail]);
      assert.equal(call.cwd, backend);
      assert.equal(call.project, "orphic-local-check");
    }
  } finally { f.close(); }
});

test("explicit project selection is literal, and ambiguous or unsupported selectors fail before delegation", () => {
  const f = fixture();
  try {
    assert.equal(f.invoke(["status", "--project", "orphic-explicit"]).status, 0);
    assert.equal(f.calls().at(-1).args[4], "orphic-explicit");
    assert.equal(f.invoke(["status", "--project", "orphic-explicit"], { PILOT_COMPOSE_PROJECT: "orphic-explicit" }).status, 0);
    const accepted = f.calls().length;
    for (const [args, environment] of [
      [["up"], {}],
      [["up", "--project", ""], {}],
      [["up", "--project", "industrial-data-platform-pilot"], {}],
      [["up", "--project", "../foreign"], {}],
      [["up", "--project", "$(touch marker)"], {}],
      [["up", "--project", "orphic-explicit"], { PILOT_COMPOSE_PROJECT: "different-project" }],
      [["up", "--project", "orphic-local", "--build"], {}],
      [["up", "--profile", "recovery"], { PILOT_COMPOSE_PROJECT: "orphic-local" }],
      [["down", "--volumes"], { PILOT_COMPOSE_PROJECT: "orphic-local" }],
      [["unknown"], { PILOT_COMPOSE_PROJECT: "orphic-local" }],
    ]) {
      const run = f.invoke(args, environment);
      assert.equal(run.status, 1, JSON.stringify(args));
      assert.match(run.stderr, /explicit local project|Usage:|Conflicting project/);
      assert.equal(f.calls().length, accepted, "Rejected input must not reach the canonical command.");
    }
  } finally { f.close(); }
});

test("a refused canonical preflight is returned as failure without retrying or raw Docker fallback", () => {
  const f = fixture();
  try {
    const run = f.invoke(["up"], { PILOT_COMPOSE_PROJECT: "orphic-local", STACK_TEST_EXIT: "23" });
    assert.equal(run.status, 23, run.stderr);
    assert.equal(f.calls().length, 1);
  } finally { f.close(); }
});
