"""Read and annotate individual tasks without changing the charge amount or time."""

import sqlite3
from datetime import date
from typing import Any

from pydantic import Field

from . import models as m
from .auth import Principal
from .db import Problem
from .results import Output, Page


class Tasks(m.Input):
    work_id: m.Id
    limit: int = Field(strict=True, ge=1, le=100, default=20)
    offset: int = Field(strict=True, ge=0, le=10_000_000, default=0)


class SaveTask(m.Save):
    work_id: m.Id
    title: m.Title


class Comments(Tasks):
    task_id: m.Id | None = None


class AddComment(m.Mutation):
    work_id: m.Id
    task_id: m.Id | None = None
    message: str = Field(min_length=1, max_length=2000)


class Task(Output):
    id: int
    work_id: int
    title: str
    entry_id: int | None
    work_date: date
    minutes: int | None
    version: int


class Comment(Output):
    id: int
    work_id: int
    task_id: int | None
    message: str
    created: int


TASK_FIELDS = "id,work_id,title,entry_id,work_date,minutes,version"
COMMENT_FIELDS = "id,work_id,task_id,message,created"


def ensure_work(db: sqlite3.Connection, work_id: int, *, writing: bool = False) -> None:
    row = db.execute("SELECT state FROM works WHERE id=?", (work_id,)).fetchone()
    if not row:
        raise Problem("Запись не найдена", 404)
    if writing and row[0] == "void":
        raise Problem("Отменённый чек доступен только для просмотра")


def ensure_task(db: sqlite3.Connection, work_id: int, task_id: int | None) -> None:
    if (
        task_id is not None
        and not db.execute(
            "SELECT 1 FROM work_tasks WHERE id=? AND work_id=?", (task_id, work_id)
        ).fetchone()
    ):
        raise Problem("Запись не найдена", 404)


def task_page(
    db: sqlite3.Connection, work_id: int, limit: int, offset: int
) -> Page[Task]:
    """Return tasks for an already authorized check."""
    total = db.execute(
        "SELECT count(*) FROM work_tasks WHERE work_id=?", (work_id,)
    ).fetchone()[0]
    rows = db.execute(
        f"SELECT {TASK_FIELDS} FROM work_task_rows WHERE work_id=? ORDER BY id DESC LIMIT ? OFFSET ?",
        (work_id, limit, offset),
    )
    return Page[Task](
        total=total,
        offset=offset,
        limit=limit,
        items=[Task.model_validate(dict(row)) for row in rows],
    )


def comment_page(
    db: sqlite3.Connection, work_id: int, task_id: int | None, limit: int, offset: int
) -> Page[Comment]:
    """Keep task and check discussions separate, including for guest reads."""
    ensure_task(db, work_id, task_id)
    source = " FROM work_comments WHERE work_id=? AND task_id IS ?"
    total = db.execute("SELECT count(*)" + source, (work_id, task_id)).fetchone()[0]
    rows = db.execute(
        f"SELECT {COMMENT_FIELDS}{source} ORDER BY id DESC LIMIT ? OFFSET ?",
        (work_id, task_id, limit, offset),
    )
    return Page[Comment](
        total=total,
        offset=offset,
        limit=limit,
        items=[Comment.model_validate(dict(row)) for row in rows],
    )


def list_work_tasks(
    db: sqlite3.Connection, data: Tasks, today: date, *, actor: Principal
) -> Page[Task]:
    """List tasks in one work check, newest first. Package tasks have an entry_id and reflect only minutes assigned to this charge."""
    ensure_work(db, data.work_id)
    return task_page(db, data.work_id, data.limit, data.offset)


def save_work_task(
    db: sqlite3.Connection, data: SaveTask, today: date, *, actor: Principal
) -> Task:
    """Create or rename a descriptive task. To rename, supply id and version. This does not change time or amounts. Package tasks are read-only."""
    from .service import persist

    ensure_work(db, data.work_id, writing=True)
    if data.id is not None:
        row = db.execute(
            "SELECT entry_id FROM work_tasks WHERE id=? AND work_id=?",
            (data.id, data.work_id),
        ).fetchone()
        if not row:
            raise Problem("Запись не найдена", 404)
        if row["entry_id"] is not None:
            raise Problem("Задача из пакета доступна только для просмотра")
    task_id = persist(db, "work_tasks", data)
    row = db.execute(
        f"SELECT {TASK_FIELDS} FROM work_task_rows WHERE id=? AND work_id=?",
        (task_id, data.work_id),
    ).fetchone()
    return Task.model_validate(dict(row))


def list_work_comments(
    db: sqlite3.Connection, data: Comments, today: date, *, actor: Principal
) -> Page[Comment]:
    """List comments for one task, or omit task_id for comments on the check itself. Most recent first."""
    ensure_work(db, data.work_id)
    return comment_page(db, data.work_id, data.task_id, data.limit, data.offset)


def add_work_comment(
    db: sqlite3.Connection, data: AddComment, today: date, *, actor: Principal
) -> Comment:
    """Append a comment to a check or one of its tasks. Comments are visible via portal links with detail access."""
    ensure_work(db, data.work_id, writing=True)
    ensure_task(db, data.work_id, data.task_id)
    row = db.execute(
        f"""INSERT INTO work_comments(work_id,task_id,author_id,message)
        VALUES(?,?,?,?) RETURNING {COMMENT_FIELDS}""",
        (data.work_id, data.task_id, actor.user.id, data.message),
    ).fetchone()
    return Comment.model_validate(dict(row))


OPERATIONS = (list_work_tasks, save_work_task, list_work_comments, add_work_comment)
RULES = {
    "list_work_tasks": "works.read",
    "save_work_task": "works.write",
    "list_work_comments": "works.read",
    "add_work_comment": "works.write",
}
RESPONSES: dict[type[m.Input], type[Output]] = {
    Tasks: Page[Task],
    SaveTask: Task,
    Comments: Page[Comment],
    AddComment: Comment,
}
CATALOG: dict[str, tuple[str, str, dict[str, Any]]] = {
    "list_work_tasks": ("Задачи в чеке", "Задачи чека", {"work_id": 1}),
    "save_work_task": (
        "Задачи в чеке",
        "Добавить или переименовать задачу",
        {"work_id": 1, "title": "Настройка сети"},
    ),
    "list_work_comments": (
        "Задачи в чеке",
        "Комментарии чека или задачи",
        {"work_id": 1, "task_id": 1},
    ),
    "add_work_comment": (
        "Задачи в чеке",
        "Добавить комментарий к чеку или задаче",
        {"work_id": 1, "task_id": 1, "message": "Подключение проверено"},
    ),
}
