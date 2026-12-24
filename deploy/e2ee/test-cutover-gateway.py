"""Contract smoke for the real Caddy binary with disposable loopback upstreams.
This checks routing, not Matrix authorization or cryptographic behavior.
"""
import argparse
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import http.client
from pathlib import Path
import socket
import subprocess
import tempfile
from threading import Thread
import time

CADDYFILE = Path(__file__).with_name("cutover.Caddyfile")
ORIGIN = "http://localhost:3001"


class Fixture(BaseHTTPRequestHandler):
    def handle_fixture(self):
        # No request or header logging. Only a fixed response identifying
        # which upstream received the synthetic fixture.
        content = self.server.role.encode("ascii")
        self.send_response(200)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    do_GET = do_POST = do_PUT = do_DELETE = do_OPTIONS = handle_fixture
    log_message = lambda *args: None


def service(stack, role):
    server = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
    server.role = role
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    stack.callback(server.server_close)
    stack.callback(server.shutdown)
    return server.server_port


def check(port, method, path, status, expected=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
    try:
        connection.request(method, path, headers={"Origin": ORIGIN})
        with connection.getresponse() as result:
            content = result.read()
            if result.status != status or (expected is not None and content != expected):
                raise AssertionError(f"Incorrect route target/status for {method} {path}: {result.status}")
    finally:
        connection.close()


def smoke(caddy):
    if subprocess.check_output([caddy, "version"], text=True).split()[0] != "v2.11.9":
        raise RuntimeError("Use the pinned Caddy v2.11.9")
    with ExitStack() as stack:
        root = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="incommon-gateway-routing-")))
        # Ephemeral local ports are chosen by the OS.
        relay = service(stack, "relay")
        bridge = service(stack, "bridge")
        # A listener slot held only for port selection.
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            gateway = sock.getsockname()[1]
        source = CADDYFILE.read_text()
        source = source.replace(":18008 {", f":{gateway} {{\n\tbind 127.0.0.1")
        source = source.replace("{$PILOT_UPSTREAM:synapse:8008}", f"127.0.0.1:{relay}")
        source = source.replace("{$PILOT_CUTOVER_UPSTREAM}", f"127.0.0.1:{bridge}")
        config = root / "Caddyfile"
        config.write_text(source)
        process = subprocess.Popen([caddy, "run", "--adapter", "caddyfile", "--config", str(config)],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        def stop():
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
        stack.callback(stop)
        for _ in range(60):
            try:
                check(gateway, "GET", "/_incommon/managed-send-gate-v1", 200, b"mapped-send-gate-v1")
                break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("Disposable gateway did not become ready")
        # Ordinary Matrix synchronization/verification and the two normal
        # encrypted-send protocol versions have different upstreams.
        check(gateway, "GET", "/_matrix/client/v3/account/whoami", 200, b"relay")
        check(gateway, "POST", "/_matrix/client/v3/keys/query", 200, b"relay")
        for endpoint in ("keys/upload", "keys/device_signing/upload", "keys/signatures/upload", "keys/claim", "room_keys/version"):
            check(gateway, "POST", "/_matrix/client/v3/" + endpoint, 200, b"relay")
        check(gateway, "PUT", "/_matrix/client/v3/room_keys/keys?version=1", 200, b"relay")
        check(gateway, "PUT", "/_matrix/client/v3/user/%40ic_fixture%3Apilot.invalid/account_data/m.secret_storage.default_key", 200, b"relay")
        check(gateway, "POST", "/_matrix/client/v3/user/%40ic_fixture%3Apilot.invalid/filter", 200, b"relay")
        check(gateway, "PUT", "/_matrix/client/v3/sendToDevice/m.room.encrypted/m123.0", 200, b"relay")
        check(gateway, "PUT", "/_matrix/client/v3/sendToDevice/m.key.verification.ready/m123.0", 200, b"relay")
        check(gateway, "PUT", "/_matrix/client/v3/sendToDevice/m.room_key.withheld/m123.0", 200, b"relay")
        for clear_control in ("m.room_key", "m.forwarded_room_key", "m.secret.send"):
            check(gateway, "PUT", "/_matrix/client/v3/sendToDevice/" + clear_control + "/m123.0", 404)
        room = "!fixture123:pilot.invalid"
        for version in ("v3", "r0"):
            prefix = f"/_matrix/client/{version}/rooms/{room}/send/"
            check(gateway, "PUT", prefix + "m.room.encrypted/m123.0", 200, b"bridge")
            check(gateway, "OPTIONS", prefix + "m.room.encrypted/m123.0", 204)
            check(gateway, "PUT", prefix + "m.room.message/m123.0", 404)
        check(gateway, "POST", "/_matrix/client/v3/createRoom", 404)
        check(gateway, "PUT", f"/_matrix/client/v3/rooms/{room}/state/m.room.power_levels", 404)
        print("PASS: real Caddy dedicated mapped-send routing, preflight, and legacy write exclusions.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--caddy", required=True, type=Path)
    args = parser.parse_args()
    smoke(str(args.caddy.resolve()))
