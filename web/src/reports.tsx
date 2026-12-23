import { Download, FileCheck2, Printer } from "lucide-react";
import { useState } from "react";
import {
	type Aging,
	api,
	duration,
	Empty,
	type Filter,
	type Group,
	type Kind,
	kindNames,
	Loading,
	money,
	monthLabel,
	type Report,
	useMutation,
	useQuery,
	useStore,
} from "./core";
import { language } from "./i18n";
import { t } from "./reportMessages";
import { Statements } from "./statements";
import { CompanySelect } from "./worklist";

async function download(filters: Filter) {
	const options = { ...filters, language };
	let offset: number | null = 0;
	const chunks = ["\uFEFF"];
	do {
		const chunk: { csv: string; next_offset: number | null } = await api(
			"export_csv",
			{ ...options, offset },
		);
		chunks.push(chunk.csv);
		offset = chunk.next_offset;
	} while (offset !== null);
	const link = document.createElement("a");
	link.href = URL.createObjectURL(
		new Blob(chunks, { type: "text/csv;charset=utf-8" }),
	);
	link.download =
		"27G-Freelance-" +
		(filters.from_month ?? "all") +
		"-" +
		(filters.to_month ?? "") +
		".csv";
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
const groupNames = {
	months: "По месяцам",
	clients: "По клиентам",
	payers: "По плательщикам",
	kinds: "По типам",
	aging: "Сроки долга",
} as const;
type Grouping = keyof typeof groupNames;
const roleNames = {
	company_id: "В любой роли",
	client_id: "Клиент",
	payer_id: "Плательщик",
} as const;
type Role = keyof typeof roleNames;
function groupLabel(row: Group, group: Grouping) {
	return group === "months"
		? monthLabel(String(row.key))
		: group === "kinds"
			? kindNames[row.key as Kind]
			: row.name;
}

function ReportRow({ row, by }: { row: Group; by: Grouping }) {
	const { currency } = useStore().session;
	return (
		<tr>
			<td>
				{row.key === "total"
					? t("Всего, {currency}", { currency })
					: groupLabel(row, by)}
			</td>
			<td>{row.count}</td>
			<td>{duration(row.minutes)}</td>
			<td>{money(row.total_minor)}</td>
			<td>{money(row.paid_minor)}</td>
			<td>{money(row.outstanding_minor)}</td>
			<td>{money(row.overdue_minor)}</td>
			{by === "months" && <td>{money(row.cash_minor ?? 0)}</td>}
		</tr>
	);
}

function AgingTable({ items }: { items: Aging[] }) {
	const { currency } = useStore().session;
	const buckets = [
		"current_minor",
		"days_1_7_minor",
		"days_8_30_minor",
		"days_31_60_minor",
		"days_61_plus_minor",
		"outstanding_minor",
	] as const;
	if (!items.length) return <Empty>{t("Задолженности за период нет")}</Empty>;
	return (
		<div className="scroll">
			<table>
				<thead>
					<tr>
						<th>{t("Плательщик")}</th>
						<th>{t("Без просрочки")}</th>
						<th>{t("1–7 дней")}</th>
						<th>{t("8–30 дней")}</th>
						<th>{t("31–60 дней")}</th>
						<th>{t("61+ дней")}</th>
						<th>{t("Остаток")}</th>
					</tr>
				</thead>
				<tbody>
					{items.map((row) => (
						<tr key={row.payer_id}>
							<td>{row.payer}</td>
							{buckets.map((key) => (
								<td key={key}>{row[key] ? money(row[key]) : "—"}</td>
							))}
						</tr>
					))}
				</tbody>
				<tfoot>
					<tr>
						<td>{t("Всего, {currency}", { currency })}</td>
						{buckets.map((key) => (
							<td key={key}>
								{money(items.reduce((sum, row) => sum + row[key], 0))}
							</td>
						))}
					</tr>
				</tfoot>
			</table>
		</div>
	);
}

export function Reports() {
	const {
		month,
		nav,
		companies,
		can,
		session: { currency },
	} = useStore();
	const [period, setPeriod] = useState(nav.all ? "all" : "month");
	const [from, setFrom] = useState(month);
	const [to, setTo] = useState(month);
	const [role, setRole] = useState<Role>("company_id");
	const [company, setCompany] = useState(nav.filter.company_id);
	const [by, setBy] = useState<Grouping>("payers");
	const [statement, setStatement] = useState(false);
	const { busy, error, run } = useMutation();
	const filters: Filter = { [role]: company };
	if (period === "month") filters.from_month = filters.to_month = month;
	if (period === "year") {
		filters.from_month = `${month.slice(0, 4)}-01`;
		filters.to_month = `${month.slice(0, 4)}-12`;
	}
	if (period === "range") {
		filters.from_month = from;
		filters.to_month = to;
	}
	const data = useQuery<Report>("report", filters, !statement);
	if (statement)
		return (
			<Statements
				key={month}
				company={role === "client_id" ? undefined : company}
				fromMonth={filters.from_month ?? month}
				toMonth={filters.to_month ?? month}
				close={() => setStatement(false)}
			/>
		);
	const total = data.result?.totals;
	const rows = data.result?.[by === "aging" ? "payers" : by];
	const values = total
		? ([
				["Начислено", total.total_minor],
				["Оплачено по чекам", total.paid_minor],
				["К получению", total.outstanding_minor],
				["Просрочено", total.overdue_minor],
				["Поступило за период", total.cash_minor],
			] as const)
		: [];
	return (
		<section className="panel reports">
			<div className="tools">
				<select
					aria-label={t("За период")}
					value={period}
					onChange={(e) => setPeriod(e.target.value)}
				>
					<option value="month">{t("За месяц")}</option>
					<option value="year">
						{t("За {year} год", { year: month.slice(0, 4) })}
					</option>
					<option value="all">{t("Всё время")}</option>
					<option value="range">{t("Свой период")}</option>
				</select>
				{period === "range" && (
					<>
						<input
							type="month"
							aria-label={t("С месяца")}
							min="2000-01"
							max={to}
							value={from}
							onChange={(e) => setFrom(e.target.value)}
						/>
						<input
							type="month"
							aria-label={t("По месяц")}
							min={from}
							max="2099-12"
							value={to}
							onChange={(e) => setTo(e.target.value)}
						/>
					</>
				)}
				<CompanySelect
					value={company}
					set={setCompany}
					placeholder={t("Все компании")}
					archived
				/>
				<select
					aria-label={t("Роль компании")}
					value={role}
					onChange={(e) => setRole(e.target.value as Role)}
				>
					{Object.entries(roleNames).map(([key, name]) => (
						<option key={key} value={key}>
							{t(name)}
						</option>
					))}
				</select>
				<button
					type="button"
					className="secondary"
					onClick={() => setStatement(true)}
				>
					<FileCheck2 size={16} />
					{t("Акт сверки")}
				</button>
				{can("reports.export") && (
					<button
						type="button"
						className="secondary"
						disabled={busy || !total?.count}
						onClick={() => run(() => download(filters))}
					>
						<Download size={16} />
						{t(busy ? "Выгрузка…" : "Чеки CSV")}
					</button>
				)}
				<button
					type="button"
					className="icon"
					aria-label={t("Печать отчёта")}
					title={t("Печать или PDF")}
					onClick={() => window.print()}
				>
					<Printer />
				</button>
			</div>
			{error && <p className="error">{error}</p>}
			{!total || !rows ? (
				<Loading error={data.error} />
			) : (
				<>
					<div className="pad">
						<h2>
							{period === "all"
								? t("За всё время")
								: period === "month"
									? monthLabel(month)
									: period === "year"
										? t("{year} год", { year: month.slice(0, 4) })
										: `${monthLabel(from)} — ${monthLabel(to)}`}{" "}
							·{" "}
							{company
								? companies.find((c) => c.id === company)?.name +
									" (" +
									t(roleNames[role]).toLowerCase() +
									")"
								: t("Все компании")}
						</h2>
						<div className="report-metrics">
							{values.map(([key, n]) => (
								<div key={key}>
									{t(key)}
									<strong>
										{money(n)} {currency}
									</strong>
								</div>
							))}
						</div>
						<p className="hint">
							{t(
								"Начисления и остатки относятся к дате выполнения работы. Поступления учитываются по дате оплаты, включая платежи за старые чеки.",
							)}
						</p>
						<div className="segments">
							{(Object.keys(groupNames) as Grouping[]).map((key) => (
								<button
									type="button"
									key={key}
									aria-pressed={by === key}
									onClick={() => setBy(key)}
								>
									{t(groupNames[key])}
								</button>
							))}
						</div>
					</div>
					{by === "aging" && data.result ? (
						<AgingTable items={data.result.aging} />
					) : !rows.length ? (
						<Empty>{t("Нет выполненных работ за период")}</Empty>
					) : (
						<div className="scroll">
							<table>
								<thead>
									<tr>
										<th>{t(groupNames[by])}</th>
										<th>{t("Чеков")}</th>
										<th>{t("Время")}</th>
										<th>{t("Начислено")}</th>
										<th>{t("Оплачено")}</th>
										<th>{t("Остаток")}</th>
										<th>{t("Просрочено")}</th>
										{by === "months" && <th>{t("Поступило")}</th>}
									</tr>
								</thead>
								<tbody>
									{rows.map((r) => (
										<ReportRow key={r.key} row={r} by={by} />
									))}
								</tbody>
								<tfoot>
									<ReportRow row={{ key: "total", ...total }} by={by} />
								</tfoot>
							</table>
						</div>
					)}
				</>
			)}
		</section>
	);
}
