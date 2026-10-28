import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { localDockerEnvironment, runLocalDocker } from "../src/pilot/local-docker"

test("local daemon selection discards remote context and TLS selectors while preserving managed configuration", () => {
  const env = localDockerEnvironment({ DOCKER_HOST: "tcp://foreign.invalid:2376", DOCKER_CONTEXT: "foreign", DOCKER_TLS: "1", DOCKER_TLS_VERIFY: "1", DOCKER_CERT_PATH: "/synthetic/client", DOCKER_CONFIG: "/synthetic/config", HTTP_PROXY: "http://proxy.invalid:3128", NODE_EXTRA_CA_CERTS: "/synthetic/ca.pem", COMPOSE_PROFILES: "setup,recovery", COMPOSE_FILE: "/foreign/compose.yml" })
  for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) assert.equal(env[key], undefined)
  assert.equal(env.COMPOSE_PROFILES, ""); assert.equal(env.COMPOSE_FILE, undefined)
  assert.equal(env.DOCKER_CONFIG, "/synthetic/config"); assert.equal(env.HTTP_PROXY, "http://proxy.invalid:3128"); assert.equal(env.NODE_EXTRA_CA_CERTS, "/synthetic/ca.pem")
})

test("the actual CLI boundary selects the local socket and propagates client failures without invoking Docker", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "local-docker-boundary-"))
  try {
    fs.writeFileSync(path.join(directory, "docker"), '#!/usr/bin/env python3\nimport json,os,sys\nif sys.argv[-1] == "fail": sys.exit(37)\nprint(json.dumps({"args":sys.argv[1:],"host":os.getenv("DOCKER_HOST"),"context":os.getenv("DOCKER_CONTEXT"),"config":os.getenv("DOCKER_CONFIG"),"profiles":os.getenv("COMPOSE_PROFILES"),"composeFile":os.getenv("COMPOSE_FILE")}))\n', { mode: 0o700 })
    const env = { ...process.env, PATH: `${directory}:${process.env.PATH}`, DOCKER_HOST: "tcp://foreign.invalid:2376", DOCKER_CONTEXT: "foreign", DOCKER_CONFIG: "/synthetic/config", COMPOSE_PROFILES: "setup,recovery", COMPOSE_FILE: "/foreign/compose.yml" }
    assert.deepEqual(JSON.parse(runLocalDocker(["image", "inspect", "synthetic-image"], { env })), { args: ["--host=unix:///var/run/docker.sock", "image", "inspect", "synthetic-image"], host: null, context: null, config: "/synthetic/config", profiles: "", composeFile: null })
    assert.throws(() => runLocalDocker(["fail"], { env, stdio: "pipe" }), (error: unknown) => (error as { status: number }).status === 37)
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
})
