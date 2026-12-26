from datetime import date
from typing import Annotated, Literal, Self, get_args

from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

Id = Annotated[int, Field(strict=True, gt=0, le=9007199254740991)]
Money = Annotated[int, Field(strict=True, ge=1, le=99_999_999_999)]
Day = Annotated[date, Field(ge=date(2000, 1, 1), le=date(2099, 12, 31))]
Month = Annotated[str, Field(pattern=r"^20[0-9]{2}-(0[1-9]|1[0-2])$")]
Title = Annotated[str, Field(min_length=1, max_length=160)]
Note = Annotated[str, Field(max_length=2000)]
Kind = Literal["hourly", "fixed", "monthly"]
State = Literal["planned", "active", "done", "void"]
LicenseStatus = Literal["planned", "active", "paused", "ended"]
Language = Literal["ru", "ro", "en"]
LanguagePreference = Literal["auto", Language]


class Input(BaseModel):
    model_config = ConfigDict(
        extra="forbid", str_strip_whitespace=True, allow_inf_nan=False
    )

    @model_validator(mode="before")
    @classmethod
    def validate_raw_inputs(cls, data: object) -> object:
        if isinstance(data, dict):
            for key, value in data.items():
                if isinstance(value, str) and "\x00" in value:
                    raise ValueError("Недопустимый символ в строке")
                if (
                    key.endswith("_date")
                    and value is not None
                    and not isinstance(value, date)
                ) and (
                    not isinstance(value, str)
                    or len(value) != 10
                    or value[4] != "-"
                    or value[7] != "-"
                ):
                    raise ValueError("Ожидается дата YYYY-MM-DD")
        return data


class Mutation(Input):
    request_id: str | None = Field(
        default=None,
        min_length=8,
        max_length=96,
        pattern=r"^[a-zA-Z0-9_-]+$",
        description="Unique retry key. Reuse only for an identical request.",
    )


class Save(Mutation):
    id: Id | None = None
    version: Id | None = Field(
        default=None, description="For edits send both id and current version."
    )

    @model_validator(mode="after")
    def check_version(self) -> Self:
        if (self.id is None) != (self.version is None):
            raise ValueError("Для изменения нужны id и version")
        return self


class Company(Save):
    name: str = Field(min_length=1, max_length=120)
    contact: str = Field(default="", max_length=250)
    rate_minor: int = Field(default=0, strict=True, ge=0, le=99_999_999_999)
    note: Note = ""
    archived: StrictBool = False


class Charge(Save):
    title: Title
    client_id: Id
    payer_id: Id | None = Field(
        default=None, description="Debtor. Omit for direct work where client pays."
    )
    price_minor: Money = Field(
        description="Hourly rate or full price in hundredths of the configured currency."
    )
    note: Note = ""


class Subscription(Charge):
    location: str | None = Field(
        default=None,
        max_length=120,
        description="Store or site within the client. Omit to keep, send an empty string to clear.",
    )
    quantity: int | None = Field(
        default=None,
        strict=True,
        ge=1,
        le=100_000,
        description="Number of licenses at price_minor each. Defaults to 1 on creation, unchanged if omitted on edit.",
    )
    start_date: Day
    end_date: Day | None = None
    due_date: Day | None = Field(
        default=None,
        description="Optional recurring payment deadline. Day repeats monthly, capped at month end and never before billing. Omit to keep the current setting or send null to disable overdue tracking on all outstanding checks.",
    )
    due_days: int = Field(
        default=0,
        strict=True,
        ge=0,
        le=0,
        description="Legacy field. Omit or send 0. Use due_date to track overdue balances.",
    )
    active: StrictBool = True

    @model_validator(mode="after")
    def check_end(self) -> Self:
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("Окончание раньше начала")
        return self


class Work(Charge):
    price_minor: int = Field(
        default=0,
        ge=0,
        le=99_999_999_999,
        strict=True,
        description="Hourly rate or fixed charge in hundredths. Omit while active if not priced.",
    )
    kind: Kind = "fixed"
    state: State = "done"
    work_date: Day
    due_date: Day | None = None
    minutes: int = Field(default=0, strict=True, ge=0, le=44640)

    @model_validator(mode="after")
    def check_work(self) -> Self:
        if self.due_date and self.due_date < self.work_date:
            raise ValueError("Срок оплаты раньше даты работы")
        unpriced = self.kind != "monthly" and self.state in ("active", "void")
        if not self.price_minor and not unpriced:
            raise ValueError("Укажите стоимость работы")
        if self.kind == "hourly" and self.minutes == 0 and not unpriced:
            raise ValueError("Для почасовой работы нужно указать время")
        if self.kind == "monthly" and self.id is None:
            raise ValueError("Используйте save_subscription для ежемесячного чека")
        return self


