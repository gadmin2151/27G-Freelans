import {
	ArrowDownRight,
	ArrowRight,
	ArrowUpRight,
	Banknote,
	CalendarClock,
	ChevronDown,
	Clock3,
	type LucideIcon,
	ReceiptText,
	Repeat2,
	Wallet,
	WalletCards,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
	type Kind,
	type List,
	Loading,
	money,
	monthLabel,
	monthNumber,
	move,
	type Report,
	range,
	type Summary,
	shortMonths,
	useQuery,
	useStore,
	type Work,
} from "./core";
import { locale } from "./i18n";
import { invoiceUnit, t } from "./reportMessages";
import { WorkTable } from "./worklist";

type Point = { key: string; total_minor: number; paid_minor: number };

function Metric(c: {
	title: string;
	icon: LucideIcon;
	color?: string;
	amount: string | number;
	minutes?: number;
	hint: ReactNode;
	action: () => void;
}) {
	const { currency } = useStore().session;
	return (
		<button type="button" className="panel metric" onClick={c.action}>
			<span className="metric-label">
				<span className={c.color ? `tint ${c.color}` : "tint"}>
					<c.icon size={18} strokeWidth={1.9} />
				</span>
				{c.title}
			</span>
			<span className="metric-value">
				{c.amount}{" "}
				{c.minutes !== undefined ? (
					<>
						<small>{t("ч")}</small>
						{c.minutes > 0 ? (
							<>
								{" "}
								{c.minutes} <small>{t("мин")}</small>
							</>
						) : null}
					</>
				) : (
					<small>{currency}</small>
				)}
			</span>
			<span className="metric-hint">{c.hint}</span>
		</button>
	);
}

function Metrics({ totals, previous }: { totals: Summary; previous?: Point }) {
	const {
		go,
		session: { currency },
	} = useStore();
	const change = previous?.total_minor
		? (totals.total_minor / previous.total_minor - 1) * 100
		: null;
	const paid = totals.total_minor
		? Math.round((totals.paid_minor / totals.total_minor) * 100)
		: 0;
	const cards = [
		{
			title: t("Начислено"),
			icon: ReceiptText,
			amount: money(totals.total_minor),
			hint:
				change !== null ? (
					<>
						<span className={change >= 0 ? "positive" : "negative"}>
							{change >= 0 ? (
								<ArrowUpRight size={14} />
							) : (
								<ArrowDownRight size={14} />
							)}
							{Math.abs(change).toLocaleString(locale, {
								maximumFractionDigits: 1,
							})}
							%
						</span>{" "}
						{t("к прошлому месяцу")}
					</>
				) : (
					t("За выбранный месяц")
				),
			action: () => go("works", { state: "done" }),
		},
		{
			title: t("Оплачено"),
			icon: Wallet,
			amount: money(totals.paid_minor),
			hint: totals.total_minor ? (
				<>
					<b className="positive">{paid}%</b> {t("от начислений")}
				</>
			) : (
				t("По чекам за месяц")
			),
			action: () => go("reports"),
		},
		{
			title: t("К получению"),
			icon: Banknote,
			amount: money(totals.outstanding_minor),
			hint: totals.overdue_count ? (
				<>
					<b className="negative">
						{money(totals.overdue_minor)} {currency}
					</b>{" "}
					{t("просрочено")}
				</>
			) : (
				t("Нет просроченных оплат")
			),
			action: () => go("works", { status: "outstanding" }),
		},
		{
			title: t("Отработано"),
			icon: Clock3,
			amount: Math.floor(totals.minutes / 60),
			minutes: totals.minutes % 60,
			hint: (
				<>
					{totals.count} {invoiceUnit(totals.count)} {t("за месяц")}
				</>
			),
			action: () => go("reports"),
		},
	];
	return (
		<section
			className="metrics"
			aria-label={t("Показатели за выбранный месяц")}
		>
			{cards.map((c) => (
				<Metric key={c.title} {...c} />
			))}
		</section>
	);
}
function Receivables({ report }: { report: Report }) {
	const {
		go,
		session: { currency },
	} = useStore();
	const { totals, aging } = report;
	const licenses = report.kinds.find((row) => row.key === "monthly");
	const cards = [
		{
			label: t("Общий долг"),
			icon: WalletCards,
			color: "gold",
			status: "outstanding",
			amount: totals.outstanding_minor,
			count: totals.open_count,
		},
		{
			label: t("Просрочено"),
			icon: CalendarClock,
			color: totals.overdue_count ? "red" : "slate",
			status: "overdue",
			amount: totals.overdue_minor,
			count: totals.overdue_count,
		},
	];
	return (
		<section
			className="receivables"
			aria-label={t("Задолженность за всё время")}
		>
			{cards.map((card) => (
				<Metric
					key={card.status}
					title={card.label}
					icon={card.icon}
					color={card.color}
					amount={money(card.amount)}
					hint={`${t("За всё время")} · ${card.count} ${invoiceUnit(card.count)}`}
					action={() => go("works", { status: card.status }, true)}
				/>
			))}
			<Metric
				title={t("Долг по лицензиям")}
				icon={Repeat2}
				color="plum"
				amount={money(licenses?.outstanding_minor ?? 0)}
				hint={
					<>
						{t("За всё время")}
						{licenses?.overdue_minor ? (
							<b className="negative">
								{money(licenses.overdue_minor)} {currency} {t("просрочено")}
							</b>
						) : (
							` · ${t("без просрочки")}`
						)}
					</>
				}
				action={() =>
					go("works", { status: "outstanding", kind: "monthly" }, true)
				}
			/>
			<div className="panel debtors">
				<div className="section-head">
					<h2>{t("Кто должен")}</h2>
					<button
						type="button"
						className="link"
						onClick={() => go("reports", {}, true)}
					>
						{t("Все плательщики")} <ArrowRight size={16} />
					</button>
				</div>
				{aging.length === 0 && <p>{t("Неоплаченных чеков нет")}</p>}
				{aging.slice(0, 3).map((row) => (
					<button
						key={row.payer_id}
						type="button"
						className="debtor-row"
						onClick={() =>
							go(
								"works",
								{ status: "outstanding", payer_id: row.payer_id },
								true,
							)
						}
					>
						<span title={row.payer}>{row.payer}</span>
						<strong>
							{money(row.outstanding_minor)} {currency}
						</strong>
					</button>
				))}
			</div>
		</section>
	);
}

