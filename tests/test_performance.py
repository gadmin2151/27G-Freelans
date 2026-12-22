"""Regression checks for report rollups and the fast page-count paths."""

from datetime import date
from pathlib import Path

from app import models, service
from app.db import connection, initialize

TODAY = date(2026, 3, 31)


def test_report_and_pages_with_multiple_receipts(tmp_path: Path) -> None:
    path = tmp_path / "ledger.sqlite3"
    initialize(path)
    with connection(path) as db:
        db.executemany(
            "INSERT INTO companies(name,name_key) VALUES(?,?)",
            [("A", "a"), ("Broker", "broker"), ("C", "c")],
        )
        db.executemany(
            """INSERT INTO works(client_id,payer_id,total_minor,price_minor,work_date,
                   due_date,kind,title,state,minutes,note)
               VALUES(?,?,?,?,?,?,'fixed','Job','done',0,'')""",
            [
                (1, 2, 4000, 4000, "2026-01-05", "2026-01-20"),
                (1, 2, 2000, 2000, "2026-01-06", None),
                (3, 3, 5000, 5000, "2026-02-01", "2026-02-05"),
            ],
        )
        db.executemany(
            """INSERT INTO payments(work_id,amount_minor,reversed,paid_date,note)
               VALUES(?,?,?,'2026-03-01','')""",
            [(1, 1000, 0), (1, 2500, 0), (2, 1000, 1)],
        )

        statements: list[str] = []
        db.set_trace_callback(statements.append)
        report = service.report(db, models.Period(), TODAY)
        db.set_trace_callback(None)
        # One work rollup plus independently filtered cash, regardless of group count.
        assert len(statements) <= 2
        assert report["totals"]["count"] == 3
        assert report["totals"]["total_minor"] == 11000
        assert [row["cash_minor"] for row in report["months"]] == [0, 0, 3500]
        assert [row["key"] for row in report["payers"]] == [2, 3]
        assert [row["payer_id"] for row in report["aging"]] == [3, 2]
        assert report["aging"][1]["current_minor"] == 2000
        assert report["aging"][1]["days_61_plus_minor"] == 500
        assert (
            service.list_works(db, models.Works(status="partial"), TODAY)["total"] == 1
        )

        for scope in (
            models.Payments(limit=1, offset=1),
            models.Payments(limit=1, offset=1, payer_id=2),
            models.Payments(limit=1, offset=1, search="broker"),
        ):
            page = service.list_payments(db, scope, TODAY)
            assert page["total"] == 2
            assert [row["amount_minor"] for row in page["items"]] == [1000]
