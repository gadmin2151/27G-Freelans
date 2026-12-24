"""Device assignments belong to a subscription, never to individual charges."""

import json
import sqlite3
from datetime import date
from time import time
from typing import Annotated, Any, Literal

import qrcode
from pydantic import Field, StrictBool

from . import auth, licenses
from . import models as m
from .db import Problem, currency
from .results import Output, Page

DeviceId = Annotated[
    str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$", max_length=96)
]
ConnectionState = Literal["online", "offline", "never", "disabled"]
DeviceEvent = Literal[
    "registered", "activated", "disabled", "updated", "transferred", "software"
]
ONLINE_SECONDS = 15 * 60


class Devices(m.Page, m.Parties):
    id: m.Id | None = None
    subscription_id: m.Id | None = None
    status: ConnectionState | None = None
    contract_status: m.LicenseStatus | None = None


class SaveDevice(m.Save):
    subscription_id: m.Id
    device_id: DeviceId
    product: m.Title
    software_version: str = Field(default="", max_length=64)
    active: StrictBool = True


class Heartbeat(m.Mutation):
    id: m.Id
    device_id: DeviceId
    software_version: str | None = Field(default=None, min_length=1, max_length=64)


class History(m.Input):
    id: m.Id
    offset: int = Field(default=0, strict=True, ge=0, le=10_000_000)
    limit: int = Field(default=20, strict=True, ge=1, le=200)


class DeviceQR(m.Input):
    id: m.Id
    local_port: int = Field(default=8765, strict=True, ge=1, le=65535)


class Assignment(Output):
    subscription_id: int
    device_id: str
    product: str
    software_version: str
    active: bool
    version: int


class Device(Assignment):
    id: int
    last_seen: int | None


class DeviceItem(Device):
    status: ConnectionState


class Change(Assignment):
    changed_at: int
    actor_id: int
    event: DeviceEvent


class Contract(Output):
    id: int
    title: str
    client_id: int
    payer_id: int
    client: str
    payer: str
    location: str
    quantity: int
    registered: int
    status: m.LicenseStatus
    end_date: date | None
    price_minor: int
    outstanding_minor: int | None


class Registry(Page[DeviceItem]):
    contracts: list[Contract]
    contract_count: int
    outstanding_minor: int | None
    currency: m.Currency


class QRCode(Output):
    url: str
    size: int
    path: str


# Sum once per distinct contract, even when several devices share the same fee.
# Canceled checks and reversed payments never contribute to the outstanding balance.
BALANCE = """coalesce((SELECT sum(total_minor-paid_minor) FROM ledger l
              WHERE l.subscription_id=s.id AND l.state='done'),0)"""
STATUS = """CASE WHEN d.active=0 THEN 'disabled' WHEN d.last_seen IS NULL THEN 'never'
             WHEN d.last_seen>=:cutoff THEN 'online' ELSE 'offline' END"""


def list_devices(
    db: sqlite3.Connection, data: Devices, today: date, *, actor: auth.Principal
) -> dict[str, Any]:
    """Filter devices by ID, company, product, site, version, subscription or connectivity (15 min). last_seen is UTC Unix seconds. Debt is counted once per matching subscription across all pages. Balances require works.read."""
    params = data.model_dump() | {
        "cutoff": int(time()) - ONLINE_SECONDS,
        "today": today.isoformat(),
    }
    source = f"""FROM devices d
        JOIN (SELECT id,title,location,client_id,payer_id,{licenses.STATUS} AS status
              FROM subscriptions) s ON d.subscription_id=s.id
        JOIN companies c ON c.id=s.client_id JOIN companies p ON p.id=s.payer_id
        WHERE (:id IS NULL OR d.id=:id)
          AND (:subscription_id IS NULL OR d.subscription_id=:subscription_id)
          AND (:client_id IS NULL OR s.client_id=:client_id)
          AND (:payer_id IS NULL OR s.payer_id=:payer_id)
          AND (:company_id IS NULL OR s.client_id=:company_id OR s.payer_id=:company_id)
          AND (:status IS NULL OR ({STATUS})=:status)
          AND (:contract_status IS NULL OR s.status=:contract_status)
          AND (:search='' OR instr(fold(d.device_id||' '||d.product||' '||d.software_version||' '||
               {licenses.SITE_SEARCH}),fold(:search))>0)"""
    balance = BALANCE if actor.can("list_works") else "NULL"
    totals = db.execute(
        f"""WITH matches AS (SELECT s.id, count(*) AS devices {source} GROUP BY s.id)
            SELECT count(*) AS contract_count, coalesce(sum(s.devices),0) AS total,
                   sum({balance}) AS outstanding_minor FROM matches s""",
        params,
    ).fetchone()
    items = [
        dict(row)
        for row in db.execute(
            f"""SELECT d.id,d.subscription_id,d.product,d.device_id,d.software_version,
                       d.active,d.version,d.last_seen,{STATUS} AS status {source}
                ORDER BY d.subscription_id DESC,d.id DESC LIMIT :limit OFFSET :offset""",
            params,
        )
    ]
    contracts: list[dict[str, Any]] = []
    if items:
        ids = sorted({item["subscription_id"] for item in items}, reverse=True)
        contracts = [
            dict(row)
            for row in db.execute(
                f"""SELECT s.id,s.title,s.client_id,s.payer_id,c.name AS client,p.name AS payer,s.location,
                           s.quantity,s.price_minor,s.end_date,{licenses.STATUS} AS status,
                           (SELECT count(*) FROM devices WHERE subscription_id=s.id AND active=1) AS registered,
                           {balance} AS outstanding_minor
                    FROM {licenses.SOURCES} WHERE s.id IN (SELECT value FROM json_each(:ids))
                    ORDER BY s.id DESC""",
                {"today": today.isoformat(), "ids": json.dumps(ids)},
            )
        ]
    return {
        **dict(totals),
        "outstanding_minor": (totals["outstanding_minor"] or 0)
        if actor.can("list_works")
        else None,
        "currency": currency(db),
        "items": items,
        "contracts": contracts,
        "limit": data.limit,
        "offset": data.offset,
    }


