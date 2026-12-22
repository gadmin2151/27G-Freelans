import { ArrowLeft, Download, RefreshCw } from "lucide-react";
import { useState } from "react";
import {
	api,
	Empty,
	fullDate,
	type Kind,
	kindNames,
	type List,
	Loading,
	money,
	Pager,
	useMutation,
	useQuery,
	useStore,
} from "./core";
import { CompanySelect } from "./worklist";
import "./statements.css";

const statuses = {
	prepared: "Подготовлен",
	sent: "Отправлен",
	confirmed: "Подтверждён",
	disputed: "Требует уточнения",
};

interface Statement {
	currency: string;
	id: number;
	version: number;
	payer: string;
	revision: number;
	issued_date: string;
	from_date: string;
	to_date: string;
	closing_minor: number;
	status: keyof typeof statuses;
	status_date: string;
	sent_date: string | null;
}

interface Preview {
	currency: string;
	payer: string;
	fingerprint: string;
	opening_minor: number;
	billed_minor: number;
	received_minor: number;
	closing_minor: number;
	incomplete_history: boolean;
	entries: {
		event_date: string;
		work_id: number;
		payment_id: number | null;
		title: string;
		client: string;
		kind: Kind;
		billed_minor: number;
		received_minor: number;
	}[];
}