function curve(points: number[][]) {
	return points
		.map(([x, y], i) => {
			if (!i) return `M${x},${y}`;
			const [px, py] = points[i - 1];
			const before = points[i - 2]?.[1] ?? py,
				after = points[i + 1]?.[1] ?? y;
			const ease = (a: number, b: number) =>
				a * b <= 0
					? 0
					: Math.sign(b) *
						Math.min(Math.abs((a + b) / 6), Math.abs(a) / 2, Math.abs(b) / 2);
			return (
				"C" +
				(px + (x - px) / 3) +
				"," +
				(py + ease(py - before, y - py)) +
				" " +
				(x - (x - px) / 3) +
				"," +
				(y - ease(y - py, after - y)) +
				" " +
				x +
				"," +
				y
			);
		})
		.join(" ");
}

function Graph({ points }: { points: Point[] }) {
	const { currency } = useStore().session;
	const ref = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(560);
	const [hover, setHover] = useState<number>();
	useEffect(() => {
		const observer = new ResizeObserver(([entry]) =>
			setWidth(Math.max(220, entry.contentRect.width)),
		);
		if (ref.current) observer.observe(ref.current);
		return () => observer.disconnect();
	}, []);
	const empty = !points.some((point) => point.total_minor);
	const compact = new Intl.NumberFormat(locale, {
		notation: "compact",
		maximumFractionDigits: 2,
	});
	const tick = (v: number) =>
		v >= 10000000 || (v >= 100000 && width < 420)
			? compact.format(v / 100)
			: money(v);
	const max = Math.max(100, ...points.map((p) => p.total_minor));
	const exp = 10 ** Math.floor(Math.log10(max / 4));
	const step =
		([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * exp * 4 >= max) ??
			10) * exp;
	const labels = [0, 1, 2, 3, 4].map((i) => tick(step * i));
	// Localized compact amounts can include a longer suffix, e.g. "100 млрд".
	const axis = empty
		? 20
		: Math.max(60, ...labels.map((label) => 12 + label.length * 8));
	const dx = (width - axis - 17) / (points.length - 1);
	const x = (i: number) => axis + dx * i;
	const y = (v: number) => 12 + 184 * (1 - v / (step * 4));
	const line = (field: "paid_minor" | "total_minor", color: string) => {
		const pts = points.map((p, i) => [x(i), y(p[field])]);
		const d = curve(pts);
		return (
			<g key={field}>
				<defs>
					<linearGradient id={field} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stopColor={color} stopOpacity=".1" />
						<stop offset="100%" stopColor={color} stopOpacity="0" />
					</linearGradient>
				</defs>
				<path
					d={`${d} L${x(points.length - 1)} 196 L${axis} 196 Z`}
					fill={`url(#${field})`}
				/>
				<path
					d={d}
					className="trend-line"
					pathLength={1}
					stroke={color}
					strokeWidth="2.5"
					fill="none"
					strokeLinecap="round"
				/>
				{pts.map(([cx, cy], i) => (
					<circle
						key={points[i].key}
						cx={cx}
						cy={cy}
						r={i === hover ? 5 : 3.2}
						stroke={color}
						strokeWidth="2"
						fill="white"
					/>
				))}
			</g>
		);
	};
	return (
		<div className="plot" ref={ref}>
			<svg
				width="100%"
				height="230"
				viewBox={`0 0 ${width} 230`}
				role="img"
				aria-label={t("Начислено и оплачено по месяцам")}
			>
				<title>{t("Начисления и оплаты, {currency}", { currency })}</title>
				{labels.map((label, i) => (
					<g key={label}>
						<line
							x1={axis}
							x2={width - 17}
							y1={y(step * i)}
							y2={y(step * i)}
							stroke="var(--line)"
							strokeDasharray={i ? "4 4" : undefined}
						/>
						{(!empty || i === 0) && (
							<text x={axis - 11} y={y(step * i) + 4} textAnchor="end">
								{label}
							</text>
						)}
					</g>
				))}
				{hover !== undefined && points[hover] && (
					<line
						x1={x(hover)}
						x2={x(hover)}
						y1={12}
						y2={196}
						stroke="var(--border)"
						strokeDasharray="4 3"
					/>
				)}
				{empty ? (
					<line
						x1={axis}
						x2={width - 17}
						y1={196}
						y2={196}
						stroke="var(--border)"
					/>
				) : (
					<>
						{line("total_minor", "var(--coral)")}
						{line("paid_minor", "var(--plum)")}
					</>
				)}
				{points.map((p, i) => (
					<g key={p.key}>
						{(dx > 31 || i % 2 === 1) && (
							<text x={x(i)} y={223} textAnchor="middle">
								{shortMonths[monthNumber(p.key)]}
							</text>
						)}
						{!empty && (
							<rect
								x={x(i) - dx / 2}
								width={dx}
								height={228}
								fill="transparent"
								onPointerEnter={() => setHover(i)}
								onPointerLeave={() => setHover(undefined)}
							>
								<title>
									{`${monthLabel(p.key)} · ${money(p.total_minor)} / ${money(p.paid_minor)} ${currency}`}
								</title>
							</rect>
						)}
					</g>
				))}
			</svg>
			{empty && (
				<div className="plot-empty">
					<strong>{t("За этот период начислений нет")}</strong>
					<span>{t("Выберите другой период или завершите работу.")}</span>
				</div>
			)}
			{hover !== undefined && points[hover] && (
				<div
					className="tooltip"
					style={{ left: Math.max(0, Math.min(width - 200, x(hover) - 90)) }}
				>
					<strong>{monthLabel(points[hover].key)}</strong>
					<span>
						{t("Начислено")} <b>{money(points[hover].total_minor)}</b>
					</span>
					<span>
						{t("Оплачено")} <b>{money(points[hover].paid_minor)}</b>
					</span>
				</div>
			)}
		</div>
	);
}
const categories = [
	{ name: "Почасовые", key: "hourly", color: "var(--coral)" },
	{ name: "Фиксированные", key: "fixed", color: "var(--plum)" },
	{ name: "Подписки", key: "monthly", color: "var(--amber)" },
] as const satisfies readonly { name: string; key: Kind; color: string }[];
function Breakdown({ report }: { report: Report }) {
	const {
		go,
		session: { currency },
	} = useStore();
	const total = report.totals.total_minor;
	const parts = categories.map((c) => ({
		...c,
		name: t(c.name),
		value: report.kinds.find((k) => k.key === c.key)?.total_minor ?? 0,
	}));
	const radius = 70;
	const circumference = Math.PI * 2 * radius;
	const gap = report.kinds.length > 1 ? 4 : 0;
	return (
		<section className="panel breakdown">
			<h2>{t("По типам работ")}</h2>
			<div className="distribution">
				<div className="ring">
					<svg
						viewBox="0 0 170 170"
						role="img"
						aria-label={t("Распределение начислений по типам работ")}
					>
						<title>{t("Начисления по типам")}</title>
						{!total && (
							<circle
								cx={85}
								cy={85}
								r={radius}
								fill="none"
								strokeWidth={18}
								stroke="var(--line)"
							/>
						)}
						{total > 0 &&
							parts.map((part, i) => {
								const start =
									parts.slice(0, i).reduce((a, b) => a + b.value, 0) / total;
								const length = (part.value / total) * circumference;
								return part.value > 0 ? (
									<circle
										key={part.key}
										cx={85}
										cy={85}
										r={radius}
										fill="none"
										stroke={part.color}
										strokeWidth={18}
										strokeDasharray={`${Math.max(0.1, length - gap)} ${circumference}`}
										transform={`rotate(${start * 360 - 90} 85 85)`}
									>
										<title>
											{`${part.name} · ${money(part.value)} ${currency}`}
										</title>
									</circle>
								) : null;
							})}
					</svg>
					<div>
						<strong>{report.totals.count}</strong>
						{invoiceUnit(report.totals.count)}
					</div>
				</div>
				<div className="legend">
					{parts.map((p) => (
						<button
							key={p.key}
							type="button"
							onClick={() => go("works", { kind: p.key, state: "done" })}
						>
							<i className="dot" style={{ background: p.color }} />
							{p.name}
							<strong>
								{money(p.value)} <span>{currency}</span>
							</strong>
							<span>{total ? Math.round((p.value / total) * 100) : 0}%</span>
						</button>
					))}
				</div>
			</div>
		</section>
	);
}

