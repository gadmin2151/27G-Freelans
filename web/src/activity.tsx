import {
	Building2,
	ChevronRight,
	ClipboardList,
	MonitorSmartphone,
	Paperclip,
	Repeat2,
	Search,
	Wallet,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	Dialog,
	Empty,
	type List,
	Loading,
	Pager,
	useQuery,
	useSearch,
	useStore,
} from "./core";
import { language, locale, translator } from "./i18n";

const t = translator({
	"Глобальный поиск": ["Căutare globală", "Global search"],
	Поиск: ["Căutare", "Search"],
	"Название, контакт, номер чека или имя файла": [
		"Denumire, contact, număr de factură sau fișier",
		"Name, contact, invoice number or filename",
	],
	"Введите запрос или номер с символом #": [
		"Introduceți un text sau un număr cu #",
		"Enter a search term or an ID starting with #",
	],
	"Ничего не найдено": ["Niciun rezultat", "No results"],
	Компания: ["Companie", "Company"],
	Работа: ["Lucrare", "Work"],
	Оплата: ["Plată", "Payment"],
	Подписка: ["Abonament", "Subscription"],
	Устройство: ["Dispozitiv", "Device"],
	Вложение: ["Fișier", "File"],
	"Системное событие": ["Sistem", "System"],
	Кабинет: ["Portal", "Portal"],
	Панель: ["Aplicație web", "Web"],
	"Все источники": ["Toate sursele", "All sources"],
	"Все действия": ["Toate acțiunile", "All actions"],
	"Логин или номер записи": [
		"Utilizator sau număr",
		"Username or record number",
	],
	Создание: ["Creare", "Create"],
	Изменение: ["Editare", "Update"],
	"Дата и время": ["Data și ora", "Date and time"],
	Пользователь: ["Utilizator", "User"],
	Источник: ["Sursă", "Source"],
	Действие: ["Acțiune", "Action"],
	Запись: ["Înregistrare", "Record"],
	Чек: ["Factură", "Invoice"],
});
const types = {
	company: [Building2, "Компания"],
	work: [ClipboardList, "Работа"],
	subscription: [Repeat2, "Подписка"],
	device: [MonitorSmartphone, "Устройство"],
	payment: [Wallet, "Оплата"],
	attachment: [Paperclip, "Вложение"],
} as const;
interface Hit {
	kind: keyof typeof types;
	id: number;
	title: string;
	context: string;
	work_id: number | null;
	company_id: number | null;
}
function Finder({ close }: { close: () => void }) {
	const { go, open } = useStore();
	const [value, change] = useState("");
	const query = useSearch(value);
	const field = useRef<HTMLInputElement>(null);
	const { result, error } = useQuery<{ items: Hit[] }>(
		"global_search",
		{ query },
		!!query,
	);
	useEffect(() => {
		field.current?.focus();
	}, []);
	function select(hit: Hit) {
		close();
		if (hit.work_id) open({ type: "details", id: hit.work_id });
		else if (hit.kind === "company")
			go("companies", { search: Array.from(hit.title).slice(0, 120).join("") });
		else if (hit.kind === "device") go("devices", { device_id: hit.id });
		else
			go("subscriptions", {
				company_id: hit.company_id ?? undefined,
				search: Array.from(hit.title).slice(0, 120).join(""),
			});
	}
	return (
		<Dialog title={t("Глобальный поиск")} close={close}>
			<div className="finder">
				<input
					type="search"
					ref={field}
					value={value}
					maxLength={120}
					aria-label={t("Глобальный поиск")}
					placeholder={t("Название, контакт, номер чека или имя файла")}
					onChange={(e) => change(e.target.value)}
					onKeyDown={(e) => {
						if (
							e.key === "Enter" &&
							!e.nativeEvent.isComposing &&
							result?.items[0] &&
							value.trim() === query
						)
							select(result.items[0]);
					}}
				/>
				{!value.trim() ? (
					<small>{t("Введите запрос или номер с символом #")}</small>
				) : !result || query !== value.trim() ? (
					<Loading error={error} />
				) : !result.items.length ? (
					<Empty>{t("Ничего не найдено")}</Empty>
				) : (
					result.items.map((hit) => {
						const [Icon, label] = types[hit.kind];
						return (
							<button
								className="find-row"
								type="button"
								key={hit.kind + hit.id}
								onClick={() => select(hit)}
							>
								<span className="tint">
									<Icon size={17} />
								</span>
								<span>
									<strong>{hit.title}</strong>
									<small>
										{t(label)} #{hit.id} · {hit.context}
									</small>
								</span>
								<ChevronRight size={16} />
							</button>
						);
					})
				)}
			</div>
		</Dialog>
	);
}
export function GlobalSearch() {
	const [active, set] = useState(false);
	useEffect(() => {
		function key(e: KeyboardEvent) {
			if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") {
				e.preventDefault();
				if (!document.querySelector("dialog[open]")) set(true);
			}
		}
		document.addEventListener("keydown", key);
		return () => document.removeEventListener("keydown", key);
	}, []);
	return (
		<>
			<button
				className="finder-button secondary"
				aria-keyshortcuts="Control+k Meta+k"
				type="button"
				aria-label={t("Глобальный поиск")}
				title={`${t("Глобальный поиск")} · Ctrl / ⌘ K`}
				onClick={() => set(true)}
			>
				<Search size={17} />
				<span>{t("Поиск")}</span>
				<kbd>{/Mac/.test(navigator.platform) ? "⌘" : "Ctrl+"}K</kbd>
			</button>
			{active && <Finder close={() => set(false)} />}
		</>
	);
}

