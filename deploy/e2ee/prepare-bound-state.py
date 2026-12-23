"""Atomically install the local, passwordless AS registration. Never print tokens."""
import json
import os
from pathlib import Path
import secrets
import stat
import tempfile


def prepare(root: Path):
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise SystemExit("The pilot state directory must be private.")
    dest = root / "bound"
    if dest.exists() or dest.is_symlink():
        for path in (dest, dest / "as-token", dest / "application-service.json"):
            info = path.lstat()
            proper_type = stat.S_ISDIR(info.st_mode) if path == dest else stat.S_ISREG(info.st_mode)
            if not proper_type or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise SystemExit("Invalid existing pilot registration permissions; do not rotate secrets implicitly.")
        return
    temp = Path(tempfile.mkdtemp(dir=root, prefix=".bound-"))
    token = secrets.token_urlsafe(48)
    record = {
        "id": "incommon-secure-inbox", "url": None, "sender_localpart": "incommon_secure_service",
        "as_token": token, "hs_token": secrets.token_urlsafe(48), "rate_limited": True,
        "namespaces": {"users": [{"exclusive": True, "regex": r"^@ic_[0-9a-f]{32}:pilot\.invalid$"}],
                       "aliases": [], "rooms": []},
    }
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
    prepare(Path(__file__).resolve().parent / ".state")
