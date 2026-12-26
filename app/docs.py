"""Local Swagger UI and examples for the shared HTTP / MCP contracts."""

from typing import Any

from fastapi.responses import HTMLResponse
from pydantic import BaseModel

from . import (
    auth,
    devices,
    disputes,
    portal,
    portal_accounts,
    requests_inbox,
    timepacks,
    work_tasks,
)

DESCRIPTION = """
Панель → **API и MCP** → **Новый токен**. Выберите доступ к API, затем в **Authorize**
вставьте только значение токена. Для знакомства начните с `report` и тела `{}`.

**Запросы выполняются в рабочей базе.** POST с JSON, те же имена инструментов на `/mcp`.
Суммы в сотых долях валюты из `get_settings`. Даты YYYY-MM-DD, месяцы YYYY-MM,
часовой пояс Europe/Chisinau. Клиент получает услугу, плательщик погашает долг.

Для изменения используйте актуальные `id` и `version`. При повторе записи передавайте
тот же `request_id` и исходные данные. Для списков используйте `limit`, `offset` и
`with_totals` для сумм по всему фильтру там, где он поддерживается.
"""

COMPANY = "Компании"
WORK = "Работы и чеки"
LICENSE = "Лицензии"
PAYMENT = "Платежи"
REPORT = "Отчёты"
STATEMENT = "Акты сверки"
ACCESS = "Администрирование"
PERIOD = {"from_month": "2026-01", "to_month": "2026-03"}
DATES = {"payer_id": 2, "from_date": "2026-01-01", "to_date": "2026-01-31"}
CATALOG: dict[str, tuple[str, str, dict[str, Any]]] = {
    **devices.CATALOG,
    **timepacks.CATALOG,
    **work_tasks.CATALOG,
    **portal.CATALOG,
    **disputes.CATALOG,
    **requests_inbox.CATALOG,
    **portal_accounts.CATALOG,
    "payer_works": (
        "Кабинеты",
        "Работы к оплате для своей компании и других клиентов",
        {"payer_id": 1, "status": "outstanding", "scope": "all"},
    ),
    "list_audit": (ACCESS, "Журнал действий", {"limit": 25}),
    "global_search": ("Поиск", "Глобальный поиск с учётом прав", {"query": "POS"}),
    "list_attachments": (WORK, "Вложения чека", {"work_id": 1}),
    "add_attachment": (
        WORK,
        "Прикрепить файл до 5 МБ",
        {
            "work_id": 1,
            "name": "contract.pdf",
            "category": "contract",
            "content_base64": "JVBERi0xLjcKJSVFT0YK",
        },
    ),
    "download_attachment": (WORK, "Скачать вложение", {"work_id": 1, "id": 1}),
    "remove_attachment": (WORK, "Удалить вложение", {"work_id": 1, "id": 1}),
    "get_settings": (ACCESS, "Получить язык, валюту и версию настроек", {}),
    "save_settings": (
        ACCESS,
        "Изменить общий язык интерфейса или валюту без пересчёта сумм",
        {"version": 1, "language": "auto"},
    ),
    "list_companies": (
        COMPANY,
        "Компании и текущие долги",
        {"limit": 20, "with_totals": True},
    ),
    "save_company": (
        COMPANY,
        "Создать или обновить компанию",
        {"name": "Пример SRL", "rate_minor": 35000},
    ),
    "list_works": (
        WORK,
        "Работы по периоду и статусу",
        {"status": "outstanding", "with_totals": True},
    ),
    "get_work": (WORK, "Карточка чека", {"id": 1}),
    "save_work": (
        WORK,
        "Создать или обновить работу",
        {
            "client_id": 1,
            "payer_id": 2,
            "kind": "hourly",
            "title": "Настройка",
            "state": "planned",
            "work_date": "2026-02-10",
            "minutes": 90,
            "price_minor": 35000,
        },
    ),
    "cancel_work": (
        WORK,
        "Отменить чек с указанием причины",
        {"id": 1, "version": 1, "reason": "Повторное начисление"},
    ),
    "list_subscriptions": (
        LICENSE,
        "Подписки по клиентам и точкам",
        {"group_by_location": True, "with_totals": True},
    ),
    "save_subscription": (
        LICENSE,
        "Создать или изменить лицензию",
        {
            "title": "POS",
            "location": "Магазин 1",
            "client_id": 1,
            "quantity": 2,
            "price_minor": 20000,
            "start_date": "2026-01-01",
            "due_date": None,
            "active": False,
        },
    ),
    "license_overview": (
        LICENSE,
        "Состояние и прогноз на 3, 6 или 12 месяцев",
        {"months": 6},
    ),
    "license_history": (LICENSE, "История условий и тарифов", {"subscription_id": 1}),
    "list_payments": (PAYMENT, "История поступлений", {"with_totals": True}),
    "record_payment": (
        PAYMENT,
        "Внести полную или частичную оплату",
        {"work_id": 1, "version": 1, "amount_minor": 15000},
    ),
    "settle_works": (
        PAYMENT,
        "Погасить остатки выбранных чеков",
        {"items": [{"id": 1, "version": 1}, {"id": 2, "version": 1}]},
    ),
    "reverse_payment": (PAYMENT, "Отменить оплату", {"payment_id": 1}),
    "preview_allocation": (
        PAYMENT,
        "Предложить распределение перевода без записи",
        {"payer_id": 2, "amount_minor": 150000},
    ),
    "report": (REPORT, "Сводка, долги и поступления", {}),
    "compare_work": (
        REPORT,
        "Сравнить прямые работы и работу через посредников",
        PERIOD,
    ),
    "export_csv": (REPORT, "Выгрузить чеки CSV", PERIOD),
    "preview_statement": (STATEMENT, "Рассчитать сверку на дату", DATES),
    "issue_statement": (
        STATEMENT,
        "Сохранить проверенную версию акта",
        DATES | {"fingerprint": "0" * 64},
    ),
    "list_statements": (STATEMENT, "Архив актов сверки", {}),
    "set_statement_status": (
        STATEMENT,
        "Отметить отправку или ответ",
        {"id": 1, "version": 1, "status": "sent"},
    ),
    "statement_pdf": (
        STATEMENT,
        "Скачать акт в PDF на русском, румынском или английском",
        {"id": 1, "language": "ro"},
    ),
    "list_users": (ACCESS, "Пользователи и права", {}),
    "save_user": (
        ACCESS,
        "Создать или изменить учётную запись",
        {"login": "operator", "name": "Оператор", "permissions": ["companies.read"]},
    ),
    "set_user_token": (
        ACCESS,
        "Управление прежним персональным ключом",
        {"id": 2, "version": 1, "revoke": True},
    ),
}


