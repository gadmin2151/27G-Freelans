"""Localized A4 rendering of the saved, payer-facing reconciliation snapshot."""

import os
from datetime import date
from functools import cache
from io import BytesIO
from pathlib import Path
from threading import Lock
from xml.etree import ElementTree

from reportlab.graphics import renderPDF
from reportlab.graphics.shapes import Drawing
from reportlab.graphics.svgpath import SvgPath
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.textsplit import wordSplit
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase.pdfmetrics import registerFont, stringWidth
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from .db import Problem
from .statements import Snapshot, StatementRecord

FONT = "DejaVuSans"
BOLD = "DejaVuSans-Bold"
INK = "#142740"
MUTED = "#576B80"
TEAL = "#075361"
LINE = "#DBE5E9"
LEFT = 36
RIGHT = A4[0] - LEFT
WIDTH = RIGHT - LEFT
RENDER = Lock()


@cache
def assets() -> Drawing:
    directory = Path(
        os.environ.get("WORKTASK_FONT_DIR", "/usr/share/fonts/truetype/dejavu")
    )
    web = Path(__file__).resolve().parent.parent / "web"
    logo = web / "src" / "logo.svg"
    if not logo.exists():
        logo = web / "dist" / "swagger" / "logo.svg"
    if not logo.exists() or not all(
        (directory / (name + ".ttf")).exists() for name in (FONT, BOLD)
    ):
        raise Problem("Не найдены шрифты или логотип для формирования PDF", 503)
    for name in (FONT, BOLD):
        registerFont(TTFont(name, str(directory / (name + ".ttf"))))
    # The brand asset contains only filled SVG paths in a square viewBox.
    svg = ElementTree.parse(logo).getroot()
    scale = 30 / float(svg.attrib["width"])
    drawing = Drawing(30, 30)
    drawing.translate(0, 30)
    drawing.scale(scale, -scale)
    for node in svg.findall("{http://www.w3.org/2000/svg}path"):
        drawing.add(
            SvgPath(
                node.attrib["d"],
                fillColor=HexColor(node.attrib["fill"]),
                strokeColor=None,
            )
        )
    return drawing


def wrap(value: str, width: float, font: str, size: int) -> list[str]:
    # Canvas receives literal text, never rich-text markup from users.
    cleaned = "".join(c if c.isprintable() else " " for c in value)
    result: list[str] = []
    for line in simpleSplit(cleaned, font, size, width):
        if stringWidth(line, font, size) > width:
            result.extend(part for _, part in wordSplit(line, [width], font, size))
        else:
            result.append(line)
    return result


