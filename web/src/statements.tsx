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
import { type Language, languageNames, language as uiLanguage } from "./i18n";
import { t } from "./reportMessages";
import { CompanySelect } from "./worklist";
import "./statements.css";

const statuses = {
	prepared: "Подготовлен",
	sent: "Отправлен",
	confirmed: "Подтверждён",
	disputed: "Требует уточнения",
} as const;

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

async function download(id: number, language: Language) {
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
							{t(title)}
							<strong>
								{money(value)} {preview.currency}
							</strong>
						</div>
					))}
				</div>
				{preview.incomplete_history && (
					<p className="error">
						{t(
							"Некоторые отменённые платежи не удалось восстановить по датам. Проверьте остатки.",
						)}
					</p>
				)}
			</div>
			{preview.entries.length ? (
				<div className="scroll statement-entries">
					<table>
						<thead>
							<tr>
								<th>{t("Дата")}</th>
								<th>{t("Клиент")}</th>
								<th>{t("Операция")}</th>
								<th>{t("Начислено")}</th>
								<th>{t("Поступило")}</th>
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
												? t("Отмена чека")
												: line.received_minor < 0
													? t("Отмена оплаты")
													: line.payment_id
														? t("Оплата")
														: kindNames[line.kind]}{" "}
											· {t("Чек №{id}", { id: line.work_id })}
										</small>
									</td>
									<td data-label={t("Начислено")}>
										{line.billed_minor ? money(line.billed_minor) : "—"}
									</td>
									<td data-label={t("Поступило")}>
										{line.received_minor ? money(line.received_minor) : "—"}
									</td>
								</tr>
							))}
						</tbody>
						<tfoot>
							<tr>
								<td colSpan={3}>
									{t("Всего, {currency}", { currency: preview.currency })} ·{" "}
									{t("Операций {count}", { count: preview.entries.length })}
								</td>
								<td data-label={t("Начислено")}>
									{money(preview.billed_minor)}
								</td>
								<td data-label={t("Поступило")}>
									{money(preview.received_minor)}
								</td>
							</tr>
						</tfoot>
					</table>
				</div>
			) : (
				<p className="pad hint">{t("За указанный период операций нет.")}</p>
			)}
		</>
	);
}

function Archive({ payer, language }: { payer?: number; language: Language }) {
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
				<h2>{t("Сохранённые акты")}</h2>
				<p className="hint">
					{t(
						"Статус меняется вручную. Отметка об отправке не отправляет письмо и не влияет на долг.",
					)}
				</p>
				{error && <p className="error">{error}</p>}
			</div>
			<div className="scroll">
				<table className="statement-archive">
					<thead>
						<tr>
							<th>{t("Акт")}</th>
							<th>{t("Плательщик")}</th>
							<th>{t("Период")}</th>
							<th>{t("На конец")}</th>
							<th>{t("Статус")}</th>
							{editable && <th>{t("Файл")}</th>}
						</tr>
					</thead>
					<tbody>
						{list.result.items.map((item) => (
							<tr key={item.id}>
								<td>
									{t("№{id} · Версия {revision}", {
										id: item.id,
										revision: item.revision,
									})}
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
											aria-label={t("Статус акта №{id}", { id: item.id })}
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
													refresh(t("Статус обновлён"));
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
													{t(label)}
												</option>
											))}
										</select>
									) : (
										t(statuses[item.status])
									)}
									{item.sent_date && (
										<small>
											{t("Отправлен {date}", {
												date: fullDate(item.sent_date),
											})}
										</small>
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
								{t("Всего актов")} · {list.result.total}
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
	const [language, setLanguage] = useState<Language>(uiLanguage);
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
						<ArrowLeft size={16} /> {t("Отчёты")}
					</button>
					<h2>{t("Акт сверки")}</h2>
					<button
						type="button"
						className="link"
						onClick={() => refresh()}
						disabled={busy}
					>
						<RefreshCw size={15} />
						{t("Обновить")}
					</button>
				</div>
				<div className="statement-period">
					<div className="field">
						{t("Плательщик")}
						<CompanySelect
							value={payer}
							set={setPayer}
							placeholder={t("Выберите плательщика")}
							archived
							disabled={busy}
						/>
					</div>
					<label className="field">
						{t("С даты")}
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
						{t("По дату")}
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
							{t("Язык PDF")}
							<select
								value={language}
								disabled={busy}
								onChange={(e) => setLanguage(e.target.value as Language)}
							>
								{Object.entries(languageNames).map(([code, name]) => (
									<option key={code} value={code} lang={code}>
										{name}
									</option>
								))}
							</select>
						</label>
					)}
				</div>
				{!datesValid ? (
					<p className="pad error">
						{t("Укажите период по сегодняшний день включительно или раньше.")}
					</p>
				) : !payer ? (
					<Empty>
						{t("Выберите компанию, которая оплачивает ваши услуги")}
					</Empty>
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
											refresh(
												t("Акт №{id} · Версия {revision}", {
													id: saved.id,
													revision: saved.revision,
												}),
											);
											await download(saved.id, language);
										})
									}
								>
									<Download size={16} />
									{t(busy ? "Подготовка…" : "Сохранить и скачать PDF")}
								</button>
								<p className="hint">
									{t("При изменении расчётов сохранится новая версия акта.")}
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