def _current(db: sqlite3.Connection, ident: int) -> sqlite3.Row:
    row = db.execute(
        """SELECT id,subscription_id,device_id,product,software_version,active,last_seen,version
           FROM devices WHERE id=?""",
        (ident,),
    ).fetchone()
    if not row:
        raise Problem("Устройство не найдено", 404)
    return row


def _remember(
    db: sqlite3.Connection, ident: int, event: DeviceEvent, actor: auth.Principal
) -> None:
    db.execute(
        """INSERT INTO device_history
           (registry_id,version,changed_at,actor_id,event,subscription_id,device_id,product,software_version,active)
           SELECT id,version,?,?,?,subscription_id,device_id,product,software_version,active
           FROM devices WHERE id=?""",
        (int(time()), actor.user.id, event, ident),
    )


def check_capacity(
    db: sqlite3.Connection,
    subscription_id: int,
    quantity: int,
    *,
    new_slot: bool = False,
) -> None:
    """Serialize activation and contract quantity changes in the ledger transaction."""
    used = db.execute(
        "SELECT count(*) FROM devices WHERE subscription_id=? AND active=1",
        (subscription_id,),
    ).fetchone()[0]
    if used + int(new_slot) > quantity:
        raise Problem(
            "Все лицензии подписки уже заняты"
            if new_slot
            else "Перед уменьшением количества лицензий освободите занятые места"
        )


def save_device(
    db: sqlite3.Connection, data: SaveDevice, today: date, *, actor: auth.Principal
) -> dict[str, Any]:
    """Register or fully replace a technical assignment. Change device_id to transfer, active to release/reactivate. Send id and version when editing. No billing changes. Active assignments cannot exceed the subscription quantity."""
    old = _current(db, data.id) if data.id else None
    if old and old["version"] != data.version:
        raise Problem("Данные изменились. Обновите страницу и повторите действие")
    contract = db.execute(
        "SELECT quantity FROM subscriptions WHERE id=?", (data.subscription_id,)
    ).fetchone()
    if not contract:
        raise Problem("Подписка не найдена", 404)
    if db.execute(
        "SELECT 1 FROM devices WHERE device_id=? AND id<>?",
        (data.device_id, data.id or 0),
    ).fetchone():
        raise Problem("ID устройства уже зарегистрирован")
    changed_contract = bool(old and old["subscription_id"] != data.subscription_id)
    if data.active and (not old or not old["active"] or changed_contract):
        check_capacity(db, data.subscription_id, contract["quantity"], new_slot=True)
    fields = (
        data.subscription_id,
        data.device_id,
        data.product,
        data.software_version,
        data.active,
    )
    event: DeviceEvent
    if old:
        transferred = (
            changed_contract or old["device_id"].lower() != data.device_id.lower()
        )
        if transferred:
            event = "transferred"
        elif old["active"] != data.active:
            event = "activated" if data.active else "disabled"
        else:
            event = "updated"
        # Never show activity from the previous terminal on a new assignment.
        reset_seen = transferred or (data.active and not old["active"])
        ident = old["id"]
        db.execute(
            """UPDATE devices SET subscription_id=?,device_id=?,product=?,software_version=?,
                      active=?,last_seen=CASE WHEN ? THEN NULL ELSE last_seen END,version=version+1
               WHERE id=? AND version=?""",
            (*fields, reset_seen, ident, data.version),
        )
    else:
        cur = db.execute(
            """INSERT INTO devices (subscription_id,device_id,product,software_version,active)
               VALUES(?,?,?,?,?)""",
            fields,
        )
        assert cur.lastrowid is not None
        ident = cur.lastrowid
        event = "registered"
    _remember(db, ident, event, actor)
    return dict(_current(db, ident))


