"""Run the pinned pilot services on disposable loopback-only state. No Docker or production access."""
import argparse
from contextlib import ExitStack
from importlib.metadata import version
import os
from pathlib import Path
import runpy
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener

import yaml  # already installed with Synapse

HERE = Path(__file__).resolve().parent
SYNAPSE = "1.167.1"
CADDY = "v2.11.9"
PUBLIC = "http://127.0.0.1:18008"
BROKER = "http://127.0.0.1:18009"
LOCAL_HTTP = build_opener(ProxyHandler({}))


gate = runpy.run_path(str(HERE / "check-bound-gateway.py"))
http, exercise = gate["http"], gate["exercise"]


def stop(p):
    p.terminate()
    try:
        p.wait(timeout=8)
    except subprocess.TimeoutExpired:
        p.kill()
        p.wait(timeout=4)


def up(stack, cwd, command, env):
    proc = subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    stack.callback(stop, proc)
    return proc


def available(port):
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            raise SystemExit(f"Loopback port {port} is already in use; no fixture was started.") from None


def ready(proc, urlbase, path, expected, as_json=True):
    for _ in range(160):
        if proc.poll() is not None:
            raise SystemExit("A disposable service stopped during startup.")
        try:
            if as_json:
                http(urlbase, path, expected=expected)
            else:
                try:
                    with LOCAL_HTTP.open(urlbase + path, timeout=1) as response:
                        if response.status != expected:
                            raise RuntimeError
                except HTTPError as exc:
                    exc.close()
                    if exc.code != expected:
                        raise
            return
        except (URLError, OSError, RuntimeError):
            time.sleep(.25)
    raise SystemExit("A disposable service did not become ready.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--caddy", required=True, type=Path, help="Local Caddy v2.11.9 executable")
    parser.add_argument("--serve", action="store_true", help="Keep this disposable fixture alive for browser tests (at most one hour)")
    parser.add_argument("--cutover", action="store_true", help="Use permanently mapped-send-fenced gateway; API must be on loopback :3000")
    args = parser.parse_args()
    caddy = str(args.caddy.resolve())
    if version("matrix-synapse") != SYNAPSE or subprocess.check_output(
        [caddy, "version"], text=True).split()[0] != CADDY:
        raise SystemExit("Use the exact Synapse and Caddy versions pinned in compose.yaml.")
    for port in (18007, 18008, 18009):
        available(port)
    with tempfile.TemporaryDirectory(prefix="incommon-pilot-fixture-") as directory, ExitStack() as stack:
        root = Path(directory)
        env = dict(PATH=os.environ.get("PATH", ""), HOME=directory, TMPDIR=directory,
                   XDG_DATA_HOME=directory, XDG_CONFIG_HOME=directory, PILOT_UPSTREAM="127.0.0.1:18007", PILOT_CUTOVER_UPSTREAM="127.0.0.1:3000")
        runpy.run_path(str(HERE / "prepare-state.py"))["prepare"](root)
        runpy.run_path(str(HERE / "prepare-bound-state.py"))["prepare"](root)
        config = yaml.safe_load((HERE / "homeserver.yaml").read_text())
        config.update(yaml.safe_load((HERE / "bound.yaml").read_text()))
        config["log_config"] = str(HERE / "logging.yaml")
        config["app_service_config_files"] = [str(root / "bound/application-service.json")]
        config["listeners"][0].update(bind_addresses=["127.0.0.1"], port=18007)
        cfg = root / "homeserver.yaml"
        cfg.write_text(yaml.safe_dump(config))
        hs = up(stack, root, [sys.executable, "-m", "synapse.app.homeserver", "-c", str(cfg)], env)
        ready(hs, "http://127.0.0.1:18007", "/health", 200, False)
        for filename, port in (("Caddyfile", 18008), ("broker.Caddyfile", 18009)):
            # Docker normally publishes only loopback; make native listeners loopback-only too.
            conf = root / filename
            source = (HERE / ("cutover.Caddyfile" if args.cutover and filename=="Caddyfile" else filename)).read_text()
            marker = f":{port} {{"
            if source.count(marker) != 1:
                raise RuntimeError("Unknown Caddy listener; refusing to run the fixture.")
            conf.write_text(source.replace(marker, marker + "\n\tbind 127.0.0.1"))
            proc = up(stack, root, [caddy, "run", "--adapter", "caddyfile", "--config", str(conf)], env)
            if port == 18008:
                ready(proc, PUBLIC, "/_matrix/client/versions", 200)
            else:
                ready(proc, BROKER, "/", 404, False)
        runpy.run_path(str(HERE / "check-gateway.py"), run_name="__main__")
        if args.cutover:
            with LOCAL_HTTP.open(PUBLIC + "/_incommon/managed-send-gate-v1", timeout=3) as marker:
                if marker.read(65) != b"mapped-send-gate-v1":
                    raise RuntimeError("The fenced gateway readiness marker was not served.")
        exercise(root)
        print(f"PASS: Synapse {SYNAPSE} + Caddy {CADDY}: gateways, local registration, device login, whoami, revocation.", flush=True)
        if args.serve:
            print(f"Disposable fixture remains active. AS token FILE for a local API: {root / 'bound/as-token'}", flush=True)
            time.sleep(3600)


if __name__ == "__main__":
    def interrupted(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, interrupted)
    try:
        main()
    except KeyboardInterrupt:
        pass
