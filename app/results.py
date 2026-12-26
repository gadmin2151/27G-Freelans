"""Shared JSON response contracts for OpenAPI, web and MCP."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict

from . import models as m


class Output(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)


class CompanyRecord(Output):
    id: int
    version: int
    name: str
    contact: str
    rate_minor: int
    note: str
    archived: bool


class CompanyBalance(CompanyRecord):
    outstanding_minor: int


class ChargeRecord(Output):
    id: int
    version: int
    client_id: int
    payer_id: int
    price_minor: int
    title: str
    note: str


class SubscriptionRecord(ChargeRecord):
    due_date: date | None = None
    location: str = ""
    quantity: int = 1
    start_date: date
    next_date: date
    end_date: date | None
    active: bool
    due_days: int


class SubscriptionListItem(SubscriptionRecord):
    client: str
    payer: str
    status: m.LicenseStatus
    next_billing_date: date | None
    monthly_minor: int
    days_left: int | None


class LicenseHistoryItem(Output):
    due_date: date | None
    version: int
    changed_date: date | None
    location: str
    quantity: int
    price_minor: int
    active: bool
    end_date: date | None


class LicenseForecast(Output):
    month: str
    quantity: int
    amount_minor: int


class LicenseOverview(Output):
    today: date
    currency: m.Currency
    active: int
    planned: int
    paused: int
    ended: int
    expiring_30_days: int
    monthly_minor: int
    forecast: list[LicenseForecast]
    forecast_minor: int


class WorkRecord(ChargeRecord):
    disputed: bool = False
    dispute_reason: str | None = None
    dispute_resolution: Literal["done", "void"] | None = None
    dispute_reply: str | None = None
    client: str
    payer: str
    work_date: date
    due_date: date | None
    minutes: int
    pack_minutes: int = 0
    kind: m.Kind
    state: m.State
    total_minor: int
    paid_minor: int
    overdue: bool
    subscription_id: int | None
    void_date: date | None = None
    void_reason: str | None = None
    void_by: int | None = None


class PaymentRecord(Output):
    id: int
    work_id: int
    client_id: int
    payer_id: int
    title: str
    client: str
    payer: str
    kind: m.Kind
    work_date: date
    paid_date: date
    amount_minor: int
    note: str
    reversed: bool


class PaymentResult(Output):
    payment_id: int
    work: WorkRecord


class SettlementResult(Output):
    count: int
    amount_minor: int
    paid_date: date
    payment_ids: list[int]


class Page[T](Output):
    offset: int
    limit: int
    total: int
    items: list[T]


class FilterTotals(Output):
    total_minor: int = 0
    paid_minor: int = 0
    outstanding_minor: int = 0
    minutes: int = 0
    quantity: int = 0


class LedgerPage[T](Page[T]):
    totals: FilterTotals | None = None


class Metrics(Output):
    count: int
    minutes: int
    total_minor: int
    paid_minor: int
    outstanding_minor: int
    overdue_minor: int
    open_count: int
    overdue_count: int


class Totals(Metrics):
    cash_minor: int


class MonthRow(Totals):
    key: str


class CompanyRow(Metrics):
    key: int
    name: str


class KindRow(Metrics):
    key: m.Kind


class AgingRow(Output):
    payer_id: int
    payer: str
    current_minor: int
    days_1_7_minor: int
    days_8_30_minor: int
    days_31_60_minor: int
    days_61_plus_minor: int
    outstanding_minor: int


class Report(Output):
    today: date
    currency: m.Currency
    totals: Totals
    months: list[MonthRow]
    clients: list[CompanyRow]
    payers: list[CompanyRow]
    kinds: list[KindRow]
    aging: list[AgingRow]


class Export(Output):
    csv: str
    next_offset: int | None


responses: dict[type[m.Input], type[Output]] = {
    m.Company: CompanyRecord,
    m.Subscription: SubscriptionRecord,
    m.Work: WorkRecord,
    m.Detail: WorkRecord,
    m.CancelWork: WorkRecord,
    m.Payment: PaymentResult,
    m.Settlement: SettlementResult,
    m.Reversal: WorkRecord,
    m.Companies: LedgerPage[CompanyBalance],
    m.Subscriptions: LedgerPage[SubscriptionListItem],
    m.Works: LedgerPage[WorkRecord],
    m.Payments: LedgerPage[PaymentRecord],
    m.Period: Report,
    m.Export: Export,
}


class User(Output):
    id: int
    version: int
    name: str
    login: str
    admin: bool
    active: bool
    permissions: list[m.Permission]
    has_password: bool
    has_token: bool
    has_2fa: bool = False


class UserResult(Output):
    user: User
    activation_code: str | None


class TokenResult(Output):
    user: User
    token: str | None


responses.update(
    {m.Users: Page[User], m.UserSave: UserResult, m.UserToken: TokenResult}
)


class Settings(Output):
    version: int
    currency: m.Currency
    currencies: list[m.Currency]
    language: m.LanguagePreference
    languages: list[m.LanguagePreference]


responses.update({m.GetSettings: Settings, m.SaveSettings: Settings})
