import {
	Check,
	ChevronRight,
	CircleDollarSign,
	ContactRound,
	FileBarChart,
	Plus,
	RotateCcw,
	Search,
	SquarePen,
} from "lucide-react";
import { useState } from "react";
import {
	type ColumnTotals,
	type Company,
	CompanyName,
	dateLabel,
	duration,
	Empty,
	type Filter,
	fullDate,
	type Kind,
	kindNames,
	Loading,
	money,
	Pager,
	type Payment,
	range,
	type Stage,
	type Subscription,
	stages,
	type TotalList,
	useMutation,
	useQuery,
	useSearch,
	useStore,
	type Work,
} from "./core";
import { dispute } from "./disputeMessages";
import { LicenseSummary, LicenseTable } from "./licenses";
import {
	payable,
	type Selection,
	SelectionBar,
	selectionLimit,
} from "./settlement";
import { TotalHeading } from "./totals";
import { t } from "./workMessages";
import "./staffDispute.css";

export function Status({
	work: w,
}: {
	work: Pick<Work, "state" | "paid_minor" | "total_minor" | "overdue"> & {
		disputed?: boolean;
	};
}) {
	if (w.disputed)
		return (
			<span className="status disputed">
				<i />
				{dispute("Оспорено")}
			</span>
		);
	const [color, label] =
		w.state !== "done"
			? [w.state, stages[w.state]]
			: w.paid_minor === w.total_minor
				? ["paid", t("Оплачено")]
				: w.overdue
					? ["late", t("Просрочено")]
					: w.paid_minor
						? ["partial", t("Частично")]
						: ["waiting", t("Ожидает")];
	return (
		<span className={`status ${color}`}>
			<i />
			{label}
		</span>
	);
}

