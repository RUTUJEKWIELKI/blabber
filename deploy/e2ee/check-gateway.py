"""Read-only acceptance checks for the loopback pilot gateway, never an arbitrary URL."""
import http.client
import json

LOCAL = "http://localhost:3001"


def check(path, expected, *, method="GET", origin=None, preflight=False):
    conn = http.client.HTTPConnection("127.0.0.1", 18008, timeout=5)
    headers = {"Origin": origin} if origin else {}
    if preflight:
        headers.update({"Access-Control-Request-Method": "POST",
                        "Access-Control-Request-Headers": "authorization,content-type"})
    try:
        conn.request(method, path, headers=headers)
        response = conn.getresponse()
        if response.status != expected:
            raise SystemExit(f"{method} {path}: expected {expected}, got {response.status}")
        allow = response.headers.get_all("Access-Control-Allow-Origin") or []
        if expected in (200, 204):
            if allow != [LOCAL] or "no-store" not in response.headers.get("Cache-Control", ""):
                raise SystemExit("Gateway must return one exact allowed origin and no-store.")
        elif allow:
            raise SystemExit(f"{method} {path}: gateway returned CORS headers on a denied path or origin.")
        if preflight:
            methods = response.headers.get("Access-Control-Allow-Methods", "").upper()
            fields = response.headers.get("Access-Control-Allow-Headers", "").lower()
            if "POST" not in methods or "authorization" not in fields or "content-type" not in fields:
                raise SystemExit("Expected methods and bearer headers missing on preflight.")
        if expected == 200 and not json.loads(response.read(65536)).get("versions"):
            raise SystemExit("Homeserver version response missing.")
    finally:
        conn.close()


if __name__ == "__main__":
    check("/_matrix/client/versions", 200, origin=LOCAL)
    check("/_matrix/client/v3/login", 204, method="OPTIONS", origin=LOCAL, preflight=True)
    check("/_matrix/client/versions", 403, origin="https://another-app.invalid")
    for route in ("/_matrix/federation/v1/version", "/_matrix/key/v2/server",
                  "/_synapse/admin/v1/register", "/_matrix/client/v3/register"):
        check(route, 404)
    upload = "/_matrix/media/v3/upload"
    check(upload, 204, method="OPTIONS", origin=LOCAL, preflight=True)
    check(upload, 405)
    check(upload, 401, method="POST")
    check(upload + "?filename=private.jpg", 400, method="POST")
    check("/_matrix/client/v1/media/download/pilot.invalid/testMedia", 401)
    check("/_matrix/client/v1/media/download/pilot.invalid/testMedia", 405, method="POST")
    for route in ("/_matrix/client/v1/media/download/remote.invalid/testMedia",
                  "/_matrix/client/v1/media/thumbnail/pilot.invalid/testMedia",
                  "/_matrix/client/unstable/org.matrix.msc3916/media/download/remote.invalid/testMedia",
                  "/_matrix/media/v3/download/pilot.invalid/testMedia",
                  "/_matrix/media/v3/preview_url"):
        check(route, 404)
    print("Pilot gateway: versions, origin/preflight, registration, admin, federation and media checks passed.")
