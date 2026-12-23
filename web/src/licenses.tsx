import {
	ChevronDown,
	ChevronUp,
	History,
	MapPin,
	SquarePen,
} from "lucide-react";
import { Fragment, useState } from "react";
import {
	type ColumnTotals,
	CompanyName,
	Dialog,
	fullDate,
	type List,
	Loading,
	money,
	monthLabel,
	Pager,
	type Subscription,
	useQuery,
	useStore,
} from "./core";
import { TotalHeading } from "./totals";
import { t } from "./workMessages";
import "./licenses.css";

interface Overview {
	active: number;
	planned: number;
	paused: number;
	ended: number;
	expiring_30_days: number;
	monthly_minor: number;
	forecast_minor: number;
	forecast: Array<{ month: string; quantity: number; amount_minor: number }>;
}

const labels = {
	active: "Действует",
	planned: "Запланирована",
	paused: "На паузе",
	ended: "Завершена",
} as const;

export function LicenseSummary({
	company,
	search,
	filter,
	onFilter,
}: {
	company?: number;
	search: string;
	filter: string;
	onFilter: (value: string) => void;
}) {
	const { currency } = useStore().session;
	const [months, setMonths] = useState(3);
	const [expanded, setExpanded] = useState(false);
	const { result, error } = useQuery<Overview>("license_overview", {
		company_id: company,
		search,
		months,
	});
	function stat(key: string, label: string, count: number) {
		return (
			<button
				type="button"
				className="license-stat"
				aria-pressed={filter === key}
				onClick={() => onFilter(filter === key ? "" : key)}
			>
				{label}
				<strong>{count}</strong>
			</button>
		);
	}
	return (
		<div className="license-summary">
			{result && (
				<div className="license-counts">
					{stat("active", t("Активных лицензий"), result.active)}
					{stat("30", t("Истекают за 30 дней"), result.expiring_30_days)}
					{stat("planned", t("Запланировано"), result.planned)}
					{stat("paused", t("На паузе"), result.paused)}
					{stat("ended", t("Завершено"), result.ended)}
					<div className="license-stat">
						{t("Активные в месяц")}
						<strong>
							{money(result.monthly_minor)} {currency}
						</strong>
					</div>
				</div>
			)}
			<div className="license-forecast-toggle">
				<button
					type="button"
					className="link"
					onClick={() => setExpanded(!expanded)}
					aria-expanded={expanded}
				>
					{expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
					{t("Прогноз начислений")}
				</button>
				{expanded && (
					<div className="segments">
						{[3, 6, 12].map((n) => (
							<button
								type="button"
								key={n}
								aria-pressed={months === n}
								onClick={() => setMonths(n)}
							>
								{t("{months} мес.", { months: n })}
							</button>
						))}
					</div>
				)}
				{result && (
					<strong>
						{money(result.forecast_minor)} {currency}{" "}
						{t("за {months} мес.", { months })}
					</strong>
				)}
			</div>
			{!result ? (
				<Loading error={error} />
			) : (
				expanded && (
					<>
						<div className="license-forecast">
							{result.forecast.map((f) => (
								<div key={f.month}>
									{monthLabel(f.month)} ·{" "}
									{t("{count} шт.", { count: f.quantity })}
									<strong>
										{money(f.amount_minor)} {currency}
									</strong>
								</div>
							))}
						</div>
						<p className="hint">
							{t(
								"Прогноз с начала следующего месяца по текущим тарифам и срокам. Не входит в долг и поступления.",
							)}
						</p>
					</>
				)
			)}
		</div>
	);
}

type HistoryRow = Pick<
	Subscription,
	| "version"
	| "price_minor"
	| "quantity"
	| "location"
	| "active"
	| "end_date"
	| "due_date"
> & { changed_date: string | null };

function deadline(due: string | null) {
	return due
		? t("Оплата до {day}-го", { day: Number(due.slice(8)) })
		: t("Без срока оплаты");
}

function LicenseHistory({
	item,
	close,
}: {
	item: Subscription;
	close: () => void;
}) {
	const { currency } = useStore().session;
	const [offset, setOffset] = useState(0);
	const { result, error } = useQuery<List<HistoryRow>>("license_history", {
		subscription_id: item.id,
		offset,
		limit: 15,
	});
	return (
		<Dialog title={t("История условий")} close={close}>
			<div className="details license-caption">
				<strong>{item.title}</strong>
				<p className="hint">{item.client}</p>
			</div>
			{!result ? (
				<Loading error={error} />
			) : (
				<>
					<div className="scroll">
						<table>
							<thead>
								<tr>
									<th>{t("Изменено")}</th>
									<th>{t("Условия")}</th>
									<th className="right">{t("В месяц")}</th>
								</tr>
							</thead>
							<tbody>
								{result.items.map((row) => (
									<tr key={row.version}>
										<td>
											{row.changed_date
												? fullDate(row.changed_date)
												: t("До обновления")}
											<small>{row.location}</small>
										</td>
										<td>
											{row.active ? t("Включено") : t("На паузе")}
											<small>
												{row.end_date
													? t("по {date}", { date: fullDate(row.end_date) })
													: t("без срока")}
											</small>
											<small>{deadline(row.due_date)}</small>
										</td>
										<td className="amount">
											{money(row.quantity * row.price_minor)} {currency}
											<small>
												{row.quantity} × {money(row.price_minor)}
											</small>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<Pager data={result} onPage={setOffset} />
				</>
			)}
		</Dialog>
	);
}

function LicenseRow({ item: s }: { item: Subscription }) {
	const {
		can,
		open,
		go,
		session: { currency },
	} = useStore();
	const [history, setHistory] = useState(false);
	const days =
		s.status === "active" && s.days_left !== null && s.days_left <= 30
			? s.days_left
			: null;
	const color =
		days !== null ? "waiting" : s.status === "active" ? "paid" : "planned";
	return (
		<tr>
			<td>
				<strong>{s.title}</strong>
				<small>
					{t("с {date}", { date: fullDate(s.start_date) })}
					{s.end_date && ` ${t("по {date}", { date: fullDate(s.end_date) })}`}
				</small>
			</td>
			<td className="license-payer" data-label={t("Плательщик")}>
				{s.payer}
			</td>
			<td className="amount">
				{money(s.monthly_minor)} {currency}
				<small>
					{s.quantity} × {money(s.price_minor)}
				</small>
			</td>
			<td>
				<span className={`status ${color}`}>
					<i />
					{days !== null
						? days === 0
							? t("До конца дня")
							: days === 1
								? t("Осталось 1 дн.")
								: t("Осталось {days} дн.", { days })
						: t(labels[s.status])}
				</span>
				<small>{deadline(s.due_date)}</small>
			</td>
			<td className="license-bill" data-label={t("Далее")}>
				{s.next_billing_date
					? fullDate(s.next_billing_date)
					: t("Не запланирован")}
			</td>
			<td>
				<div className="actions">
					{can("works.read") && (
						<button
							className="link"
							type="button"
							onClick={() => go("works", { subscription_id: s.id }, true)}
						>
							{t("Чеки")}
						</button>
					)}
					<button
						className="icon"
						type="button"
						title={t("История тарифов и сроков")}
						aria-label={t("История условий {name}", { name: s.title })}
						onClick={() => setHistory(true)}
					>
						<History />
					</button>
					{can("subscriptions.write") && (
						<button
							type="button"
							className="icon"
							aria-label={t("Изменить {name}", { name: s.title })}
							title={t("Изменить, продлить или приостановить")}
							onClick={() => open({ type: "subscription", item: s })}
						>
							<SquarePen />
						</button>
					)}
				</div>
				{history && <LicenseHistory item={s} close={() => setHistory(false)} />}
			</td>
		</tr>
	);
}

export function LicenseTable({
	items,
	totals,
}: {
	items: Subscription[];
	totals: ColumnTotals;
}) {
	const { currency } = useStore().session;
	return (
		<div className="scroll">
			<table className="licenses with-totals">
				<thead>
					<tr>
						<TotalHeading
							label={t("Подписка")}
							total={t("Лицензий · {count}", { count: totals.quantity })}
						/>
						<th>{t("Плательщик")}</th>
						<TotalHeading
							label={t("В месяц")}
							right
							total={`${money(totals.total_minor)} ${currency}`}
							hint={t(
								"Сумма тарифов по всем подпискам с текущими фильтрами, включая приостановленные и завершённые",
							)}
						/>
						<th>{t("Статус")}</th>
						<th>{t("Следующий чек")}</th>
						<th>{t("Действия")}</th>
					</tr>
				</thead>
				<tbody>
					{items.map((s, i) => {
						const prev = items[i - 1];
						const group =
							prev?.client_id !== s.client_id || prev.location !== s.location;
						return (
							<Fragment key={s.id}>
								{group && (
									<tr className="license-group">
										<th colSpan={6}>
											<div className="actions">
												<CompanyName name={s.client} />
												{s.location && (
													<span className="license-location">
														<MapPin size={14} />
														{s.location}
													</span>
												)}
											</div>
										</th>
									</tr>
								)}
								<LicenseRow item={s} />
							</Fragment>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}