export function WorkTable({
	items,
	compact = false,
	selection,
	totals,
	count,
}: {
	items: Work[];
	compact?: boolean;
	selection?: Selection;
	totals?: ColumnTotals;
	count?: number;
}) {
	const {
		open,
		can,
		session: { currency },
	} = useStore();
	if (!items.length)
		return (
			<Empty>
				{t("Нет работ за выбранный период")}
				{can("works.write") && (
					<button
						className="link"
						type="button"
						onClick={() => open({ type: "work" })}
					>
						<Plus size={17} />
						{t("Добавить работу")}
					</button>
				)}
			</Empty>
		);
	return (
		<div className="scroll">
			<table className={totals ? "works-table with-totals" : "works-table"}>
				<thead>
					<tr>
						{selection && <th aria-label={t("Выбор")} />}
						<th>{t("Дата")}</th>
						<TotalHeading
							label={t("Работа")}
							total={
								totals &&
								`${t("{count} шт.", { count: count ?? items.length })} · ${duration(totals.minutes)}`
							}
						/>
						<th>{t("Клиент")}</th>
						<TotalHeading
							label={t("Плательщик")}
							prefix={t("Долг")}
							total={totals && `${money(totals.outstanding_minor)} ${currency}`}
						/>
						<TotalHeading
							label={t("Сумма")}
							right
							total={totals && `${money(totals.total_minor)} ${currency}`}
						/>
						<TotalHeading
							label={t("Статус")}
							prefix={t("Оплачено")}
							total={totals && `${money(totals.paid_minor)} ${currency}`}
						/>
						<th aria-label={t("Открыть")} />
					</tr>
				</thead>
				<tbody>
					{items.map((w) => {
						const picked = selection?.items.has(w.id);
						const details = (event: React.MouseEvent) => {
							if (
								event.target instanceof Element &&
								event.target.closest(".select-cell")
							)
								return;
							open({ type: "details", id: w.id });
						};
						return (
							<tr
								key={w.id}
								className={picked ? "clickable picked" : "clickable"}
								onClick={details}
							>
								{selection && (
									<td className="select-cell">
										{payable(w) && (
											<label>
												<input
													type="checkbox"
													aria-label={t("Выбрать чек № {id} · {title}", {
														id: w.id,
														title: w.title,
													})}
													disabled={
														!picked && selection.items.size >= selectionLimit
													}
													checked={picked}
													onChange={(e) =>
														selection.toggle([w], e.target.checked)
													}
												/>
											</label>
										)}
									</td>
								)}
								<td className="date">
									{compact ? dateLabel(w.work_date) : fullDate(w.work_date)}
								</td>
								<td className="subject">
									<button className="row-link" type="button">
										{w.title}
									</button>
									<small>
										{w.kind === "hourly" && w.price_minor > 0
											? duration(w.minutes) +
												" × " +
												money(w.price_minor) +
												` ${currency}/${t("ч")}`
											: kindNames[w.kind] +
												(w.minutes || w.pack_minutes
													? ` · ${duration(w.minutes + (w.pack_minutes ?? 0))}`
													: "")}
									</small>
								</td>
								<td className="work-client">
									<CompanyName name={w.client} />
								</td>
								<td className="work-payer" data-label={t("Платит")}>
									{w.payer}
								</td>
								<td className="amount">
									{w.total_minor > 0 ? (
										<>
											{money(w.total_minor)} <span>{currency}</span>
										</>
									) : (
										<span>{t("Цена не задана")}</span>
									)}
									{!compact &&
										w.state === "done" &&
										w.paid_minor > 0 &&
										w.paid_minor !== w.total_minor && (
											<small>
												{t("Долг")} {money(w.total_minor - w.paid_minor)}
											</small>
										)}
								</td>
								<td className="work-status">
									<Status work={w} />
									{w.state === "void" && w.void_date && (
										<small>{fullDate(w.void_date)}</small>
									)}
								</td>
								<td className="end">
									<ChevronRight size={17} />
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}
function SearchBox({
	value,
	set,
}: {
	value: string;
	set: (s: string) => void;
}) {
	return (
		<label className="search">
			<Search size={17} />
			<input
				type="search"
				aria-label={t("Поиск")}
				placeholder={t("Поиск…")}
				value={value}
				maxLength={120}
				onChange={(e) => set(e.target.value)}
			/>
		</label>
	);
}
export function CompanySelect({
	value,
	set,
	placeholder,
	archived = false,
	required = false,
	disabled = false,
}: {
	value?: number;
	set: (v?: number) => void;
	placeholder: string;
	archived?: boolean;
	required?: boolean;
	disabled?: boolean;
}) {
	const { companies } = useStore();
	return (
		<select
			aria-label={placeholder}
			value={value ?? ""}
			onChange={(e) => set(Number(e.target.value) || undefined)}
			required={required}
			disabled={disabled}
		>
			<option value="">{placeholder}</option>
			{companies
				.filter((c) => archived || !c.archived || c.id === value)
				.map((c) => (
					<option value={c.id} key={c.id}>
						{c.name}
						{c.archived ? ` ${t("(архив)")}` : ""}
					</option>
				))}
		</select>
	);
}
function KindFilter({ kind, set }: { kind?: Kind; set: (v?: Kind) => void }) {
	return (
		<select
			aria-label={t("Тип работы")}
			value={kind ?? ""}
			onChange={(e) => set((e.target.value as Kind) || undefined)}
		>
			<option value="">{t("Все типы")}</option>
			{Object.entries(kindNames).map(([k, v]) => (
				<option key={k} value={k}>
					{v}
				</option>
			))}
		</select>
	);
}
export function Works() {
	const { nav, month, go, version } = useStore();
	const [search, setSearch] = useState("");

	const f = nav.filter;
	const query = useSearch(search);
	const filters = {
		...(!nav.all ? range(month) : {}),
		...f,
		search: query,
	};
	function change(patch: typeof f, all = nav.all) {
		go("works", { ...f, ...patch }, all);
	}
	return (
		<section className="panel">
			<div className="tools">
				<SearchBox value={search} set={setSearch} />
				<select
					aria-label={t("Период")}
					value={nav.all ? "all" : "month"}
					onChange={(e) =>
						change(
							{ from_month: undefined, to_month: undefined },
							e.target.value === "all",
						)
					}
				>
					<option value="month">{t("За месяц")}</option>
					<option value="all">{t("Всё время")}</option>
				</select>
				<CompanySelect
					value={f.client_id}
					set={(client_id) => change({ client_id })}
					placeholder={t("Все клиенты")}
					archived
				/>
				<CompanySelect
					value={f.payer_id}
					set={(payer_id) => change({ payer_id })}
					placeholder={t("Все плательщики")}
					archived
				/>
				<KindFilter kind={f.kind} set={(kind) => change({ kind })} />
				<select
					aria-label={t("Статус")}
					value={f.disputed ? "disputed" : f.status || f.state || ""}
					onChange={(e) => {
						const v = e.target.value;
						change({
							disputed: v === "disputed" || undefined,
							state: v in stages ? (v as Stage) : undefined,
							status: v && v !== "disputed" && !(v in stages) ? v : undefined,
						});
					}}
				>
					<option value="">{t("Все статусы")}</option>
					{Object.entries(stages).map(([key, value]) => (
						<option key={key} value={key}>
							{key === "void" ? t("Отменённые") : value}
						</option>
					))}
					<option value="outstanding">{t("К получению")}</option>
					<option value="disputed">{dispute("Спорные работы")}</option>
					<option value="unpaid">{t("Без оплаты")}</option>
					<option value="partial">{t("Частично")}</option>
					<option value="overdue">{t("Просрочено")}</option>
					<option value="paid">{t("Оплачено")}</option>
				</select>
				<button
					type="button"
					className="link"
					onClick={() => {
						setSearch("");
						go("works");
					}}
				>
					{t("Сбросить")}
				</button>
			</div>
			{f.subscription_id && (
				<p className="pad">
					{t("Чеки по подписке № {id}", { id: f.subscription_id })}
				</p>
			)}
			{query === search.trim() && (
				<WorkResults
					key={JSON.stringify([filters, version])}
					filters={filters}
				/>
			)}
		</section>
	);
}

function WorkResults({ filters }: { filters: Filter & { search: string } }) {
	const { can } = useStore();
	const [offset, setOffset] = useState(0);
	const [selected, setSelected] = useState(new Map<number, Work>());
	const data = useQuery<TotalList<Work>>("list_works", {
		...filters,
		with_totals: true,
		offset,
		limit: 20,
	});
	if (!data.result) return <Loading error={data.error} />;
	const selection: Selection | undefined = can("payments.write")
		? {
				items: selected,
				toggle(works, checked) {
					setSelected((previous) => {
						const next = new Map(previous);
						for (const w of works) {
							if (checked) next.set(w.id, w);
							else next.delete(w.id);
						}
						return next.size <= selectionLimit ? next : previous;
					});
				},
			}
		: undefined;
	return (
		<>
			{selection && (
				<SelectionBar rows={data.result.items} selection={selection} />
			)}
			<WorkTable
				items={data.result.items}
				selection={selection}
				totals={data.result.totals}
				count={data.result.total}
			/>
			<Pager data={data.result} onPage={setOffset} />
		</>
	);
}

export function Companies() {
	const {
		nav,
		session: { user },
	} = useStore();
	const {
		open,
		go,
		can,
		session: { currency },
	} = useStore();
	const showActions = can("reports.read") || can("companies.write");
	const [search, setSearch] = useState(nav.filter.search ?? "");
	const [archived, setArchived] = useState(!!nav.filter.search);
	const [offset, setOffset] = useState(0);
	const data = useQuery<TotalList<Company>>("list_companies", {
		with_totals: true,
		include_archived: archived,
		search: useSearch(search),
		offset,
		limit: 20,
	});
	return (
		<section className="panel">
			<div className="tools">
				<SearchBox
					value={search}
					set={(v) => {
						setSearch(v);
						setOffset(0);
					}}
				/>
				<label className="check">
					<input
						type="checkbox"
						checked={archived}
						onChange={(e) => {
							setArchived(e.target.checked);
							setOffset(0);
						}}
					/>
					{t("Включая архив")}
				</label>
			</div>
			{!data.result ? (
				<Loading error={data.error} />
			) : !data.result.items.length ? (
				<Empty>{t("Нет компаний")}</Empty>
			) : (
				<>
					<div className="scroll">
						<table className="company-table with-totals">
							<thead>
								<tr>
									<TotalHeading
										label={t("Компания")}
										total={t("Всего {count}", { count: data.result.total })}
									/>
									<th>{t("Контакт")}</th>
									<th>{t("Ставка за час")}</th>
									<TotalHeading
										label={t("Долг за всё время")}
										total={`${money(data.result.totals.outstanding_minor)} ${currency}`}
									/>
									{showActions && <th>{t("Действия")}</th>}
								</tr>
							</thead>
							<tbody>
								{data.result.items.map((c) => (
									<tr key={c.id}>
										<td>
											<CompanyName name={c.name} />
											{!!c.archived && <small>{t("В архиве")}</small>}
										</td>
										<td>{c.contact || "—"}</td>
										<td data-label={t("Ставка за час")}>
											{c.rate_minor
												? `${money(c.rate_minor)} ${currency}`
												: "—"}
										</td>
										<td data-label={t("Долг")}>
											{!can("works.read") ? (
												<span>
													{money(c.outstanding_minor)} {currency}
												</span>
											) : (
												<button
													className="row-link"
													type="button"
													onClick={() =>
														go(
															"works",
															{ payer_id: c.id, status: "outstanding" },
															true,
														)
													}
												>
													{money(c.outstanding_minor)} {currency}
												</button>
											)}
										</td>
										{showActions && (
											<td>
												<div className="actions">
													{user.admin && !c.archived && (
														<button
															type="button"
															className="icon"
															title={t("Кабинет плательщика")}
															aria-label={`${t("Кабинет плательщика")} · ${c.name}`}
															onClick={() =>
																go("portal", { payer_id: c.id }, true)
															}
														>
															<ContactRound />
														</button>
													)}
													{can("reports.read") && (
														<button
															type="button"
															className="link"
															onClick={() =>
																go("reports", { company_id: c.id }, true)
															}
														>
															<FileBarChart size={17} /> {t("Отчёт")}
														</button>
													)}
													{can("companies.write") && (
														<button
															className="icon"
															type="button"
															aria-label={t("Изменить {name}", {
																name: c.name,
															})}
															onClick={() => open({ type: "company", item: c })}
														>
															<SquarePen />
														</button>
													)}
												</div>
											</td>
										)}
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<Pager data={data.result} onPage={setOffset} />
				</>
			)}
		</section>
	);
}
export function Subscriptions() {
	const { nav } = useStore();
	const [search, setSearch] = useState(nav.filter.search ?? "");
	const [company, setCompany] = useState<number | undefined>(
		nav.filter.company_id,
	);
	const [filter, setFilter] = useState("");
	const [offset, setOffset] = useState(0);
	const query = useSearch(search);
	const expiry = filter === "7" || filter === "30";
	const data = useQuery<TotalList<Subscription>>("list_subscriptions", {
		with_totals: true,
		search: query,
		company_id: company,
		status: filter && !expiry ? filter : undefined,
		expires_in_days: expiry ? Number(filter) : undefined,
		group_by_location: true,
		offset,
		limit: 20,
	});
	function changeFilter(value: string) {
		setFilter(value);
		setOffset(0);
	}
	return (
		<section className="panel">
			<div className="tools">
				<SearchBox
					value={search}
					set={(v) => {
						setSearch(v);
						setOffset(0);
					}}
				/>
				<CompanySelect
					placeholder={t("Все компании")}
					value={company}
					set={(id) => {
						setCompany(id);
						setOffset(0);
					}}
					archived
				/>
				<select
					aria-label={t("Статус подписки")}
					value={filter}
					onChange={(e) => changeFilter(e.target.value)}
				>
					<option value="">{t("Все подписки")}</option>
					<option value="active">{t("Действуют")}</option>
					<option value="7">{t("Истекают за 7 дней")}</option>
					<option value="30">{t("Истекают за 30 дней")}</option>
					<option value="planned">{t("Запланированы")}</option>
					<option value="paused">{t("На паузе")}</option>
					<option value="ended">{t("Завершены")}</option>
				</select>
			</div>
			<LicenseSummary
				company={company}
				search={query}
				filter={filter}
				onFilter={changeFilter}
			/>
			{!data.result ? (
				<Loading error={data.error} />
			) : !data.result.items.length ? (
				<Empty>{t("Нет подписок")}</Empty>
			) : (
				<>
					<LicenseTable items={data.result.items} totals={data.result.totals} />
					<Pager data={data.result} onPage={setOffset} />
				</>
			)}
		</section>
	);
}
export function UndoPayment({ payment: p }: { payment: Payment }) {
	const { refresh, can } = useStore();
	const { run, busy, error } = useMutation();
	const [ask, set] = useState(false);
	if (p.reversed) return <small>{t("Отменена")}</small>;
	if (!can("payments.reverse")) return null;
	return (
		<div>
			{ask ? (
				<div className="actions">
					<button
						className="link danger"
						type="button"
						disabled={busy}
						onClick={() =>
							run(async (save) => {
								await save("reverse_payment", { payment_id: p.id });
								set(false);
								refresh(t("Оплата отменена"));
							})
						}
					>
						<Check size={16} />
						{t("Подтвердить отмену")}
					</button>
					<button className="link" type="button" onClick={() => set(false)}>
						{t("Назад")}
					</button>
				</div>
			) : (
				<button
					className="icon"
					type="button"
					aria-label={t("Отменить оплату")}
					title={t("Отменить оплату")}
					onClick={() => set(true)}
				>
					<RotateCcw size={17} />
				</button>
			)}
			{error && <small className="danger">{error}</small>}
		</div>
	);
}
export function Payments() {
	const {
		month,
		open,
		go,
		session: { currency },
	} = useStore();
	const [search, setSearch] = useState("");
	const [payer, setPayer] = useState<number>();
	const [reversed, setReversed] = useState(false);
	const [offset, setOffset] = useState(0);
	const data = useQuery<TotalList<Payment>>("list_payments", {
		with_totals: true,
		...range(month),
		search: useSearch(search),
		payer_id: payer,
		offset,
		limit: 20,
		include_reversed: reversed,
	});
	return (
		<section className="panel">
			<div className="tools">
				<SearchBox
					value={search}
					set={(v) => {
						setSearch(v);
						setOffset(0);
					}}
				/>
				<CompanySelect
					value={payer}
					set={(v) => {
						setPayer(v);
						setOffset(0);
					}}
					placeholder={t("Все плательщики")}
					archived
				/>
				<label className="check">
					<input
						type="checkbox"
						checked={reversed}
						onChange={(e) => {
							setReversed(e.target.checked);
							setOffset(0);
						}}
					/>
					{t("Включая отменённые")}
				</label>
				<button
					className="link"
					type="button"
					onClick={() => go("works", { status: "outstanding" }, true)}
				>
					<CircleDollarSign size={18} />
					{t("Неоплаченные чеки")}
				</button>
			</div>
			{!data.result ? (
				<Loading error={data.error} />
			) : !data.result.items.length ? (
				<Empty>{t("Поступлений нет")}</Empty>
			) : (
				<>
					<div className="scroll">
						<table className="payments-table with-totals">
							<thead>
								<tr>
									<TotalHeading
										label={t("Дата оплаты")}
										total={t("Записей · {count}", { count: data.result.total })}
									/>
									<th>{t("Плательщик")}</th>
									<th>{t("Чек")}</th>
									<TotalHeading
										label={reversed ? t("Без отменённых") : t("Поступило")}
										total={`${money(data.result.totals.total_minor)} ${currency}`}
										hint={t(
											"Поступило по текущим фильтрам на всех страницах, без отменённых оплат",
										)}
									/>
									<th>{t("Комментарий")}</th>
									<th>{t("Отмена")}</th>
								</tr>
							</thead>
							<tbody>
								{data.result.items.map((p) => (
									<tr key={p.id} className={p.reversed ? "reversed" : ""}>
										<td>{fullDate(p.paid_date)}</td>
										<td>
											<CompanyName name={p.payer} />
										</td>
										<td>
											<button
												type="button"
												className="row-link"
												onClick={() => open({ type: "details", id: p.work_id })}
											>
												{p.title}
											</button>
											<small>
												{t("№ {id}", { id: p.work_id })} ·{" "}
												{fullDate(p.work_date)}
											</small>
										</td>
										<td>
											<strong>
												{money(p.amount_minor)} {currency}
											</strong>
										</td>
										<td>{p.note || "—"}</td>
										<td>
											<UndoPayment payment={p} />
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<Pager data={data.result} onPage={setOffset} />
				</>
			)}
		</section>
	);
}
