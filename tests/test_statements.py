import csv
from base64 import b64decode
from datetime import date
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import pytest
from pydantic import ValidationError

from app import statements
from app.auth import Principal, account
from app.db import Problem, connection, initialize
from app.service import Result, execute, operations
from app.statement_pdf import StatementPage

TODAY = date(2027, 2, 1)
DEC = {"payer_id": 2, "from_date": "2026-12-01", "to_date": "2026-12-31"}
JAN = {"payer_id": 2, "from_date": "2027-01-01", "to_date": "2027-01-31"}
FEB = {"payer_id": 2, "from_date": "2027-02-01", "to_date": "2027-02-01"}


def command(path: Path, method: str, **args: object) -> Result:
    with connection(path) as db:
        owner = Principal(account(db, 1))
    return execute(
        path, method, operations[method][0].model_validate(args), owner, TODAY
    )


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "test.sqlite3"
    initialize(path)
    for company in ("Client A SRL", "Demo Partner SRL", "Client B SRL"):
        command(path, "save_company", name=company, note="Private company note")
    command(
        path,
        "save_work",
        title="Настройка <POS> & rețea",
        client_id=1,
        payer_id=2,
        price_minor=125000,
        work_date="2026-12-01",
        note="Private work note",
    )
    command(
        path,
        "save_work",
        title="Other service",
        client_id=3,
        price_minor=5000,
        work_date="2026-12-10",
    )
    command(
        path,
        "record_payment",
        work_id=1,
        version=1,
        paid_date="2027-01-01",
        amount_minor=25000,
        note="Private payment note",
    )
    return path


def test_period_payer_and_reversal_cutoffs(ledger: Path) -> None:
    dec = command(ledger, "preview_statement", **DEC)
    assert dec["closing_minor"] == dec["billed_minor"] == 125000
    assert dec["opening_minor"] == dec["received_minor"] == 0
    assert dec["entries"][0]["client"] == "Client A SRL"
    assert len(dec["entries"]) == 1
    assert "Client B" not in str(dec)
    direct = command(ledger, "preview_statement", **(DEC | {"payer_id": 3}))
    assert direct["closing_minor"] == 5000
    assert "Client A" not in str(direct)
    jan = command(ledger, "preview_statement", **JAN)
    assert jan["opening_minor"] == 125000
    assert jan["received_minor"] == 25000
    assert jan["closing_minor"] == 100000
    assert "Private" not in str(dec) + str(jan)

    command(ledger, "reverse_payment", payment_id=1)
    command(ledger, "cancel_work", id=1, version=3, reason="Private void reason")
    assert command(ledger, "preview_statement", **JAN) == jan
    assert command(ledger, "preview_statement", **DEC) == dec
    feb = command(ledger, "preview_statement", **FEB)
    assert feb["opening_minor"] == 100000
    assert feb["received_minor"] == -25000
    assert feb["billed_minor"] == -125000
    assert feb["closing_minor"] == 0
    assert len(feb["entries"]) == 2
    assert feb["entries"][0]["payment_id"] == 1
    assert "Private" not in str(feb)
    assert not feb["incomplete_history"]


def test_undated_reversal_and_void(ledger: Path) -> None:
    with connection(ledger) as db:
        db.execute("UPDATE payments SET reversed=1")
        db.execute("UPDATE works SET state='void' WHERE id=2")
    assert not command(ledger, "preview_statement", **DEC)["incomplete_history"]
    jan = command(ledger, "preview_statement", **JAN)
    assert jan["incomplete_history"]
    assert jan["closing_minor"] == 125000
    assert (
        command(ledger, "preview_statement", **(DEC | {"payer_id": 3}))["entries"] == []
    )


def test_reassignment_does_not_move_reversed_cash(ledger: Path) -> None:
    command(ledger, "reverse_payment", payment_id=1)
    command(
        ledger,
        "save_work",
        id=1,
        version=3,
        client_id=3,
        title="Corrected",
        price_minor=125000,
        work_date="2026-12-01",
    )
    assert command(ledger, "preview_statement", **JAN)["incomplete_history"]
    other = command(ledger, "preview_statement", **(JAN | {"payer_id": 3}))
    assert other["entries"] == []
    assert other["received_minor"] == 0