const events: Record<string, [string, string, string]> = {
	login: ["Вход", "Autentificare", "Sign in"],
	logout: ["Выход", "Ieșire", "Sign out"],
	change_password: ["Смена пароля", "Schimbare parolă", "Change password"],
	activate_account: [
		"Активация аккаунта",
		"Activare cont",
		"Account activation",
	],
	enable_2fa: ["Включена 2FA", "2FA activat", "2FA enabled"],
	disable_2fa: ["Отключена 2FA", "2FA dezactivat", "2FA disabled"],
	save_company: ["Компания", "Companie", "Company"],
	save_work: ["Работа", "Lucrare", "Work"],
	cancel_work: ["Отмена чека", "Anulare factură", "Cancel invoice"],
	save_settings: ["Настройки", "Setări", "Settings"],
	save_subscription: ["Подписка", "Abonament", "Subscription"],
	save_user: ["Пользователь", "Utilizator", "User"],
	issue_token: ["Выпуск токена", "Emiterea tokenului", "Issue token"],
	revoke_token: ["Отзыв токена", "Revocare token", "Revoke token"],
	set_user_token: ["Персональный токен", "Token personal", "Personal token"],
	monthly_charge: [
		"Начисление подписки",
		"Facturare abonament",
		"Subscription billing",
	],
	record_payment: ["Оплата", "Plată", "Payment"],
	settle_works: ["Групповая оплата", "Plată în grup", "Bulk payment"],
	reverse_payment: ["Отмена оплаты", "Anulare plată", "Reverse payment"],
	issue_statement: ["Выпуск акта", "Emiterea actului", "Issue statement"],
	set_statement_status: ["Статус акта", "Starea actului", "Statement status"],
	save_work_task: ["Задача в чеке", "Activitate în factură", "Charge task"],
	add_work_comment: [
		"Добавлен комментарий",
		"Comentariu adăugat",
		"Comment added",
	],
	set_portal_details: [
		"Доступ к материалам",
		"Acces la materiale",
		"Access to work details",
	],
	save_portal_account: ["Аккаунт клиента", "Cont client", "Customer account"],
	portal_login: ["Вход в кабинет", "Autentificare în portal", "Portal login"],
	portal_logout: ["Выход из кабинета", "Ieșire din portal", "Portal logout"],
	portal_password: [
		"Смена пароля кабинета",
		"Parola portalului modificată",
		"Portal password changed",
	],
	portal_task: ["Заявка клиента", "Solicitare client", "Customer request"],
	portal_dispute: [
		"Клиент оспорил задачу",
		"Sarcină contestată",
		"Task disputed",
	],
	resolve_dispute: [
		"Решение по спору",
		"Contestație soluționată",
		"Dispute resolution",
	],
	read_task_notification: [
		"Уведомление прочитано",
		"Notificare citită",
		"Notification read",
	],
	issue_portal_link: [
		"Открыт доступ к кабинету",
		"Acces la portal acordat",
		"Portal access granted",
	],
	revoke_portal_link: [
		"Закрыт доступ к кабинету",
		"Acces la portal revocat",
		"Portal access revoked",
	],
	portal_feedback: ["Ответ в кабинете", "Răspuns în portal", "Portal response"],
	start_timer: ["Запуск таймера", "Pornire cronometru", "Start timer"],
	pause_timer: ["Пауза таймера", "Pauză cronometru", "Pause timer"],
	resume_timer: ["Продолжение таймера", "Reluare cronometru", "Resume timer"],
	discard_timer: ["Сброс таймера", "Abandonare cronometru", "Discard timer"],
	finish_timer: ["Завершение таймера", "Finalizare cronometru", "Finish timer"],
	save_time_pack: ["Пакет часов", "Pachet de ore", "Hours package"],
	record_pack_time: ["Списание минут", "Ore utilizate", "Log package time"],
	bill_pack_time: [
		"Чек за превышение",
		"Ore suplimentare facturate",
		"Bill overage",
	],
	save_device: ["Устройство", "Dispozitiv", "Device"],
	device_heartbeat: [
		"Связь с устройством",
		"Conectare dispozitiv",
		"Device check-in",
	],
	download_attachment: [
		"Скачано вложение",
		"Fișier descărcat",
		"File downloaded",
	],
	add_attachment: ["Добавлено вложение", "Fișier atașat", "File attached"],
	remove_attachment: ["Удалено вложение", "Fișier eliminat", "File removed"],
};
const eventName = (name: string) =>
	events[name]?.[{ ru: 0, ro: 1, en: 2 }[language]] ?? name;
