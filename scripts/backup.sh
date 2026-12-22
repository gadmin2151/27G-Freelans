#!/bin/sh
# Use SQLite online backup so the snapshot includes committed WAL contents.
set -eu
cd "$(dirname "$0")/.."
umask 077
case "${1:-}" in
  "") set -- exec -T crm ;;
  --offline) set -- run --rm --no-deps -T crm ;;
  *) echo "Usage: $0 [--offline]" >&2; exit 2 ;;
esac
mkdir -p backups
part=$(mktemp "backups/worktask-$(date +%Y%m%d-%H%M%S)-XXXXXX")
docker compose "$@" python -c '
import contextlib, os, shutil, sqlite3, sys, tempfile
from pathlib import Path
path=Path(os.environ.get("WORKTASK_DB", "/data/worktask.sqlite3"))
with tempfile.TemporaryDirectory(dir=path.parent) as folder:
    target=Path(folder)/"snapshot.db"
    with contextlib.closing(sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)) as source, contextlib.closing(sqlite3.connect(target)) as dest:
        source.backup(dest)
        if dest.execute("PRAGMA integrity_check").fetchone()!=("ok",) or dest.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("Integrity check failed")
    with target.open("rb") as stream:
        shutil.copyfileobj(stream,sys.stdout.buffer)
' > "$part"
test -s "$part"
# A restore with enrolled accounts needs the same encryption key. Keep it
# separate from the SQLite snapshots and never send it to the terminal.
mkdir -p .secrets
key=$(mktemp .secrets/totp-copy.XXXXXX)
trap 'rm -f "$key"' EXIT
docker compose "$@" python -c '
import os, sys
from pathlib import Path
key = Path(os.environ.get("WORKTASK_DB", "/data/worktask.sqlite3")).with_name("worktask.totp.key")
if key.is_file():
    from cryptography.fernet import Fernet
    raw = key.read_bytes()
    Fernet(raw)
    sys.stdout.buffer.write(raw)
' > "$key"
if [ -s "$key" ]; then
    if [ -f .secrets/worktask.totp.key ] && ! cmp -s "$key" .secrets/worktask.totp.key; then
        echo "Unexpected 2FA key change. Secure the new key separately." >&2
        exit 1
    fi
    mv "$key" .secrets/worktask.totp.key
fi
mv "$part" "$part.sqlite3"
printf '%s\n' "$part.sqlite3"