def test_issue_snapshot_revision_and_pdf(ledger: Path) -> None:
    view = command(ledger, "preview_statement", **JAN)
    first = command(ledger, "issue_statement", **JAN, fingerprint=view["fingerprint"])
    assert first["status"] == "prepared"
    assert (
        command(ledger, "issue_statement", **JAN, fingerprint=view["fingerprint"])
        == first
    )
    ru = command(ledger, "statement_pdf", id=first["id"])
    ro = command(ledger, "statement_pdf", id=first["id"], language="ro")
    with patch.object(
        StatementPage, "text", autospec=True, side_effect=StatementPage.text
    ) as draw:
        en = command(ledger, "statement_pdf", id=first["id"], language="en")
    labels = {call.args[3] for call in draw.call_args_list}
    assert {
        "Reconciliation statement",
        "Opening balance",
        "1,250.00",
        "01/01/2027 – 31/01/2027   /   MDL",
        "1,000.00 MDL",
    } <= labels
    assert en["filename"].endswith("-en.pdf")
    assert len({doc["pdf_base64"] for doc in (ru, ro, en)}) == 3
    for document in (ru, ro, en):
        pdf = b64decode(document["pdf_base64"], validate=True)
        assert pdf.startswith(b"%PDF") and pdf.rstrip().endswith(b"%%EOF")
        assert b"DejaVuSans" in pdf and b"/Image" in pdf
    command(
        ledger,
        "record_payment",
        work_id=1,
        version=2,
        amount_minor=25000,
        paid_date="2027-01-31",
    )
    with pytest.raises(Problem, match="изменились"):
        command(ledger, "issue_statement", **JAN, fingerprint=view["fingerprint"])
    assert command(ledger, "statement_pdf", id=first["id"]) == ru
    fresh = command(ledger, "preview_statement", **JAN)
    second = command(ledger, "issue_statement", **JAN, fingerprint=fresh["fingerprint"])
    assert second["revision"] == 2
    assert second["closing_minor"] == 75000
    assert command(ledger, "list_statements", payer_id=2, limit=1, offset=1)[
        "items"
    ] == [first]
    assert command(ledger, "list_statements", payer_id=3)["total"] == 0


@pytest.mark.parametrize(
    ("language", "billed", "fixed", "hourly", "monthly", "amount"),
    [
        ("ru", "Начислено MDL", "Фиксированная", "Почасовая", "Подписка", "10,50"),
        ("ro", "Facturat MDL", "Preț fix", "Pe oră", "Abonament", "10,50"),
        ("en", "Billed MDL", "Fixed price", "Hourly", "Subscription", "10.50"),
    ],
)
def test_localized_csv(
    ledger: Path,
    language: str,
    billed: str,
    fixed: str,
    hourly: str,
    monthly: str,
    amount: str,
) -> None:
    command(
        ledger,
        "save_work",
        title="=1+1",
        note="@note",
        client_id=1,
        price_minor=1050,
        kind="hourly",
        minutes=60,
        work_date="2027-01-20",
    )
    command(
        ledger,
        "save_subscription",
        title="License",
        client_id=1,
        price_minor=5550,
        start_date="2027-02-01",
    )
    result = command(ledger, "export_csv", language=language, client_id=1)
    header, *rows = csv.reader(StringIO(result["csv"]), delimiter=";")
    assert header[8] == billed
    assert [row[5] for row in rows] == [monthly, hourly, fixed]
    assert rows[1][2] == "'=1+1" and rows[1][-1] == "'@note"
    assert rows[1][7] == rows[1][8] == rows[1][10] == amount
    later = command(ledger, "export_csv", language=language, client_id=1, offset=1)
    assert list(csv.reader(StringIO(later["csv"]), delimiter=";")) == rows[1:]


