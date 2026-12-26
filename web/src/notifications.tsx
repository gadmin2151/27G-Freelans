import { Bell, ChevronRight, LoaderCircle } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { t as base } from "./baseMessages";
import {
	api,
	Dialog,
	Empty,
	type List,
	Pager,
	textError,
	useStore,
} from "./core";
import { GrantExpired, guestPost } from "./guestApi";
import { locale, translator } from "./i18n";
import { p } from "./portalMessages";
import "./notifications.css";

const t = translator({
	"Задача отменена": ["Sarcină anulată", "Task cancelled"],
	Уведомления: ["Notificări", "Notifications"],
	"Непрочитанных · {count}": ["Necitite · {count}", "Unread · {count}"],
	"Нет уведомлений": ["Nu există notificări", "No notifications yet"],
	"Новая заявка": ["Solicitare nouă", "New request"],
	"Клиент оспорил задачу": [
		"Clientul a contestat sarcina",
		"Client disputed the task",
	],
	"Не прочитано": ["Necitit", "Unread"],
	"Работа обновлена": ["Lucrare actualizată", "Work updated"],
	"Работа выполнена": ["Lucrare finalizată", "Work completed"],
	"Добавлен файл": ["Fișier adăugat", "File added"],
	"Новый комментарий": ["Comentariu nou", "New comment"],
	"Задача в чеке": ["Sarcină inclusă în factură", "Task on the invoice"],
});
const descriptions = {
	cancelled: "Задача отменена",
	updated: "Работа обновлена",
	completed: "Работа выполнена",
	file: "Добавлен файл",
	comment: "Новый комментарий",
	task: "Задача в чеке",
} as const;
const refreshInterval = 25_000;

interface Notice {
	work_id: number;
	title: string;
	created: number;
	read: boolean;
}
type StaffNotice = Notice & {
	client: string;
	payer: string;
	kind: "request" | "dispute";
};
type GuestNotice = Notice & {
	id: number;
	kind: keyof typeof descriptions;
	reply?: string | null;
};
type Row = StaffNotice | GuestNotice;
type Inbox = List<Row> & { unread: number };
type OpenWork = (id: number) => void;
type GuestProps = {
	openWork: OpenWork;
	token: string;
	denied: () => void;
	version?: number;
};

function describe(row: Row) {
	if ("id" in row) return t(descriptions[row.kind]);
	return [
		t(row.kind === "dispute" ? "Клиент оспорил задачу" : "Новая заявка"),
		`${p("Клиент")} · ${row.client}`,
		row.payer !== row.client && `${p("Плательщик")} · ${row.payer}`,
	]
		.filter(Boolean)
		.join(" · ");
}

function useInbox(
	token: string | undefined,
	offset: number | null,
	version: number,
	paused: boolean,
	denied?: () => void,
) {
	const [result, setResult] = useState<Inbox>();
	const [error, setError] = useState("");
	const [attempt, retry] = useState(0);
	const expire = useEffectEvent(() => denied?.());
	const limit = offset === null ? 1 : 10;

	// biome-ignore lint/correctness/useExhaustiveDependencies: version and attempt invalidate the current page after writes and retries.
	useEffect(() => {
		if (paused) return;
		let pending: AbortController | undefined;
		let timer: number | undefined;
		function stop() {
			window.clearTimeout(timer);
			pending?.abort();
			pending = undefined;
		}
		async function load() {
			if (document.hidden) {
				stop();
				return;
			}
			if (pending) return;
			window.clearTimeout(timer);
			pending = new AbortController();
			const { signal } = pending;
			try {
				const body = { limit, offset: offset ?? 0 };
				const data =
					token === undefined
						? await api<Inbox>("list_task_notifications", body, signal)
						: await guestPost<Inbox>(token, "notifications", body, signal);
				if (signal.aborted) return;
				setResult(data);
				setError("");
			} catch (e) {
				if (signal.aborted) return;
				if (e instanceof GrantExpired) {
					stop();
					setResult(undefined);
					expire();
					return;
				}
				setError(
					token === undefined
						? textError(e)
						: p("Не удалось выполнить запрос. Повторите попытку."),
				);
			} finally {
				if (!signal.aborted) {
					pending = undefined;
					timer = window.setTimeout(load, refreshInterval);
				}
			}
		}
		document.addEventListener("visibilitychange", load);
		window.addEventListener("focus", load);
		void load();
		return () => {
			stop();
			document.removeEventListener("visibilitychange", load);
			window.removeEventListener("focus", load);
		};
	}, [attempt, limit, offset, version, token, paused]);

	return {
		unread: result?.unread ?? 0,
		data:
			result?.offset === offset && result.limit === limit ? result : undefined,
		error,
		reload: () => {
			setError("");
			retry((value) => value + 1);
		},
	};
}

