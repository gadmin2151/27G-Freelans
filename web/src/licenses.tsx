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
};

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
					{stat("active", "Активных лицензий", result.active)}
					{stat("30", "Истекают за 30 дней", result.expiring_30_days)}
					{stat("planned", "Запланировано", result.planned)}
					{stat("paused", "На паузе", result.paused)}
					{stat("ended", "Завершено", result.ended)}
					<div className="license-stat">
						Активные в месяц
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
					Прогноз начислений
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
								{n} мес.
							</button>
						))}
					</div>
				)}
				{result && (
					<strong>
						{money(result.forecast_minor)} {currency} за {months} мес.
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
									{monthLabel(f.month)} · {f.quantity} шт.
									<strong>
										{money(f.amount_minor)} {currency}
									</strong>
								</div>
							))}
						</div>
						<p className="hint">
							Прогноз с начала следующего месяца по текущим тарифам и срокам. Не
							входит в долг и поступления.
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
	return due ? `Оплата до ${Number(due.slice(8))}-го` : "Без срока оплаты";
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
		<Dialog title="История условий" close={close}>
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
									<th>Изменено</th>
									<th>Условия</th>
									<th className="right">В месяц</th>
								</tr>
							</thead>
							<tbody>
								{result.items.map((row) => (
									<tr key={row.version}>
										<td>
											{row.changed_date
												? fullDate(row.changed_date)
												: "До обновления"}
											<small>{row.location}</small>
										</td>
										<td>
											{row.active ? "Включено" : "На паузе"}
											<small>
												{row.end_date
													? `по ${fullDate(row.end_date)}`
													: "без срока"}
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
	const expiring =
		s.status === "active" && s.days_left !== null && s.days_left <= 30;
	const color = expiring
		? "waiting"
		: s.status === "active"
			? "paid"
			: "planned";
	return (
		<tr>
			<td>
				<strong>{s.title}</strong>
				<small>
					с {fullDate(s.start_date)}
					{s.end_date && ` по ${fullDate(s.end_date)}`}
				</small>
			</td>
			<td className="license-payer">{s.payer}</td>
			<td className="amount">
				{money(s.monthly_minor)} {currency}
				<small>
					{s.quantity} × {money(s.price_minor)}
				</small>
			</td>
			<td>
				<span className={`status ${color}`}>
					<i />
					{expiring
						? s.days_left === 0
							? "До конца дня"
							: `Осталось ${s.days_left} дн.`
						: labels[s.status]}
				</span>
				<small>{deadline(s.due_date)}</small>
			</td>
			<td className="license-bill">
				{s.next_billing_date
					? fullDate(s.next_billing_date)
					: "Не запланирован"}
			</td>
			<td>
				<div className="actions">
					{can("works.read") && (
						<button
							className="link"
							type="button"
							onClick={() => go("works", { subscription_id: s.id }, true)}
						>
							Чеки
						</button>
					)}
					<button
						className="icon"
						type="button"
						title="История тарифов и сроков"
						aria-label={`История условий ${s.title}`}
						onClick={() => setHistory(true)}
					>
						<History />
					</button>
					{can("subscriptions.write") && (
						<button
							type="button"
							className="icon"
							aria-label={`Изменить ${s.title}`}
							title="Изменить, продлить или приостановить"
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
							label="Подписка"
							total={`Лицензий · ${totals.quantity}`}
						/>
						<th>Плательщик</th>
						<TotalHeading
							label="В месяц"
							right
							total={`${money(totals.total_minor)} ${currency}`}
							hint="Сумма тарифов по всем подпискам с текущими фильтрами, включая приостановленные и завершённые"
						/>
						<th>Статус</th>
						<th>Следующий чек</th>
						<th>Действия</th>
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