def test_exports_follow_workspace_language_unless_overridden(ledger: Path) -> None:
    view = command(ledger, "preview_statement", **JAN)
    saved = command(ledger, "issue_statement", **JAN, fingerprint=view["fingerprint"])
    command(ledger, "save_settings", language="ro", version=1)
    assert "Facturat MDL" in command(ledger, "export_csv")["csv"]
    assert "Billed MDL" in command(ledger, "export_csv", language="en")["csv"]
    assert command(ledger, "statement_pdf", id=saved["id"])["filename"].endswith(
        "-ro.pdf"
    )
    assert command(ledger, "statement_pdf", id=saved["id"], language="en")[
        "filename"
    ].endswith("-en.pdf")
    for method, args in (("export_csv", {}), ("statement_pdf", {"id": saved["id"]})):
        with pytest.raises(ValidationError):
            command(ledger, method, language="fr", **args)


def test_statement_keeps_issued_currency(ledger: Path) -> None:
    original = command(ledger, "preview_statement", **DEC)
    assert original["currency"] == "MDL"
    first = command(
        ledger, "issue_statement", **DEC, fingerprint=original["fingerprint"]
    )
    assert first["currency"] == "MDL"
    mdl = command(ledger, "statement_pdf", id=first["id"])
    # A revision saved before currency settings did not include a currency field.
    with connection(ledger) as db:
        db.execute(
            "UPDATE statements SET snapshot=json_remove(snapshot,'$.currency') WHERE id=?",
            (first["id"],),
        )
    assert (
        command(ledger, "issue_statement", **DEC, fingerprint=original["fingerprint"])
        == first
    )

    command(ledger, "save_settings", currency="EUR", version=1, confirm_relabel=True)
    with pytest.raises(Problem, match="изменились"):
        command(ledger, "issue_statement", **DEC, fingerprint=original["fingerprint"])
    current = command(ledger, "preview_statement", **DEC)
    assert current["currency"] == "EUR"
    assert current["closing_minor"] == original["closing_minor"]
    second = command(
        ledger, "issue_statement", **DEC, fingerprint=current["fingerprint"]
    )
    assert second["revision"] == 2 and second["currency"] == "EUR"
    eur = command(ledger, "statement_pdf", id=second["id"], language="ro")
    command(ledger, "save_settings", currency="USD", version=2, confirm_relabel=True)
    sent = command(
        ledger, "set_statement_status", id=second["id"], version=1, status="sent"
    )
    assert sent["currency"] == "EUR"
    assert [r["currency"] for r in command(ledger, "list_statements")["items"]] == [
        "EUR",
        "MDL",
    ]
    assert command(ledger, "statement_pdf", id=first["id"]) == mdl
    assert command(ledger, "statement_pdf", id=second["id"], language="ro") == eur


def test_delivery_independent_of_payments(ledger: Path) -> None:
    view = command(ledger, "preview_statement", **JAN)
    command(ledger, "issue_statement", **JAN, fingerprint=view["fingerprint"])
    with pytest.raises(Problem, match="отправку"):
        command(ledger, "set_statement_status", id=1, version=1, status="confirmed")
    sent = command(ledger, "set_statement_status", id=1, version=1, status="sent")
    assert sent["sent_date"] == TODAY.isoformat()
    with pytest.raises(Problem, match="изменился"):
        command(ledger, "set_statement_status", id=1, version=1, status="confirmed")
    assert (
        command(ledger, "set_statement_status", id=1, version=2, status="confirmed")[
            "status"
        ]
        == "confirmed"
    )
    assert command(ledger, "preview_statement", **JAN) == view
    assert command(ledger, "list_payments")["total"] == 1


def test_invalid_period_oversize_and_acl(
    ledger: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with pytest.raises(ValidationError):
        command(ledger, "preview_statement", **(JAN | {"to_date": "2026-01-01"}))
    with pytest.raises(Problem) as future:
        command(ledger, "preview_statement", **(JAN | {"to_date": "2027-02-02"}))
    assert future.value.code == 422
    with pytest.raises(Problem) as missing:
        command(ledger, "statement_pdf", id=99)
    assert missing.value.code == 404
    with connection(ledger) as db:
        restricted = Principal(
            account(db, 1), key_id=1, scopes=frozenset({"reports.read"})
        )
    with pytest.raises(Problem) as forbidden:
        execute(ledger, "statement_pdf", statements.Document(id=1), restricted, TODAY)
    assert forbidden.value.code == 403
    monkeypatch.setattr(statements, "MAX_ENTRIES", 0)
    with pytest.raises(Problem, match="меньший период"):
        command(ledger, "preview_statement", **JAN)