def device_heartbeat(
    db: sqlite3.Connection, data: Heartbeat, today: date, *, actor: auth.Principal
) -> dict[str, Any]:
    """Trusted integration only. Record a real check-in using both registry id and physical device_id. A software change creates a history entry. last_seen is UTC Unix seconds, set by the server."""
    old = _current(db, data.id)
    if old["device_id"].lower() != data.device_id.lower():
        raise Problem("Устройство не найдено", 404)
    if not old["active"]:
        raise Problem("Устройство отключено")
    changed = bool(
        data.software_version and data.software_version != old["software_version"]
    )
    db.execute(
        """UPDATE devices SET last_seen=?,software_version=coalesce(?,software_version),
                  version=version+? WHERE id=?""",
        (int(time()), data.software_version, changed, data.id),
    )
    if changed:
        _remember(db, data.id, "software", actor)
    return dict(_current(db, data.id))


def device_history(
    db: sqlite3.Connection, data: History, today: date, *, actor: auth.Principal
) -> dict[str, Any]:
    """Read assignment snapshots newest first, including transfers, activations and software changes. changed_at is UTC Unix seconds."""
    _current(db, data.id)
    rows = db.execute(
        """SELECT version,changed_at,actor_id,event,subscription_id,device_id,product,software_version,active
           FROM device_history WHERE registry_id=? ORDER BY version DESC LIMIT ? OFFSET ?""",
        (data.id, data.limit, data.offset),
    )
    return {
        "offset": data.offset,
        "limit": data.limit,
        "total": db.execute(
            "SELECT count(*) FROM device_history WHERE registry_id=?", (data.id,)
        ).fetchone()[0],
        "items": [dict(row) for row in rows],
    }


def device_qr(
    db: sqlite3.Connection, data: DeviceQR, today: date, *, actor: auth.Principal
) -> QRCode:
    """Build a local QR for the staff-only device card. Encodes a URL without credentials, never a login link."""
    from .main import configured_host

    _current(db, data.id)
    host = configured_host()
    origin = f"https://{host}" if host else f"http://127.0.0.1:{data.local_port}"
    url = f"{origin}/#devices/{data.id}"
    qr = qrcode.QRCode()
    qr.add_data(url)
    matrix = qr.get_matrix()
    path = "".join(
        f"M{x} {y}h1v1h-1z"
        for y, line in enumerate(matrix)
        for x, dark in enumerate(line)
        if dark
    )
    return QRCode(url=url, size=len(matrix), path=path)


OPERATIONS = (list_devices, save_device, device_heartbeat, device_history, device_qr)
RULES = {
    "list_devices": "subscriptions.read",
    "save_device": "subscriptions.write",
    "device_heartbeat": "subscriptions.write",
    "device_history": "subscriptions.read",
    "device_qr": "subscriptions.read",
}
RESPONSES: dict[type[m.Input], type[Output]] = {
    Devices: Registry,
    SaveDevice: Device,
    Heartbeat: Device,
    History: Page[Change],
    DeviceQR: QRCode,
}
CATALOG: dict[str, tuple[str, str, dict[str, Any]]] = {
    "list_devices": ("Лицензии", "Реестр устройств по подпискам", {"limit": 25}),
    "save_device": (
        "Лицензии",
        "Активация, перенос или отключение устройства",
        {"subscription_id": 1, "product": "POS", "device_id": "POS-002"},
    ),
    "device_heartbeat": (
        "Лицензии",
        "Отметить подключение устройства",
        {"id": 1, "device_id": "POS-002", "software_version": "3.1.0"},
    ),
    "device_history": ("Лицензии", "История активаций и переносов", {"id": 1}),
    "device_qr": ("Лицензии", "QR-код карточки устройства", {"id": 1}),
}