interface EventRow {
	id: number;
	login: string | null;
	action: string;
	entity_id: number | null;
	work_id: number | null;
	occurred: number;
	source: string;
	change_type: "create" | "update" | null;
}
export function Audit() {
	const { can, open } = useStore();
	const [offset, page] = useState(0);
	const [source, setSource] = useState("");
	const [action, setAction] = useState("");
	const [q, find] = useState("");
	const { result, error } = useQuery<List<EventRow>>("list_audit", {
		source: source || undefined,
		action: action || undefined,
		search: useSearch(q),
		offset,
		limit: 25,
	});
	const sources: Record<string, string> = {
		web: t("Панель"),
		api: "API",
		mcp: "MCP",
		system: t("Системное событие"),
		portal: t("Кабинет"),
	};
	const stamp = new Intl.DateTimeFormat(locale, {
		dateStyle: "short",
		timeStyle: "medium",
		timeZone: "Europe/Chisinau",
	});
	return (
		<section className="panel audit-panel">
			<div className="tools">
				<input
					type="search"
					value={q}
					aria-label={t("Логин или номер записи")}
					placeholder={t("Логин или номер записи")}
					maxLength={120}
					onChange={(e) => {
						page(0);
						find(e.target.value);
					}}
				/>
				<select
					aria-label={t("Все источники")}
					value={source}
					onChange={(e) => {
						page(0);
						setSource(e.target.value);
					}}
				>
					<option value="">{t("Все источники")}</option>
					{Object.entries(sources).map(([key, name]) => (
						<option key={key} value={key}>
							{name}
						</option>
					))}
				</select>
				<select
					aria-label={t("Все действия")}
					value={action}
					onChange={(e) => {
						page(0);
						setAction(e.target.value);
					}}
				>
					<option value="">{t("Все действия")}</option>
					{Object.keys(events)
						.sort((a, b) => eventName(a).localeCompare(eventName(b), locale))
						.map((key) => (
							<option key={key} value={key}>
								{eventName(key)}
							</option>
						))}
				</select>
			</div>
			{!result ? (
				<Loading error={error} />
			) : !result.items.length ? (
				<Empty>{t("Ничего не найдено")}</Empty>
			) : (
				<>
					<div className="scroll">
						<table>
							<thead>
								<tr>
									{(
										[
											"Дата и время",
											"Пользователь",
											"Источник",
											"Действие",
											"Запись",
											"Чек",
										] as const
									).map((label) => (
										<th key={label}>{t(label)}</th>
									))}
								</tr>
							</thead>
							<tbody>
								{result.items.map((row) => (
									<tr key={row.id}>
										<td data-label={t("Дата и время")}>
											{stamp.format(row.occurred * 1000)}
										</td>
										<td data-label={t("Пользователь")}>{row.login ?? "—"}</td>
										<td data-label={t("Источник")}>
											<span className="source-name">{sources[row.source]}</span>
										</td>
										<td data-label={t("Действие")}>
											{eventName(row.action)}
											{row.change_type && (
												<small>
													{t(
														row.change_type === "create"
															? "Создание"
															: "Изменение",
													)}
												</small>
											)}
										</td>
										<td data-label={t("Запись")}>
											{row.entity_id ? `#${row.entity_id}` : "—"}
										</td>
										<td data-label={t("Чек")}>
											{row.work_id && can("works.read") ? (
												<button
													className="link"
													type="button"
													onClick={() =>
														open({ type: "details", id: row.work_id as number })
													}
												>
													#{row.work_id}
												</button>
											) : (
												(row.work_id ?? "—")
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<Pager data={result} onPage={page} />
				</>
			)}
		</section>
	);
}