class ErrorBody(BaseModel):
    detail: str


ERRORS: dict[int | str, dict[str, Any]] = {
    code: {"description": description, "model": ErrorBody}
    for code, description in {
        401: "Проверьте токен и срок действия",
        403: "Недостаточно прав",
        404: "Запись не найдена",
        409: "Изменились данные или нарушены условия операции",
        413: "Превышен размер запроса. Для вложений допустим файл до 5 МиБ.",
        422: "Ошибка в полях запроса",
        503: "База временно занята",
    }.items()
}


def metadata(name: str, description: str | None) -> dict[str, Any]:
    tag, summary, example = CATALOG[name]
    return {
        "tags": [tag],
        "summary": summary,
        "description": f"Требуемое право — `{auth.RULES[name]}`.\n\n{description or ''}",
        "responses": ERRORS,
        "openapi_extra": {
            "requestBody": {"content": {"application/json": {"example": example}}}
        },
    }


def swagger() -> HTMLResponse:
    return HTMLResponse("""<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>27G Freelance · Swagger UI</title>
<link rel="icon" href="/swagger/logo.svg">
<link rel="stylesheet" href="/swagger/swagger-ui.css">
<style>
body{margin:0;background:#f5f7fa}header{background:#142740;color:white;font:600 16px system-ui;display:flex;align-items:center;gap:12px;padding:14px max(24px,calc((100% - 1400px)/2))}header a{margin-left:auto;color:white;font-size:14px}
.swagger-ui .info{margin:26px 0 0}.swagger-ui .info .title{font-size:30px}
.swagger-ui .opblock.opblock-post{background:#f1f6ff;border-color:#abc1e7}
.swagger-ui .opblock.opblock-post .opblock-summary-method{background:#245bd6}
.swagger-ui .opblock.opblock-post .opblock-summary{border-color:#abc1e7}
</style></head>
<body><header><img width="34" height="34" src="/swagger/logo.svg" alt="">27G Freelance · API
<a href="/#connect">Перейти в панель</a></header>
<div id="swagger-ui"></div>
<script src="/swagger/swagger-ui-bundle.js"></script><script src="/swagger/init.js"></script>
</body></html>""")
