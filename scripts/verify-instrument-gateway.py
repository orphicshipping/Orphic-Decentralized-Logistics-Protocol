#!/usr/bin/env python3
"""Exercise the real Nginx configuration against isolated synthetic service peers.

Checks verified-session headers, exact API/reviewer routing, read custody headers,
public identity credential isolation, normalized Compose boundaries,
CSRF/method/body limits and four same-origin
document framing exceptions. Synthetic auth is
not OIDC token verification, actual database authorization or deployment proof.
"""
import argparse
import datetime
import hashlib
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
    # This harness uses assertions as acceptance gates. Refuse optimized Python
    # before contacting Docker, creating resources, or publishing any receipt.
    if sys.flags.optimize or not __debug__:
        raise SystemExit("Gateway qualification requires assertions: run without -O, -OO or PYTHONOPTIMIZE.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", default="nginxinc/nginx-unprivileged:1.30.6-alpine-slim@sha256:5d8bb9437d74a600ec5dbf90c035451c724dc33eac8d3a71078f6f8612c345f6")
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
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, request, file, code, message, headers, new_url):
            return None

    # Observe the public identity redirect itself, without following it to login.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    credential_response_headers = ("Authorization", "Proxy-Authorization", "X-Auth-Request-Access-Token",
                                   "X-Forwarded-Access-Token", "X-Auth-Request-Authorization", "X-Forwarded-Authorization")
    compose_path = root / "platform/industrial-data-platform/deploy/pilot/compose.yml"
    fixture_path = root / "platform/industrial-data-platform/src/app/api/[...path]/route.ts"
    deployment = json.loads(run("compose", "-f", str(compose_path), "config", "--no-interpolate", "--format", "json"))
    boundary = {}
    for service, port in (("app", 4317), ("reviewer", 4318)):
        config = deployment["services"][service]
        ports = config.get("ports", [])
        assert len(ports) == 1 and ports[0]["host_ip"] == "127.0.0.1", (service, ports)
        assert ports[0]["target"] == port and ports[0]["published"] == str(port), (service, ports)
        assert config["environment"]["PILOT_DEPLOYMENT"] == "true", service
        boundary[service] = {"hostIp": "127.0.0.1", "port": port, "fixtureApisDisabled": True}
        cases.append({"case": service + " normalized Compose binds loopback with fixture fence", "result": "passed"})
    reviewer_secrets = [secret["source"] for secret in deployment["services"]["reviewer"].get("secrets", [])]
    assert reviewer_secrets == ["postgres_reviewer_url"], reviewer_secrets
    assert not any(key.startswith("PILOT_OBJECT_") for key in deployment["services"]["reviewer"]["environment"])
    boundary["reviewer"]["soleSecret"] = "postgres_reviewer_url"
    cases.append({"case": "normalized reviewer has no app or object credentials", "result": "passed"})
    digests = {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
               for path in (compose_path, fixture_path, Path(__file__).resolve())}

    with tempfile.TemporaryDirectory(prefix="orphic-instrument-gateway-") as directory:
        temporary = Path(directory)
        auth = temporary / "auth.conf"
        emitted_credentials = "\n".join('    add_header ' + header + ' "fixture-credential-value" always;'
                                         for header in credential_response_headers)
        auth.write_text('''server {
  listen 4180;
  location = /oauth2/auth {
    if ($http_cookie !~ "session=valid") { return 401; }
    add_header X-Auth-Request-Access-Token "fixture-verified-token" always;
    add_header Set-Cookie "session=refreshed; HttpOnly; SameSite=Strict" always;
    return 202;
  }
  location = /oauth2/sign_in { return 200 'fixture-sign-in'; }
  location = /oauth2/start {
    add_header Set-Cookie "csrf=fixture; HttpOnly; SameSite=Lax" always;
    return 302 /oauth2/sign_in;
  }
  location = /oauth2/sign_out {
    add_header Set-Cookie "session=; Max-Age=0; HttpOnly; SameSite=Lax" always;
    return 302 /oauth2/sign_in;
  }
  location = /oauth2/callback {
%s
    add_header Set-Cookie "session=callback; HttpOnly; SameSite=Lax" always;
    return 200 'fixture-callback';
  }
  # A hostile/surprising auth suffix deliberately emits credentials. Even when
  # the identity peer accepts an alias, its credentials must stay server-side.
  location /oauth2/ {
%s
    add_header Set-Cookie "session=alias; HttpOnly; SameSite=Lax" always;
    return 202 'fixture-identity-alias';
  }
  location = /ready { return 200; }
}''' % (emitted_credentials, emitted_credentials))

        def service_config(port, service):
            config = temporary / (service + ".conf")
            config.write_text('''server {
  listen %s;
  location / {
    default_type application/json;
    add_header Cache-Control "no-store" always;
    add_header X-Read-Purpose $http_x_read_purpose always;
    add_header X-Source-Read-Purpose "fixture-source-purpose" always;
    add_header X-Read-Receipt-Hash "%s" always;
    add_header X-Source-Read-Receipt-Hash "%s" always;
    add_header X-Result-Digest "%s" always;
    add_header X-Response-Canonical-Digest "%s" always;
    add_header Content-Disposition 'attachment; filename="orphic-inspection.json"' always;
    return 200 '{"service":"%s","authorization":"$http_authorization","cookie":"$http_cookie","tenant":"$http_x_tenant_id","purpose":"$http_x_read_purpose","path":"$uri","query":"$args","method":"$request_method","forwardedToken":"$http_x_forwarded_access_token","authRequestToken":"$http_x_auth_request_access_token","authRequestUser":"$http_x_auth_request_user","authRequestEmail":"$http_x_auth_request_email","authRequestGroups":"$http_x_auth_request_groups","authRequestPreferredUsername":"$http_x_auth_request_preferred_username","forwardedUser":"$http_x_forwarded_user","forwardedEmail":"$http_x_forwarded_email","forwardedGroups":"$http_x_forwarded_groups","forwardedPreferredUsername":"$http_x_forwarded_preferred_username","forwardedAuthorization":"$http_x_forwarded_authorization","proxyAuthorization":"$http_proxy_authorization","origin":"$http_origin"}';
  }
}''' % (port, "a" * 64, "b" * 64, "c" * 64, "d" * 64, service))
            return config

        app = service_config(4317, "app")
        reviewer = service_config(4318, "reviewer")
        gateway = temporary / "gateway.conf"
        shared = temporary / "instrument-api.inc"
        shutil.copyfile(root / "deploy/twin/nginx.conf", gateway)
        shutil.copyfile(root / "deploy/twin/instrument-api.inc", shared)
        digests.update({"deploy/twin/nginx.conf": hashlib.sha256(gateway.read_bytes()).hexdigest(),
                        "deploy/twin/instrument-api.inc": hashlib.sha256(shared.read_bytes()).hexdigest()})
        html = temporary / "html"
        html.mkdir(mode=0o755)
        html.chmod(0o755)  # The host umask may otherwise remove traversal for UID 101.
        framed_documents = ("twin.html", "scene.html", "industrial.html", "instrument-workbench.html")
        for document in ("index.html", *framed_documents):
            target = html / document
            target.write_text("<!doctype html><title>fixture</title><p>" + document + "</p>")
            target.chmod(0o644)
        for config in (auth, app, reviewer, gateway, shared):
            config.chmod(0o644)
        try:
            # This dedicated bridge contains only synthetic peers. Its sole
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

            auth_peer = start("auth", "twin-auth", auth)
            start("app", "app", app)
            start("reviewer", "reviewer", reviewer)
            proxy = start("proxy", "twin", gateway, (
                "-p", "127.0.0.1::8080", "-v", f"{shared}:/etc/nginx/instrument-api.inc:ro",
                "-v", f"{html}:/usr/share/nginx/html:ro"))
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
            # Prove the fixture really emits the sensitive headers before
            # testing their removal. Capture values privately and retain only
            # the names/passing assertion, so a broken fixture cannot go green.
            # This one request stays on the synthetic peer's own loopback;
            # BusyBox otherwise applies the inherited HTTP proxy to localhost.
            credential_probe = subprocess.run(docker + ["exec", auth_peer, "wget", "-qS", "-Y", "off", "-O", "/dev/null",
                                                          "http://127.0.0.1:4180/oauth2/callback"],
                                              env=env, text=True, capture_output=True, timeout=10)
            assert credential_probe.returncode == 0, "Synthetic callback emission probe failed"
            emitted_header_lines = [line.lstrip().lower() for line in credential_probe.stderr.splitlines()]
            for header in (*credential_response_headers, "Set-Cookie"):
                assert any(line.startswith(header.lower() + ":") for line in emitted_header_lines), header + " was not emitted by the synthetic callback peer"
            cases.append({"case": "synthetic callback independently emits all tested credential headers and session cookie", "result": "passed"})
            session = {"Cookie": "session=valid", "x-tenant-id": "tenant-fixture", "x-read-purpose": "instrumentation-catalog-inspection",
                       "Authorization": "Bearer attacker-supplied", "X-Forwarded-Access-Token": "attacker-supplied",
                       "X-Auth-Request-Access-Token": "attacker-supplied"}
            for header in ("X-Auth-Request-User", "X-Auth-Request-Email", "X-Auth-Request-Groups", "X-Auth-Request-Preferred-Username",
                           "X-Forwarded-User", "X-Forwarded-Email", "X-Forwarded-Groups", "X-Forwarded-Preferred-Username",
                           "X-Forwarded-Authorization", "Proxy-Authorization"):
                session[header] = "attacker-supplied"

            def check(label, path, expected, method="GET", headers=None, data=None):
                status, response_headers, body = request(path, method, headers, data)
                assert status == expected, (label, status, expected, body[:1000])
                cases.append({"case": label, "status": status})
                return response_headers, body

            def assert_identity(body, expected_service, purpose, path):
                observed = json.loads(body)
                assert observed["service"] == expected_service, observed
                assert observed["authorization"] == "Bearer fixture-verified-token", observed
                assert observed["cookie"] == "" and observed["tenant"] == "tenant-fixture", observed
                assert observed["purpose"] == purpose and observed["path"] == path, observed
                assert observed["forwardedToken"] == "" and observed["authRequestToken"] == "", observed
                for field in ("authRequestUser", "authRequestEmail", "authRequestGroups", "authRequestPreferredUsername",
                              "forwardedUser", "forwardedEmail", "forwardedGroups", "forwardedPreferredUsername",
                              "forwardedAuthorization", "proxyAuthorization"):
                    assert observed[field] == "", observed
                return observed

            def assert_read_headers(headers, purpose):
                assert headers["Cache-Control"] == "no-store", headers
                assert headers["X-Read-Purpose"] == purpose, headers
                assert headers["X-Source-Read-Purpose"] == "fixture-source-purpose", headers
                for header, value in (("X-Read-Receipt-Hash", "a"), ("X-Source-Read-Receipt-Hash", "b"),
                                      ("X-Result-Digest", "c"), ("X-Response-Canonical-Digest", "d")):
                    assert headers[header] == value * 64, headers
                assert headers["Content-Disposition"] == 'attachment; filename="orphic-inspection.json"', headers
                for header in ("Authorization", "X-Forwarded-Access-Token", "X-Auth-Request-Access-Token", "Proxy-Authorization"):
                    assert headers.get(header) is None, (header, "unexpected identity response header")

            def assert_no_public_credentials(headers, body):
                # Never include credential values in the retained receipt or a
                # failure diagnostic. Names and pass/fail status are sufficient.
                for header in credential_response_headers:
                    assert headers.get(header) is None, header + " unexpectedly present on public identity response"
                assert b"fixture-credential-value" not in body and b"fixture-verified-token" not in body, "Credential value in public identity response body"

            blocked_auth_aliases = ("/oauth2/auth", "/oauth2/auth?rd=%2F", "/oauth2/%61uth", "/oauth2/a%75th",
                                    "/oauth2//auth", "//oauth2/auth", "/oauth2/./auth", "/oauth2/probe/../auth",
                                    "/oauth2/auth/", "/oauth2/auth/extra", "/oauth2/auth%2Fextra", "/oauth2/auth%2f",
                                    "/oauth2/%61uth/extra", "/oauth2//auth//extra", "/_internal/oauth2/auth")
            for path in blocked_auth_aliases:
                for authenticated in (False, True):
                    headers, body = check("public session-check alias refused " + path + (" with session" if authenticated else " without session"),
                                          path, 404, headers=session if authenticated else None)
                    assert_no_public_credentials(headers, body)
            for path in ("/oauth2/auth;extra", "/oauth2/auth%3Bextra", "/oauth2/authenticate", "/oauth2/auth%252Fextra"):
                headers, body = check("upstream-accepted identity alias cannot expose credentials " + path, path, 202, headers=session)
                assert_no_public_credentials(headers, body)
                assert headers.get("Set-Cookie") == "session=alias; HttpOnly; SameSite=Lax", "Identity alias cookie was lost"
            for authenticated in (False, True):
                headers, body = check("public callback discards all credential response headers" + (" with session" if authenticated else " without session"),
                                      "/oauth2/callback", 200, headers=session if authenticated else None)
                assert_no_public_credentials(headers, body)
                assert body == b"fixture-callback" and headers.get("Set-Cookie") == "session=callback; HttpOnly; SameSite=Lax", "Callback response or session cookie was lost"
            headers, body = check("public sign-in page remains available", "/oauth2/sign_in", 200)
            assert body == b"fixture-sign-in"; assert_no_public_credentials(headers, body)
            for route in ("start", "sign_out"):
                headers, body = check("public " + route + " redirect and cookie remain available", "/oauth2/" + route, 302)
                assert headers.get("Location", "").endswith("/oauth2/sign_in") and "HttpOnly" in headers.get("Set-Cookie", ""), route + " identity redirect or cookie was lost"
                assert_no_public_credentials(headers, body)

            check("missing session is an API refusal", "/api/pilot/instruments", 401)
            headers, body = check("verified session supplies only server token", "/api/pilot/instruments", 200, headers=session)
            assert_identity(body, "app", "instrumentation-catalog-inspection", "/api/pilot/instruments")
            assert "HttpOnly" in headers["Set-Cookie"]
            for route in ("observations", "compute", "replay", "acquire", "acquisition", "workflows", "state", "packages", "review", "shadow"):
                path = "/api/pilot/" + route
                write = {**session, "Origin": endpoint, "Content-Type": "application/json"}
                _, body = check(route + " explicit same-origin JSON write", path, 200, "POST", write, b"{}")
                observed = assert_identity(body, "reviewer" if route == "review" else "app", session["x-read-purpose"], path)
                assert observed["method"] == "POST" and observed["origin"] == endpoint
                check(route + " absent origin refused", path, 403, "POST", {**session, "Content-Type": "application/json"}, b"{}")
                check(route + " cross-origin refused", path, 403, "POST", {**write, "Origin": "https://outside.invalid"}, b"{}")
                check(route + " form content refused", path, 415, "POST", {**write, "Content-Type": "text/plain"}, b"{}")
                check(route + " missing session refused", path, 401, "POST", {"Origin": endpoint, "Content-Type": "application/json"}, b"{}")
                check(route + " unsupported mutation method", path, 403, "DELETE", session)
                check(route + " bounded write body", path, 413, "POST", write, b"x" * (257 * 1024))
            read_scopes = (
                ("workflows", "planId=fixture&runId=fixture-run", "workflow-inspection"),
                ("acquisition", "planId=fixture", "acquisition-status-inspection"),
                ("observations", "observationId=fixture&observationDigest=sha256%3A" + "a" * 64, "observation-inspection"),
                ("state", "entityId=fixture&validAt=2026-10-27T00%3A00%3A00.000Z&knownAt=2026-10-27T00%3A00%3A00.000Z", "temporal-state-inspection"),
                ("packages", "mode=manifest&packageId=fixture&version=v1", "package-management"),
                ("review", "actionDigest=" + "a" * 64, "review-action-status"),
            )
            for route, query, purpose in read_scopes:
                path = "/api/pilot/" + route
                _, body = check(route + " read preserves exact scope and upstream", path + "?" + query, 200, headers={**session, "x-read-purpose": purpose})
                observed = assert_identity(body, "reviewer" if route == "review" else "app", purpose, path)
                assert observed["query"] == query and observed["method"] == "GET", observed
                check(route + " unauthenticated read refused", path + "?" + query, 401)
            observation_query = "observationId=fixture&observationDigest=sha256%3A" + "a" * 64
            observation_read = {**session, "x-read-purpose": "observation-inspection"}
            headers, body = check("observation HEAD retains read custody without a response body", "/api/pilot/observations?" + observation_query,
                                  200, "HEAD", observation_read)
            assert body == b""; assert_read_headers(headers, "observation-inspection")
            check("observation HEAD without session refused", "/api/pilot/observations?" + observation_query, 401, "HEAD")
            for method in ("PUT", "DELETE", "OPTIONS", "PATCH"):
                check("observation refuses unsupported " + method, "/api/pilot/observations", 403, method, observation_read)
            _, body = check("observation query cannot select reviewer upstream", "/api/pilot/observations?" + observation_query + "&upstream=reviewer%3A4318&service=reviewer",
                            200, headers=observation_read)
            assert_identity(body, "app", "observation-inspection", "/api/pilot/observations")
            for path in ("/api/pilot/observations/", "/api/pilot/observations/unknown"):
                check("unadmitted observation suffix stays closed " + path, path, 404, headers=observation_read)
            write = {**session, "Origin": endpoint, "Content-Type": "application/json"}
            for route in ("read", "review/read", "mcp"):
                path = "/api/pilot/" + route
                purpose = "read-surface:mcp" if route == "mcp" else "read-surface:export"
                surface = {**write, "x-read-purpose": purpose}
                headers, body = check(route + " exact governed POST preserves custody", path, 200, "POST", surface, b"{}")
                observed = assert_identity(body, "reviewer" if route == "review/read" else "app", purpose, path)
                assert observed["method"] == "POST" and observed["origin"] == endpoint
                assert_read_headers(headers, purpose)
                for method in ("GET", "HEAD", "PUT", "DELETE", "OPTIONS", "PATCH"):
                    check(route + " refuses unsupported " + method, path, 403, method, surface)
                check(route + " absent origin refused", path, 403, "POST", {**session, "Content-Type": "application/json"}, b"{}")
                check(route + " cross-origin refused", path, 403, "POST", {**surface, "Origin": "https://outside.invalid"}, b"{}")
                check(route + " form content refused", path, 415, "POST", {**surface, "Content-Type": "text/plain"}, b"{}")
                check(route + " missing session refused", path, 401, "POST", {"Origin": endpoint, "Content-Type": "application/json"}, b"{}")
                check(route + " exact body cap accepted", path, 200, "POST", surface, b"x" * (256 * 1024))
                check(route + " body cap plus one refused", path, 413, "POST", surface, b"x" * (256 * 1024 + 1))
                other_service, other_port = ("app", 4317) if route == "review/read" else ("reviewer", 4318)
                query = f"upstream={other_service}%3A{other_port}&service={other_service}&target={other_service}&destination={other_service}"
                _, body = check(route + " query cannot choose a different upstream", path + "?" + query, 200, "POST", surface, b"{}")
                assert_identity(body, "reviewer" if route == "review/read" else "app", purpose, path)
            check("catalogue is read only", "/api/pilot/instruments", 403, "POST", write, b"{}")
            check("shadow is write only", "/api/pilot/shadow", 403, headers=session)
            for path in ("/api/pilot/compute/unknown", "/api/pilot/review/unknown", "/api/pilot/state/unknown", "/api/pilot/packages/unknown", "/api/pilot/metrics"):
                check("unknown or service-only API never serves fallback " + path, path, 404, headers=session)
            for path in ("/api/pilot/read/", "/api/pilot/read/unknown", "/api/pilot/review/read/", "/api/pilot/review/read/unknown",
                         "/api/pilot/mcp/", "/api/pilot/mcp/unknown", "/api/pilot/review/health", "/api/foundation/state"):
                check("unadmitted read suffix or fixture API stays closed " + path, path, 404, "POST", write, b"{}")
            _, body = check("status query uses same protected route", "/api/pilot/compute?jobId=fixture&include=status", 200, headers=session)
            assert json.loads(body)["query"] == "jobId=fixture&include=status"
            https_origin = endpoint.replace("http://", "https://", 1)
            check("exact TLS terminator scheme accepted", "/api/pilot/state", 200, "POST", {**write, "Origin": https_origin, "X-Forwarded-Proto": "https"}, b"{}")
            check("unrecognized scheme cannot manufacture trusted origin", "/api/pilot/state", 403, "POST", {**write, "Origin": https_origin, "X-Forwarded-Proto": "https, http"}, b"{}")
            for document in framed_documents:
                headers, body = check("same-origin frame allowed only for " + document, "/" + document + "?panel=1", 200, headers=session)
                csp = headers.get_all("Content-Security-Policy") or []
                assert len(csp) == 1 and "frame-ancestors 'self';" in csp[0], csp
                assert headers.get_all("X-Frame-Options") == ["SAMEORIGIN"], headers
                assert headers["Referrer-Policy"] == "no-referrer" and headers["X-Content-Type-Options"] == "nosniff"
                assert document.encode() in body
                headers, body = check("unauthenticated document serves only sign-in page " + document, "/" + document, 200)
                assert body == b"fixture-sign-in" and headers.get_all("X-Frame-Options") == ["DENY"], "Protected frame content was served without authentication"
            for path in ("/", "/index.html", "/unknown", "/twin.html/extra", "/oauth2/sign_in"):
                headers, _ = check("root and unlisted documents stay frame denied " + path, path, 200, headers=session)
                csp = headers.get_all("Content-Security-Policy") or []
                assert len(csp) == 1 and "frame-ancestors 'none';" in csp[0], csp
                assert headers.get_all("X-Frame-Options") == ["DENY"], headers
            result = {"contract": "orphic.instrument-gateway-smoke.v3", "recordedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "image": args.image,
                      "imageId": run("inspect", proxy, "--format", "{{.Image}}"), "cases": cases,
                      "configurationDigests": digests, "deploymentBoundary": boundary,
                      "publicIdentityBoundary": {"blockedSessionCheckAliases": len(blocked_auth_aliases),
                                                 "credentialResponseHeadersSuppressed": list(credential_response_headers),
                                                 "upstreamCredentialEmissionVerified": True,
                                                 "callbackCookiePreserved": True, "interactiveSignInAndRedirectsPreserved": True},
                      "result": "passed", "scope": "actual-nginx-with-isolated-synthetic-auth-api-and-separate-reviewer",
                      "limitations": ["Synthetic session tokens; no real OIDC, database authorization, application payload validation or production deployment is qualified.", "Static fixture documents prove gateway framing headers and authentication, not application rendering.", "Normalized Compose checks qualify configuration only; reviewer fixture rejection at application runtime requires separate backend integration evidence."]}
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