async function download(id: number, language: string) {
	const { filename, pdf_base64 } = await api<{
		filename: string;
		pdf_base64: string;
	}>("statement_pdf", { id, language });
	const file = Uint8Array.from(atob(pdf_base64), (char) => char.charCodeAt(0));
	const a = document.createElement("a");
	a.href = URL.createObjectURL(new Blob([file], { type: "application/pdf" }));
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function Movements({ preview }: { preview: Preview }) {
	const totals = [
		["Долг на начало", preview.opening_minor],
		["Начислено", preview.billed_minor],
		["Поступило", preview.received_minor],
		["Долг на конец", preview.closing_minor],
	] as const;
	return (
		<>
			<div className="pad">
				<h2>{preview.payer}</h2>
				<div className="report-metrics">
					{totals.map(([title, value]) => (
						<div key={title}>
							{title}
							<strong>
								{money(value)} {preview.currency}
							</strong>
						</div>
					))}
				</div>
				{preview.incomplete_history && (
					<p className="error">
						Некоторые отменённые платежи не удалось восстановить по датам.
						Проверьте остатки.
					</p>
				)}
			</div>
			{preview.entries.length ? (
				<div className="scroll statement-entries">
					<table>
						<thead>
							<tr>
								<th>Дата</th>
								<th>Клиент</th>
								<th>Операция</th>
								<th>Начислено</th>
								<th>Поступило</th>
							</tr>
						</thead>
						<tbody>
							{preview.entries.map((line) => (
								<tr
									key={`${line.work_id}-${line.payment_id}-${line.received_minor}-${line.billed_minor}`}
								>
									<td>{fullDate(line.event_date)}</td>
									<td>{line.client}</td>
									<td>
										{line.title}
										<small>
											{line.billed_minor < 0
												? "Отмена чека"
												: line.received_minor < 0
													? "Отмена оплаты"
													: line.payment_id
														? "Оплата"
														: kindNames[line.kind]}{" "}
											· Чек №{line.work_id}
										</small>
									</td>
									<td>{line.billed_minor ? money(line.billed_minor) : "—"}</td>
									<td>
										{line.received_minor ? money(line.received_minor) : "—"}
									</td>
								</tr>
							))}
						</tbody>
						<tfoot>
							<tr>
								<td colSpan={3}>
									Всего, {preview.currency} · Операций {preview.entries.length}
								</td>
								<td>{money(preview.billed_minor)}</td>
								<td>{money(preview.received_minor)}</td>
							</tr>
						</tfoot>
					</table>
				</div>
			) : (
				<p className="pad hint">За указанный период операций нет.</p>
			)}
		</>
	);
}

function Archive({ payer, language }: { payer?: number; language: string }) {
	const { can, refresh } = useStore();
	const [offset, setOffset] = useState(0);
	const list = useQuery<List<Statement>>("list_statements", {
		payer_id: payer,
		offset,
		limit: 10,
	});
	const { run, error, busy } = useMutation();
	const editable = can("reports.export");
	if (!list.result) return <Loading error={list.error} />;
	if (!list.result.total) return null;
	return (
		<section className="panel statements">
			<div className="pad">
				<h2>Сохранённые акты</h2>
				<p className="hint">
					Статус меняется вручную. Отметка об отправке не отправляет письмо и не
					влияет на долг.
				</p>
				{error && <p className="error">{error}</p>}
			</div>
			<div className="scroll">
				<table className="statement-archive">
					<thead>
						<tr>
							<th>Акт</th>
							<th>Плательщик</th>
							<th>Период</th>
							<th>На конец</th>
							<th>Статус</th>
							{editable && <th>Файл</th>}
						</tr>
					</thead>
					<tbody>
						{list.result.items.map((item) => (
							<tr key={item.id}>
								<td>
									№{item.id} · Версия {item.revision}
									<small>{fullDate(item.issued_date)}</small>
								</td>
								<td>{item.payer}</td>
								<td>
									{fullDate(item.from_date)} – {fullDate(item.to_date)}
								</td>
								<td>
									{money(item.closing_minor)} {item.currency}
								</td>
								<td>
									{editable ? (
										<select
											aria-label={`Статус акта №${item.id}`}
											disabled={busy}
											value={item.status}
											onChange={(e) => {
												const status = e.target.value;
												run(async (save) => {
													await save("set_statement_status", {
														id: item.id,
														version: item.version,
														status,
													});
													refresh("Статус обновлён");
												});
											}}
										>
											{Object.entries(statuses).map(([status, label]) => (
												<option
													key={status}
													value={status}
													disabled={
														status === "prepared" ||
														(item.status === "prepared" && status !== "sent")
													}
												>
													{label}
												</option>
											))}
										</select>
									) : (
										statuses[item.status]
									)}
									{item.sent_date && (
										<small>Отправлен {fullDate(item.sent_date)}</small>
									)}
								</td>
								{editable && (
									<td>
										<button
											type="button"
											className="link"
											disabled={busy}
											onClick={() => run(() => download(item.id, language))}
										>
											<Download size={15} />
											PDF {language.toUpperCase()}
										</button>
									</td>
								)}
							</tr>
						))}
					</tbody>
					<tfoot>
						<tr>
							<td colSpan={editable ? 6 : 5}>
								Всего актов · {list.result.total}
							</td>
						</tr>
					</tfoot>
				</table>
			</div>
			<Pager data={list.result} onPage={setOffset} />
		</section>
	);
}

export function Statements({
	company,
	fromMonth,
	toMonth,
	close,
}: {
	company?: number;
	fromMonth: string;
	toMonth: string;
	close: () => void;
}) {
	const { session, can, refresh } = useStore();
	const [payer, setPayer] = useState(company);
	const [from, setFrom] = useState(`${fromMonth}-01`);
	const [to, setTo] = useState(() => {
		const monthEnd = Date.UTC(
			Number(toMonth.slice(0, 4)),
			Number(toMonth.slice(5)),
			0,
		);
		return new Date(Math.min(monthEnd, Date.parse(session.today)))
			.toISOString()
			.slice(0, 10);
	});
	const [language, setLanguage] = useState("ru");
	const datesValid = !!from && !!to && from <= to && to <= session.today;
	const period = { payer_id: payer, from_date: from, to_date: to };
	const { result, error: loadError } = useQuery<Preview>(
		"preview_statement",
		period,
		!!payer && datesValid,
	);
	const { busy, error, run } = useMutation();
	const editable = can("reports.export");

	return (
		<div className="statement-layout">
			<section className="panel statements">
				<div className="tools">
					<button type="button" className="secondary" onClick={close}>
						<ArrowLeft size={16} /> Отчёты
					</button>
					<h2>Акт сверки</h2>
					<button
						type="button"
						className="link"
						onClick={() => refresh()}
						disabled={busy}
					>
						<RefreshCw size={15} />
						Обновить
					</button>
				</div>
				<div className="statement-period">
					<div className="field">
						Плательщик
						<CompanySelect
							value={payer}
							set={setPayer}
							placeholder="Выберите плательщика"
							archived
							disabled={busy}
						/>
					</div>
					<label className="field">
						С даты
						<input
							type="date"
							min="2000-01-01"
							max={to || session.today}
							value={from}
							disabled={busy}
							onChange={(e) => setFrom(e.target.value)}
						/>
					</label>
					<label className="field">
						По дату
						<input
							type="date"
							min={from}
							max={session.today}
							value={to}
							disabled={busy}
							onChange={(e) => setTo(e.target.value)}
						/>
					</label>
					{editable && (
						<label className="field">
							Язык PDF
							<select
								value={language}
								disabled={busy}
								onChange={(e) => setLanguage(e.target.value)}
							>
								<option value="ru">Русский</option>
								<option value="ro">Română</option>
							</select>
						</label>
					)}
				</div>
				{!datesValid ? (
					<p className="pad error">
						Укажите период по сегодняшний день включительно или раньше.
					</p>
				) : !payer ? (
					<Empty>Выберите компанию, которая оплачивает ваши услуги</Empty>
				) : !result ? (
					<Loading error={loadError} />
				) : (
					<>
						<Movements preview={result} />
						{editable && (
							<div className="tools">
								<button
									type="button"
									className="primary"
									disabled={busy}
									onClick={() =>
										run(async (save) => {
											const saved = await save<Statement>("issue_statement", {
												...period,
												fingerprint: result.fingerprint,
											});
											refresh(`Акт №${saved.id} · Версия ${saved.revision}`);
											await download(saved.id, language);
										})
									}
								>
									<Download size={16} />
									{busy ? "Подготовка…" : "Сохранить и скачать PDF"}
								</button>
								<p className="hint">
									При изменении расчётов сохранится новая версия акта.
								</p>
								{error && <p className="error">{error}</p>}
							</div>
						)}
					</>
				)}
			</section>
			<Archive key={payer ?? "all"} payer={payer} language={language} />
		</div>
	);
}