function Notifications({
	token,
	denied,
	version = 0,
	openWork,
}: Partial<GuestProps> & { openWork: OpenWork }) {
	const [offset, page] = useState<number | null>(null);
	const [busy, setBusy] = useState(false);
	const [cancelled, receipt] = useState<GuestNotice>();
	const [readError, setReadError] = useState("");
	const active = useRef<AbortController | null>(null);
	const { data, unread, error, reload } = useInbox(
		token,
		offset,
		version,
		busy,
		denied,
	);
	useEffect(() => () => active.current?.abort(), []);

	function close() {
		setReadError("");
		page(null);
	}

	async function visit(row: Row) {
		if (active.current) return;
		if (!row.read) {
			active.current = new AbortController();
			const { signal } = active.current;
			setBusy(true);
			setReadError("");
			try {
				if (token !== undefined && "id" in row)
					await guestPost(token, "read_notification", { id: row.id }, signal);
				else if (token === undefined)
					await api(
						"read_task_notification",
						{ work_id: row.work_id, kind: row.kind },
						signal,
					);
				if (signal.aborted) return;
			} catch (e) {
				if (signal.aborted) return;
				if (e instanceof GrantExpired) denied?.();
				else
					setReadError(
						token === undefined
							? textError(e)
							: p("Не удалось выполнить запрос. Повторите попытку."),
					);
				return;
			} finally {
				active.current = null;
				if (!signal.aborted) setBusy(false);
			}
		}
		close();
		if (row.kind === "cancelled") receipt(row);
		else openWork(row.work_id);
	}

	const count = t("Непрочитанных · {count}", { count: unread });
	return (
		<>
			<button
				type="button"
				className="notification-bell"
				aria-label={t("Уведомления")}
				aria-haspopup="dialog"
				aria-description={count}
				title={count}
				onClick={() => page(0)}
			>
				<Bell size={18} aria-hidden />
				{unread > 0 && (
					<span className="notification-count">
						{unread > 99 ? "99+" : unread}
					</span>
				)}
			</button>
			{cancelled && (
				<Dialog title={t("Задача отменена")} close={() => receipt(undefined)}>
					<div className="details">
						<strong>
							#{cancelled.work_id} · {cancelled.title}
						</strong>
						{cancelled.reply && <p className="note">{cancelled.reply}</p>}
					</div>
				</Dialog>
			)}
			{offset !== null && (
				<Dialog
					title={t("Уведомления")}
					close={() => {
						if (!busy) close();
					}}
				>
					<div className="notification-panel">
						{readError && (
							<p className="error" role="alert">
								{readError}
							</p>
						)}
						{error ? (
							<div className="empty">
								<p role="alert">{error}</p>
								<button type="button" className="link" onClick={reload}>
									{base("Повторить")}
								</button>
							</div>
						) : !data ? (
							<div className="empty">
								<LoaderCircle className="spin" />
								{base("Загрузка…")}
							</div>
						) : !data.items.length ? (
							<Empty>{t("Нет уведомлений")}</Empty>
						) : (
							<>
								<span className="hint">{count}</span>
								<div className="notification-list" key={data.offset}>
									{data.items.map((row) => (
										<button
											key={"id" in row ? row.id : `${row.kind}-${row.work_id}`}
											type="button"
											data-work-id={row.work_id}
											data-kind={row.kind}
											aria-description={
												row.read ? undefined : t("Не прочитано")
											}
											disabled={busy}
											className={
												row.read
													? "notification-row"
													: "notification-row unread"
											}
											onClick={() => void visit(row)}
										>
											<span>
												<small>{describe(row)}</small>
												<strong>{row.title}</strong>
												<small>
													#{row.work_id} ·{" "}
													{new Date(row.created * 1000).toLocaleString(locale, {
														dateStyle: "medium",
														timeStyle: "short",
													})}
												</small>
											</span>
											<ChevronRight size={16} aria-hidden />
										</button>
									))}
								</div>
								<Pager
									data={data}
									onPage={(value) => {
										if (!busy) {
											setReadError("");
											page(value);
										}
									}}
								/>
							</>
						)}
					</div>
				</Dialog>
			)}
		</>
	);
}

export function StaffNotifications({ openWork }: { openWork: OpenWork }) {
	const { can, version } = useStore();
	return can("works.write") ? (
		<Notifications openWork={openWork} version={version} />
	) : null;
}

export function GuestNotifications(props: GuestProps) {
	return <Notifications {...props} />;
}
