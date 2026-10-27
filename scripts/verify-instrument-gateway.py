#!/usr/bin/env python3
"""Exercise the real Nginx configuration against isolated synthetic auth/API peers.

This checks session/header/CSRF routing, not OIDC token verification or production
deployment. Docker's local managed socket and an immutable Nginx image are used.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", default="nginxinc/nginx-unprivileged:1.29-alpine@sha256:0c79d56aee561a1d81c63f00eee5fb5fe29279560cdc55e91425133104c7fbe6")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    env = dict(os.environ)
    for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"):
        env.pop(key, None)
    docker = ["docker", "--host=unix:///var/run/docker.sock"]

    def run(*parts, check=True):
        return subprocess.run(docker + list(parts), env=env, text=True, capture_output=True, check=check).stdout.strip()

    run("info", "--format", "{{.ServerVersion}}")
    nonce = uuid.uuid4().hex[:10]
    network = "orphic-gateway-" + nonce
    names = []
    cases = []
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    with tempfile.TemporaryDirectory(prefix="orphic-instrument-gateway-") as directory:
        temporary = Path(directory)
        auth = temporary / "auth.conf"
        auth.write_text('''server {
  listen 4180;
  location = /oauth2/auth {
    if ($http_cookie !~ "session=valid") { return 401; }
    add_header X-Auth-Request-Access-Token "fixture-verified-token" always;
    add_header Set-Cookie "session=refreshed; HttpOnly; SameSite=Strict" always;
    return 202;
  }
  location = /ready { return 200; }
}''')
        app = temporary / "app.conf"
        app.write_text('''server {
  listen 4317;
  location / {
    default_type application/json;
    return 200 '{"authorization":"$http_authorization","cookie":"$http_cookie","tenant":"$http_x_tenant_id","purpose":"$http_x_read_purpose","path":"$uri","method":"$request_method"}';
  }
}''')
        gateway = temporary / "gateway.conf"
        shared = temporary / "instrument-api.inc"
        shutil.copyfile(root / "deploy/twin/nginx.conf", gateway)
        shutil.copyfile(root / "deploy/twin/instrument-api.inc", shared)
        for config in (auth, app, gateway, shared):
            config.chmod(0o644)
        try:
            # Docker suppresses published ports on --internal-only networks.
            # This dedicated bridge has only our synthetic peers; its sole
            # published listener is explicitly restricted to host loopback.
            run("network", "create", network)

            def start(suffix, alias, config, extra=()):
                name = network + "-" + suffix
                names.append(name)
                run("run", "-d", "--name", name, "--network", network, "--network-alias", alias,
                    "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges:true",
                    "--memory=64m", "--pids-limit=64", "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m",
                    "--tmpfs", "/var/cache/nginx:rw,noexec,nosuid,size=16m",
                    "-v", f"{config}:/etc/nginx/conf.d/default.conf:ro", *extra, args.image)
                return name

            start("auth", "twin-auth", auth)
            start("app", "app", app)
            proxy = start("proxy", "twin", gateway, (
                "-p", "127.0.0.1::8080", "-v", f"{shared}:/etc/nginx/instrument-api.inc:ro"))
            endpoint = "http://" + run("port", proxy, "8080/tcp").splitlines()[0]

            def request(path, method="GET", headers=None, data=None):
                wire = urllib.request.Request(endpoint + path, data=data, method=method, headers=headers or {})
                try:
                    with opener.open(wire, timeout=4) as response:
                        return response.status, response.headers, response.read(300_000)
                except urllib.error.HTTPError as error:
                    return error.code, error.headers, error.read(300_000)

            for _ in range(50):
                try:
                    if request("/live")[0] == 200:
                        break
                except (urllib.error.URLError, TimeoutError, ConnectionError):
                    pass
                time.sleep(0.1)
            else:
                raise RuntimeError("Gateway did not become live: " + run("logs", proxy, check=False)[-2000:])
            run("exec", proxy, "nginx", "-t")
            session = {"Cookie": "session=valid", "x-tenant-id": "tenant-fixture", "x-read-purpose": "instrumentation-catalog-inspection",
                       "Authorization": "Bearer attacker-supplied", "X-Forwarded-Access-Token": "attacker-supplied"}

            def check(label, path, expected, method="GET", headers=None, data=None):
                status, response_headers, body = request(path, method, headers, data)
                assert status == expected, (label, status, expected, body[:1000])
                cases.append({"case": label, "status": status})
                return response_headers, body

            check("missing session is an API refusal", "/api/pilot/instruments", 401)
            headers, body = check("verified session supplies only server token", "/api/pilot/instruments", 200, headers=session)
            observed = json.loads(body)
            assert observed["authorization"] == "Bearer fixture-verified-token"
            assert observed["cookie"] == "" and observed["tenant"] == "tenant-fixture"
            assert observed["purpose"] == "instrumentation-catalog-inspection"
            assert "HttpOnly" in headers["Set-Cookie"]
            for route in ("observations", "compute", "replay", "acquire"):
                path = "/api/pilot/" + route
                write = {**session, "Origin": endpoint, "Content-Type": "application/json"}
                _, body = check(route + " explicit same-origin JSON write", path, 200, "POST", write, b"{}")
                assert json.loads(body)["method"] == "POST"
                check(route + " absent origin refused", path, 403, "POST", {**session, "Content-Type": "application/json"}, b"{}")
                check(route + " cross-origin refused", path, 403, "POST", {**write, "Origin": "https://outside.invalid"}, b"{}")
                check(route + " form content refused", path, 415, "POST", {**write, "Content-Type": "text/plain"}, b"{}")
            write = {**session, "Origin": endpoint, "Content-Type": "application/json"}
            check("bounded write body", "/api/pilot/compute", 413, "POST", write, b"x" * (257 * 1024))
            check("unsupported mutation method", "/api/pilot/compute", 403, "PUT", session, b"{}")
            check("catalogue is read only", "/api/pilot/instruments", 403, "POST", write, b"{}")
            check("unknown API never serves HTML fallback", "/api/pilot/compute/unknown", 404, headers=session)
            check("status query uses same protected route", "/api/pilot/compute?jobId=fixture&include=status", 200, headers=session)
            result = {"contract": "orphic.instrument-gateway-smoke.v1", "image": args.image,
                      "imageId": run("inspect", proxy, "--format", "{{.Image}}"), "cases": cases,
                      "result": "passed", "scope": "actual-nginx-with-isolated-synthetic-auth-and-api"}
            if args.output:
                args.output.write_text(json.dumps(result, indent=2) + "\n")
            print(json.dumps({"result": "passed", "cases": len(cases), "imageId": result["imageId"]}))
        except Exception:
            for name in names:
                diagnostic = subprocess.run(docker + ["logs", "--tail", "15", name], env=env, text=True, capture_output=True)
                print(name + ":\n" + (diagnostic.stdout + diagnostic.stderr)[-3000:], file=sys.stderr)
            raise
        finally:
            for name in reversed(names):
                run("rm", "-fv", name, check=False)
            run("network", "rm", network, check=False)


if __name__ == "__main__":
    main()
