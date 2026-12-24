"""Positive register/login/logout test for disposable local Matrix state. Not a production check."""
import argparse
import json
from pathlib import Path
import secrets
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

PUBLIC = "http://127.0.0.1:18008"
BROKER = "http://127.0.0.1:18009"
LOCAL_HTTP = build_opener(ProxyHandler({}))


def http(origin, path, *, json_body=None, token=None, expected=200):
    headers = {"Content-Type": "application/json"} if json_body is not None else {}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = Request(origin + path, headers=headers,
                  data=json.dumps(json_body).encode() if json_body is not None else None)
    try:
        response = LOCAL_HTTP.open(req, timeout=4)
    except HTTPError as err:
        response = err
    with response:
        if response.status != expected:
            raise RuntimeError(f"Fixture {path} returned {response.status}; expected {expected}")
        return json.load(response)


def exercise(root):
    # Make a fresh reserved local account on this fixture only. Never log credentials.
    as_token = (root / "bound/as-token").read_text().strip()
    username = "ic_" + secrets.token_hex(16)
    mxid = f"@{username}:pilot.invalid"
    base = "/_matrix/client/v3/"
    reg = http(BROKER, base + "register", token=as_token,
               json_body={"type": "m.login.application_service", "username": username, "inhibit_login": True})
    if reg.get("user_id") != mxid or "access_token" in reg:
        raise RuntimeError("Unexpected local registration contract")
    login = http(BROKER, base + "login", token=as_token, json_body={
        "type": "m.login.application_service", "identifier": {"type": "m.id.user", "user": mxid},
        "device_id": "RELEASECHECK", "refresh_token": False})
    if (login.get("user_id") != mxid or login.get("device_id") != "RELEASECHECK"
            or not login.get("access_token") or "refresh_token" in login):
        raise RuntimeError("Unexpected local device-session contract")
    token = login["access_token"]
    who = http(PUBLIC, base + "account/whoami", token=token)
    if who.get("user_id") != mxid or who.get("device_id") != "RELEASECHECK":
        raise RuntimeError("The public relay did not return this fixture device")
    http(BROKER, base + "logout/all", token=token, json_body={})
    if http(PUBLIC, base + "account/whoami", token=token, expected=401).get("errcode") != "M_UNKNOWN_TOKEN":
        raise RuntimeError("Logged-out fixture session did not report revocation")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--disposable-fixture", required=True, action="store_true",
                        help="Confirms this is disposable: creates then signs out a synthetic local account")
    parser.parse_args()
    exercise(Path(__file__).resolve().parent / ".state")
    print("Disposable broker: registration, device login, whoami and revocation passed.")