class StatementPage:
    def __init__(
        self, pdf: Canvas, statement: StatementRecord, snapshot: Snapshot, language: str
    ):
        self.pdf = pdf
        self.item = statement
        self.data = snapshot
        self.language = language

    def label(self, ru: str, ro: str, en: str) -> str:
        if self.language == "en":
            return en
        return ro if self.language == "ro" else ru

    def amount(self, value: int) -> str:
        units, cents = divmod(abs(value), 100)
        sign = "−" if value < 0 else ""
        if self.language == "en":
            return f"{sign}{units:,}.{cents:02d}"
        grouped = f"{units:,}".replace(",", " ")
        return f"{sign}{grouped},{cents:02d}"

    def day(self, value: date) -> str:
        return value.strftime("%d/%m/%Y" if self.language == "en" else "%d.%m.%Y")

    def text(
        self,
        x: float,
        y: float,
        value: str,
        *,
        font: str = FONT,
        size: int = 9,
        color: str = INK,
        right: bool = False,
        width: float = WIDTH,
    ) -> None:
        self.pdf.setFillColor(color)
        self.pdf.setFont(
            font, size * min(1, width / max(1, stringWidth(value, font, size)))
        )
        if right:
            self.pdf.drawRightString(x, y, value)
        else:
            self.pdf.drawString(x, y, value)

    def header(self, first: bool) -> float:
        pdf = self.pdf
        item = self.item
        pdf.setStrokeColor(LINE)
        pdf.setLineWidth(0.6)
        renderPDF.draw(assets(), pdf, LEFT, 776)
        self.text(LEFT + 39, 787, "27G Freelance", font=BOLD, color=TEAL, size=12)
        revision = self.label("Версия", "Versiunea", "Version")
        self.text(
            RIGHT,
            795,
            f"№ {item.id:05}   /   {revision} {item.revision}",
            font=BOLD,
            right=True,
        )
        self.text(RIGHT, 780, self.day(item.issued_date), color=MUTED, right=True)
        pdf.line(LEFT, 46, RIGHT, 46)
        self.text(LEFT, 30, f"27G Freelance   /   № {item.id:05}", color=MUTED, size=8)
        self.text(
            RIGHT,
            30,
            self.label("Стр.", "Pag.", "Page") + f" {pdf.getPageNumber()}",
            right=True,
            size=8,
            color=MUTED,
        )
        title = self.label(
            "Акт сверки взаиморасчётов",
            "Act de verificare a decontărilor reciproce",
            "Reconciliation statement",
        )
        self.text(LEFT, 738, title, size=20, font=BOLD)
        self.text(
            LEFT,
            716,
            f"{self.day(item.from_date)} – {self.day(item.to_date)}   /   {self.data.currency}",
            size=10,
            color=MUTED,
        )
        self.text(LEFT, 686, self.label("Плательщик", "Plătitor", "Payer"), color=MUTED)
        y = 686.0
        for line in wrap(self.data.payer, WIDTH - 77, BOLD, 11):
            self.text(LEFT + 77, y, line, font=BOLD, size=11)
            y -= 15
        if first:
            y = self.summary(y - 5)
        return y - 10

    def summary(self, y: float) -> float:
        self.pdf.setFillColor("#EDF5F6")
        self.pdf.roundRect(LEFT, y - 51, WIDTH, 51, 5, stroke=0, fill=1)
        metrics = [
            (
                self.label("На начало", "Sold inițial", "Opening balance"),
                self.data.opening_minor,
            ),
            (self.label("Начислено", "Facturat", "Billed"), self.data.billed_minor),
            (self.label("Поступило", "Încasat", "Received"), self.data.received_minor),
            (
                self.label("На конец", "Sold final", "Closing balance"),
                self.data.closing_minor,
            ),
        ]
        for i, (title, value) in enumerate(metrics):
            x = LEFT + 12 + i * WIDTH / 4
            self.text(x, y - 17, title, size=8, color=MUTED)
            self.text(
                x,
                y - 36,
                self.amount(value),
                size=12,
                font=BOLD,
                color=TEAL,
                width=WIDTH / 4 - 17,
            )
        y -= 64
        if self.data.incomplete_history:
            warning = self.label(
                "Некоторые отменённые платежи не удалось восстановить по датам. Проверьте остатки.",
                "Unele plăți anulate nu au putut fi reconstituite după dată. Verificați soldurile.",
                "Some reversed payments could not be matched to their dates. Check the balances.",
            )
            self.text(LEFT, y - 7, warning, size=8, color="#8A5500")
            y -= 19
        return y

    def table(self, y: float) -> float:
        self.pdf.setFillColor(TEAL)
        self.pdf.rect(LEFT, y - 23, WIDTH, 23, stroke=0, fill=1)
        for x, value, right in (
            (LEFT + 7, self.label("Дата", "Data", "Date"), False),
            (
                LEFT + 69,
                self.label(
                    "Клиент и операция",
                    "Beneficiar și operațiune",
                    "Client and transaction",
                ),
                False,
            ),
            (RIGHT - 165, self.label("Начислено", "Facturat", "Billed"), True),
            (RIGHT - 86, self.label("Поступило", "Încasat", "Received"), True),
            (RIGHT - 7, self.label("Остаток", "Sold", "Balance"), True),
        ):
            self.text(x, y - 15, value, font=BOLD, color="#FFFFFF", size=8, right=right)
        return y - 23

    def draw(self) -> None:
        item = self.data
        y = self.table(self.header(True))
        balance = item.opening_minor
        if not item.entries:
            self.text(
                LEFT + 7,
                y - 19,
                self.label(
                    "За период нет операций",
                    "Fără operațiuni în această perioadă",
                    "No transactions for this period",
                ),
                color=MUTED,
            )
            y -= 32
        for entry in item.entries:
            if entry.billed_minor < 0:
                action = self.label(
                    "Отмена чека", "Anulare serviciu", "Invoice cancellation"
                )
            elif entry.payment_id:
                action = (
                    self.label("Оплата", "Plată", "Payment")
                    if entry.received_minor > 0
                    else self.label(
                        "Отмена оплаты", "Anulare plată", "Payment reversal"
                    )
                )
            else:
                action = (
                    self.label("Подписка", "Abonament", "Subscription")
                    if entry.kind == "monthly"
                    else self.label("Работа", "Serviciu", "Work")
                )
            names = wrap(entry.client, 208, BOLD, 8)
            titles = wrap(f"{action} · #{entry.work_id} · {entry.title}", 208, FONT, 8)
            height = 14 + 11 * (len(names) + len(titles))
            if y - height < 58:
                self.pdf.showPage()
                y = self.table(self.header(False))
            self.text(LEFT + 7, y - 15, self.day(entry.event_date), size=8)
            for n, line in enumerate(names + titles):
                bold = n < len(names)
                self.text(
                    LEFT + 69,
                    y - 15 - 11 * n,
                    line,
                    font=BOLD if bold else FONT,
                    size=8,
                    color=INK if bold else MUTED,
                )
            balance += entry.billed_minor - entry.received_minor
            for x, value in (
                (RIGHT - 165, entry.billed_minor),
                (RIGHT - 86, entry.received_minor),
                (RIGHT - 7, balance),
            ):
                label = self.amount(value) if value or x == RIGHT - 7 else "—"
                self.text(x, y - 15, label, right=True, size=8, width=73)
            y -= height
            self.pdf.line(LEFT, y, RIGHT, y)
        if y < 159:
            self.pdf.showPage()
            y = self.header(False)
        self.text(
            LEFT,
            y - 24,
            self.label("К оплате", "Spre plată", "Amount due"),
            font=BOLD,
            size=12,
        )
        self.text(
            RIGHT,
            y - 24,
            f"{self.amount(item.closing_minor)} {item.currency}",
            font=BOLD,
            right=True,
            size=13,
            color=TEAL,
        )
        for x, role in (
            (LEFT, self.label("Исполнитель", "Prestator", "Service provider")),
            (RIGHT - 212, self.label("Плательщик", "Plătitor", "Payer")),
        ):
            self.pdf.line(x, y - 80, x + 212, y - 80)
            self.text(x, y - 94, role, size=8, color=MUTED)


def render(statement: StatementRecord, snapshot: Snapshot, language: str) -> bytes:
    # ReportLab's registered TrueType font subsets must not be shared by
    # concurrently active documents. Serialize only the rendering step.
    with RENDER:
        assets()
        output = BytesIO()
        pdf = Canvas(output, pagesize=A4, invariant=True, pageCompression=True)
        page = StatementPage(pdf, statement, snapshot, language)
        pdf.setTitle(
            f"27G Freelance / {statement.id:05} / {page.day(statement.to_date)}"
        )
        pdf.setAuthor("27G Freelance")
        page.draw()
        pdf.save()
        return output.getvalue()