class CancelWork(Mutation):
    id: Id
    version: Id
    reason: str = Field(
        min_length=1,
        max_length=500,
        description="Internal note, excluded from the payer statement.",
    )


class Payment(Mutation):
    work_id: Id
    version: Id = Field(description="Current work version")
    paid_date: Day | None = None
    amount_minor: Money
    note: Note = ""


class SettlementItem(Input):
    id: Id
    version: Id


class Settlement(Mutation):
    items: list[SettlementItem] = Field(min_length=1, max_length=200)
    paid_date: Day | None = None

    @model_validator(mode="after")
    def distinct_works(self) -> Self:
        if len({item.id for item in self.items}) != len(self.items):
            raise ValueError("Нельзя оплатить один чек дважды")
        return self


class Reversal(Mutation):
    payment_id: Id


class Page(Input):
    limit: int = Field(default=50, strict=True, ge=1, le=200)
    offset: int = Field(default=0, strict=True, ge=0, le=10_000_000)
    search: str = Field(default="", max_length=120)


class LedgerPage(Page):
    with_totals: StrictBool = Field(
        default=False,
        description="Sum matching rows across all pages. Reversed receipts are excluded from cash.",
    )


class Parties(Input):
    client_id: Id | None = None
    payer_id: Id | None = None
    company_id: Id | None = Field(
        default=None, description="Company on either side (no duplicates)."
    )


class Period(Parties):
    from_month: Month | None = None
    to_month: Month | None = None
    kind: Kind | None = None

    @model_validator(mode="after")
    def check_period(self) -> Self:
        if self.from_month and self.to_month and self.from_month > self.to_month:
            raise ValueError("Период задан неверно")
        return self


class Works(Period, LedgerPage):
    disputed: StrictBool | None = None
    state: State | None = None
    status: Literal["unpaid", "partial", "paid", "overdue", "outstanding"] | None = None
    include_void: StrictBool = False
    subscription_id: Id | None = None


class Companies(LedgerPage):
    include_archived: StrictBool = False


class Subscriptions(Parties, LedgerPage):
    active: StrictBool | None = None
    status: LicenseStatus | None = None
    expires_in_days: int | None = Field(
        default=None,
        strict=True,
        ge=0,
        le=366,
        description="Only running contracts whose inclusive end date is within N days from today.",
    )
    location: str | None = Field(default=None, max_length=120)
    group_by_location: StrictBool = Field(
        default=False,
        description="Order by client, site and license, keeping the same paginated format.",
    )


class Payments(Period, LedgerPage):
    work_id: Id | None = None
    include_reversed: StrictBool = False


class Detail(Input):
    id: Id


class Export(Period):
    offset: int = Field(default=0, strict=True, ge=0, le=10_000_000)
    language: Language | None = None


Permission = Literal[
    "companies.read",
    "companies.write",
    "works.read",
    "works.write",
    "attachments.read",
    "attachments.write",
    "audit.read",
    "subscriptions.read",
    "subscriptions.write",
    "payments.read",
    "payments.write",
    "payments.reverse",
    "reports.read",
    "reports.export",
]


class Users(Page):
    pass


class UserSave(Save):
    request_id: None = None
    login: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$")
    name: str = Field(min_length=1, max_length=100)
    active: StrictBool = True
    admin: StrictBool = False
    permissions: list[Permission] = Field(
        default_factory=list, max_length=len(get_args(Permission))
    )
    reset_password: StrictBool = False


class UserToken(Mutation):
    request_id: None = None
    id: Id
    version: Id
    revoke: StrictBool = False


Currency = Literal[
    "MDL",
    "EUR",
    "USD",
    "RON",
    "UAH",
    "GBP",
    "CHF",
    "PLN",
    "CZK",
    "BGN",
    "CAD",
    "RUB",
    "TRY",
    "CNY",
    "AUD",
    "HUF",
    "SEK",
    "NOK",
    "DKK",
    "GEL",
    "KZT",
]


class GetSettings(Input):
    pass


class SaveSettings(Mutation):
    version: Id
    currency: Currency | None = None
    confirm_relabel: StrictBool = Field(
        default=False,
        description="Confirm all current amounts keep the same numeric values, with no currency conversion.",
    )
    language: LanguagePreference | None = Field(
        default=None,
        description="Global interface language. Use auto to follow each device's language.",
    )

    @model_validator(mode="after")
    def require_setting(self) -> Self:
        if self.currency is None and self.language is None:
            raise ValueError("Укажите язык или валюту")
        return self