export function Overview() {
	const { month, go } = useStore();
	const [length, setLength] = useState(6);
	const report = useQuery<Report>("report", range(month));
	const history = useQuery<Report>("report");
	const recent = useQuery<List<Work>>("list_works", {
		...range(month),
		state: "done",
		limit: 6,
	});
	if (!report.result) return <Loading error={report.error} />;
	const points = Array.from({ length }, (_, i) => {
		const key = move(month, 1 - length + i);
		const v = history.result?.months.find((v) => v.key === key);
		return {
			key,
			total_minor: v?.total_minor ?? 0,
			paid_minor: v?.paid_minor ?? 0,
		};
	});
	return (
		<>
			<Metrics totals={report.result.totals} previous={points.at(-2)} />
			{history.result ? (
				<Receivables report={history.result} />
			) : (
				<div className="panel receivables-loading">
					<Loading error={history.error} />
				</div>
			)}
			<div className="charts">
				<section className="panel trend">
					<div className="section-head">
						<h2>{t("Динамика доходов")}</h2>
						<div className="period-select">
							<select
								aria-label={t("Глубина графика")}
								value={length}
								onChange={(e) => setLength(Number(e.target.value))}
							>
								{[3, 6, 12].map((n) => (
									<option key={n} value={n}>
										{n} {t(n === 3 ? "месяца" : "месяцев")}
									</option>
								))}
							</select>
							<ChevronDown size={15} />
						</div>
					</div>
					<div className="chart-key">
						<span>
							<i className="dot" style={{ background: "var(--coral)" }} />
							{t("Начислено")}
						</span>
						<span>
							<i className="dot" style={{ background: "var(--plum)" }} />
							{t("Оплачено")}
						</span>
					</div>
					{!history.result ? (
						<Loading error={history.error} />
					) : (
						<Graph points={points} />
					)}
				</section>
				<Breakdown report={report.result} />
			</div>
			<section className="panel latest">
				<div className="section-head">
					<h2>{t("Последние работы")}</h2>
					<button type="button" className="link" onClick={() => go("works")}>
						{t("Все работы")} <ArrowRight size={17} />
					</button>
				</div>
				{recent.result ? (
					<WorkTable items={recent.result.items} compact />
				) : (
					<Loading error={recent.error} />
				)}
			</section>
		</>
	);
}
