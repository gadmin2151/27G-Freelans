"""Read the first administrator's single-use code from inside the CRM container."""

import logging
import os
import secrets
import sqlite3
from pathlib import Path
from time import time

from . import auth
from .db import Problem, connection, database_path

# Private tmpfs in Compose. Only the digest goes into SQLite and backups.
CACHE = Path("/run/worktask/activation")


def first_code(path: Path, cache: Path) -> str:
    if not path.is_file():
        raise Problem("База ещё не готова. Дождитесь запуска CRM.")
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            """SELECT activation_hash, activation_expires FROM users
               WHERE id=1 AND active=1 AND admin=1 AND password_hash IS NULL"""
        ).fetchone()
        if row is None:
            raise Problem("Первый вход уже выполнен. Используйте пароль gadmin.")
        if row["activation_hash"] and (row["activation_expires"] or 0) > time():
            try:
                current = cache.read_text(encoding="ascii").strip()
            except FileNotFoundError:
                # A recreated container has a new tmpfs. Invalidate the old code.
                pass
            else:
                if secrets.compare_digest(auth.digest(current), row["activation_hash"]):
                    return current
        code = auth.issue_activation(db, 1)
        fd = os.open(
            cache, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600
        )
        with os.fdopen(fd, "w", encoding="ascii") as out:
            out.write(code)
        return code


def clear_cache() -> None:
    try:
        CACHE.unlink(missing_ok=True)
    except OSError:
        # The DB has already invalidated the code. Do not lose the new session.
        logging.getLogger(__name__).warning("Could not remove expired activation file")


def main() -> None:
    try:
        code = first_code(database_path(), CACHE)
    except Problem as exc:
        raise SystemExit(str(exc)) from None
    except (OSError, sqlite3.Error):
        raise SystemExit(
            "Проверьте запуск CRM и доступ к базе и /run/worktask."
        ) from None
    print(code)


if __name__ == "__main__":
    main()
