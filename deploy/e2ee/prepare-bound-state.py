"""Atomically install the local, passwordless AS registration. Never print tokens."""
import json
import argparse
import os
import re
from pathlib import Path
import secrets
import stat
import tempfile


def registration(token: str, hs_token: str) -> dict:
    return {
        "id": "incommon-secure-inbox", "url": None, "sender_localpart": "incommon_secure_service",
        "as_token": token, "hs_token": hs_token, "rate_limited": True,
        "namespaces": {"users": [{"exclusive": True, "regex": r"^@ic_[0-9a-f]{32}:pilot\.invalid$"}],
                       "aliases": [], "rooms": []},
    }


def check_registration(dest: Path) -> None:
    # Validate the exact private, local registration created by this recipe. A partial
    # restore is not a reason to mint a replacement token or register a new namespace.
    problem = "Pilot registration is inconsistent. Restore both private files from the same backup."
    try:
        if ((dest / "as-token").stat().st_size > 256 or
                (dest / "application-service.json").stat().st_size > 8192):
            raise ValueError
        token = (dest / "as-token").read_text(encoding="ascii").strip()
        record = json.loads((dest / "application-service.json").read_text(encoding="ascii"))
        if not isinstance(record, dict):
            raise ValueError
        def valid_token(value):
            return isinstance(value, str) and re.fullmatch(r"[a-zA-Z0-9_-]{64}", value)
        as_token, hs_token = record.get("as_token"), record.get("hs_token")
        if (not all(valid_token(value) for value in (token, as_token, hs_token))
                or not secrets.compare_digest(as_token, token) or secrets.compare_digest(token, hs_token)
                or record.get("rate_limited") is not True or record != registration(token, hs_token)):
            raise ValueError
    except (ValueError, RecursionError, OSError):
        raise SystemExit(problem) from None


def prepare(root: Path):
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise SystemExit("The pilot state directory must be private.")
    dest = root / "bound"
    if dest.exists() or dest.is_symlink():
        for path in (dest, dest / "as-token", dest / "application-service.json"):
            try:
                info = path.lstat()
            except OSError:
                raise SystemExit("Incomplete pilot registration. Restore both private files from the same backup.") from None
            proper_type = stat.S_ISDIR(info.st_mode) if path == dest else stat.S_ISREG(info.st_mode)
            if not proper_type or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise SystemExit("Invalid existing pilot registration permissions; do not rotate secrets implicitly.")
        check_registration(dest)
        return
    temp = Path(tempfile.mkdtemp(dir=root, prefix=".bound-"))
    token = secrets.token_urlsafe(48)
    record = registration(token, secrets.token_urlsafe(48))
    try:
        for name, value in (("as-token", token), ("application-service.json", json.dumps(record))):
            with os.fdopen(os.open(temp / name, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as f:
                f.write(value + "\n")
        temp.rename(dest)
    finally:
        if temp.exists():
            for child in temp.iterdir():
                child.unlink()
            temp.rmdir()


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cutover", action="store_true", help="Use the dedicated experimental mapped-conversation state")
    args=parser.parse_args()
    prepare(Path(__file__).resolve().parent / (".state-cutover" if args.cutover else ".state"))
