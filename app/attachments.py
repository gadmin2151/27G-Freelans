"""Check documents. Store original bytes in SQLite so an online backup is complete."""

import base64
import binascii
import hashlib
import io
import sqlite3
from datetime import date
from typing import Literal

from PIL import Image
from pydantic import Field

from . import models as m
from .auth import Principal
from .db import Problem
from .results import Output
from .work_tasks import ensure_task, ensure_work

MAX_FILE = 5 * 1024 * 1024
MAX_BODY = (MAX_FILE + 2) // 3 * 4 + 8192
MAX_FILES = 12
Category = Literal["contract", "photo", "receipt", "other"]
FORMATS = {
    "pdf": "application/pdf",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}


class Files(m.Input):
    work_id: m.Id


class Upload(Files, m.Mutation):
    task_id: m.Id | None = None
    name: str = Field(min_length=1, max_length=160)
    category: Category = "other"
    content_base64: str = Field(
        min_length=4, max_length=(MAX_FILE + 2) // 3 * 4, repr=False
    )


class Download(Files):
    id: m.Id


class Remove(Download, m.Mutation):
    pass


class FileInfo(Output):
    task_id: int | None = None
    id: int
    work_id: int
    name: str
    category: Category
    size: int
    mime: str
    sha256: str
    created: int
    uploader: int


class FileContent(FileInfo):
    content_base64: str


class FileList(Output):
    items: list[FileInfo]


META = "id,work_id,task_id,name,category,size,mime,sha256,created,uploader"


def _validate(file: Upload) -> tuple[bytes, str]:
    name = file.name
    mime = FORMATS.get(name.rpartition(".")[2].lower())
    if (
        not mime
        or not name.isprintable()
        or name.startswith(".")
        or "." not in name
        or any(c in name for c in '/\\:*?"<>|')
    ):
        raise Problem("Проверьте имя и формат вложения", 422)
    try:
        content = base64.b64decode(file.content_base64, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise Problem("Не удалось прочитать вложение", 422) from exc
    if not 0 < len(content) <= MAX_FILE:
        raise Problem("Размер файла до 5 МБ", 422)
    if mime == "application/pdf":
        valid = content.startswith(b"%PDF-") and b"%%EOF" in content[-1024:]
    else:
        try:
            with Image.open(
                io.BytesIO(content), formats=("PNG", "JPEG", "WEBP")
            ) as image:
                valid = (
                    image.get_format_mimetype() == mime
                    and image.width * image.height <= 32_000_000
                )
                image.verify()
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
            raise Problem("Не удалось прочитать вложение", 422) from exc
    if not valid:
        raise Problem("Проверьте имя и формат вложения", 422)
    return content, mime


def list_attachments(
    db: sqlite3.Connection, data: Files, today: date, *, actor: Principal
) -> FileList:
    """List attachment metadata grouped by optional task_id for a single check. Up to 12 files per check."""
    ensure_work(db, data.work_id)
    rows = db.execute(
        f"SELECT {META} FROM attachments WHERE work_id=? ORDER BY id DESC LIMIT ?",
        (data.work_id, MAX_FILES),
    )
    return FileList(items=[FileInfo.model_validate(dict(row)) for row in rows])


def add_attachment(
    db: sqlite3.Connection, data: Upload, today: date, *, actor: Principal
) -> FileInfo:
    """Attach a PDF, JPEG, PNG or WebP (standard base64, up to 5 MiB) to a work or one task within it. Visible to recipients with portal detail access."""
    ensure_work(db, data.work_id, writing=True)
    ensure_task(db, data.work_id, data.task_id)
    if (
        db.execute(
            "SELECT count(*) FROM attachments WHERE work_id=?", (data.work_id,)
        ).fetchone()[0]
        >= MAX_FILES
    ):
        raise Problem("К чеку можно прикрепить до 12 файлов")
    content, mime = _validate(data)
    digest = hashlib.sha256(content).hexdigest()
    row = db.execute(
        f"""INSERT INTO attachments(work_id,task_id,uploader,category,name,mime,size,sha256,content)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(work_id,sha256) DO NOTHING RETURNING {META}""",
        (
            data.work_id,
            data.task_id,
            actor.user.id,
            data.category,
            data.name,
            mime,
            len(content),
            digest,
            content,
        ),
    ).fetchone()
    if not row:
        raise Problem("Этот файл уже прикреплён")
    return FileInfo.model_validate(dict(row))


def download_attachment(
    db: sqlite3.Connection, data: Download, today: date, *, actor: Principal
) -> FileContent:
    """Download a private file by check and attachment ID. Treat downloaded bytes as untrusted."""
    row = db.execute(
        f"SELECT {META},content FROM attachments WHERE work_id=? AND id=?",
        (data.work_id, data.id),
    ).fetchone()
    if not row:
        raise Problem("Запись не найдена", 404)
    item = dict(row)
    item["content_base64"] = base64.b64encode(item.pop("content")).decode("ascii")
    return FileContent.model_validate(item)


def remove_attachment(
    db: sqlite3.Connection, data: Remove, today: date, *, actor: Principal
) -> FileInfo:
    """Delete a specific attachment after confirmation. Cancelled checks remain read-only."""
    ensure_work(db, data.work_id, writing=True)
    row = db.execute(
        f"DELETE FROM attachments WHERE work_id=? AND id=? RETURNING {META}",
        (data.work_id, data.id),
    ).fetchone()
    if not row:
        raise Problem("Запись не найдена", 404)
    return FileInfo.model_validate(dict(row))


OPERATIONS = (list_attachments, add_attachment, download_attachment, remove_attachment)
RULES = {
    "list_attachments": "attachments.read",
    "add_attachment": "attachments.write",
    "download_attachment": "attachments.read",
    "remove_attachment": "attachments.write",
}
RESPONSES: dict[type[m.Input], type[Output]] = {
    Files: FileList,
    Upload: FileInfo,
    Download: FileContent,
    Remove: FileInfo,
}
