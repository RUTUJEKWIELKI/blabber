"""Prepare private Synapse state. Generate secrets once, never print or rotate them."""
import argparse
import os
import secrets
import stat
from pathlib import Path


def prepare(root: Path) -> None:
    root.mkdir(mode=0o700, exist_ok=True)
    metadata = root.lstat()
    if (not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.getuid()
            or metadata.st_mode & 0o077):
        raise SystemExit("State must be an owner-only directory owned by this user.")
    for name in ("form.key", "macaroon.key"):
        path = root / name
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            info = path.lstat()
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or info.st_mode & 0o077 or info.st_size < 32):
                raise SystemExit(f"Invalid state file: {name}. Restore from a known backup.")
            continue
        with os.fdopen(fd, "w", encoding="ascii") as output:
            output.write(secrets.token_urlsafe(48) + "\n")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cutover", action="store_true", help="Use the dedicated experimental mapped-conversation state")
    args=parser.parse_args()
    prepare(Path(__file__).resolve().parent / (".state-cutover" if args.cutover else ".state"))
