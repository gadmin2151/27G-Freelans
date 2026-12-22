import {
	ChevronLeft,
	ChevronRight,
	CircleAlert,
	Inbox,
	LoaderCircle,
	X,
} from "lucide-react";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";

export type Page =
	| "overview"
	| "works"
	| "companies"
	| "subscriptions"
	| "payments"
	| "reports"
	| "users"
	| "settings"
	| "connect";
export type Kind = "hourly" | "fixed" | "monthly";
export type Stage = "planned" | "active" | "done" | "void";
export const rights = {
	"companies.read": "Просмотр компаний и остатков",
	"companies.write": "Изменение компаний",
	"works.read": "Просмотр работ и сумм",
	"works.write": "Изменение работ и чеков",
	"subscriptions.read": "Просмотр подписок",
	"subscriptions.write": "Управление подписками",
	"payments.read": "История оплат",
	"payments.write": "Внесение оплат",
	"payments.reverse": "Отмена оплат",
	"reports.read": "Обзор и отчёты",
	"reports.export": "Выгрузка CSV и акты сверки",
};
export type Right = keyof typeof rights;
export interface User {
	id: number;
	name: string;
	login: string;
	version: number;
	admin: boolean;
	active: boolean;
	permissions: Right[];
	has_password: boolean;
	has_token: boolean;
	has_2fa: boolean;
}
export interface Session {
	user: User;
	requires: Partial<Record<Right, Right>>;
	setup: boolean;
	today: string;
	currency: string;
}
export interface Company {
	id: number;
	name: string;
	contact: string;
	rate_minor: number;
	note: string;
	archived: boolean;
	version: number;
	outstanding_minor: number;
}
interface Charge {
	id: number;
	title: string;
	client_id: number;
	payer_id: number;
	client: string;
	payer: string;
	price_minor: number;
	note: string;
	version: number;
}
export interface Work extends Charge {
	work_date: string;
	void_date: string | null;
	void_reason: string | null;
	due_date: string | null;
	state: Stage;
	kind: Kind;
	minutes: number;
	total_minor: number;
	paid_minor: number;
	overdue: boolean;
	subscription_id: number | null;
}
export interface Subscription extends Charge {
	due_date: string | null;
	location: string;
	quantity: number;
	status: "active" | "planned" | "paused" | "ended";
	monthly_minor: number;
	next_billing_date: string | null;
	days_left: number | null;
	start_date: string;
	end_date: string | null;
	next_date: string;
	due_days: number;
	active: boolean;
}
export interface Payment {
	id: number;
	title: string;
	work_id: number;
	work_date: string;
	paid_date: string;
	payer: string;
	client: string;
	amount_minor: number;
	reversed: boolean;
	note: string;
}
export interface Summary {
	count: number;
	minutes: number;
	total_minor: number;
	paid_minor: number;
	outstanding_minor: number;
	overdue_minor: number;
	overdue_count: number;
	open_count: number;
	cash_minor: number;
}
export interface Group extends Omit<Summary, "cash_minor"> {
	cash_minor?: number;
	key: string | number;
	name?: string;
}
export interface Aging {
	payer_id: number;
	payer: string;
	current_minor: number;
	days_1_7_minor: number;
	days_8_30_minor: number;
	days_31_60_minor: number;
	days_61_plus_minor: number;
	outstanding_minor: number;
}
export interface Report {
	aging: Aging[];
	totals: Summary;
	clients: Group[];
	payers: Group[];
	months: Group[];
	kinds: Group[];
}
export interface List<T> {
	items: T[];
	total: number;
	offset: number;
	limit: number;
}
export interface ColumnTotals {
	total_minor: number;
	outstanding_minor: number;
	paid_minor: number;
	minutes: number;
	quantity: number;
}
export interface TotalList<T> extends List<T> {
	totals: ColumnTotals;
}
export type Filter = {
	user_id?: number;
	company_id?: number;
	client_id?: number;
	payer_id?: number;
	from_month?: string;
	to_month?: string;
	kind?: Kind;
	state?: Stage;
	status?: string;
	subscription_id?: number;
};
export type ModalState =
	| { type: "work"; item?: Work }
	| { type: "subscription"; item?: Subscription }
	| { type: "company"; item?: Company }
	| { type: "payment"; item: Work }
	| { type: "details"; id: number }
	| { type: "profile" }
	| null;
export interface Nav {
	page: Page;
	filter: Filter;
	all?: boolean;
}
interface Store {
	session: Session;
	month: string;
	setMonth: (v: string) => void;
	nav: Nav;
	go: (page: Page, filter?: Filter, all?: boolean) => void;
	open: (next: ModalState) => void;
	companies: Company[];
	version: number;
	refresh: (text?: string, companyChanged?: boolean) => void;
	logout: () => Promise<void>;
	can: (key: Right) => boolean;
}
export const Workspace = createContext<Store | null>(null);
export function useStore() {
	const store = useContext(Workspace);
	if (!store) throw new Error("Нет активной сессии");
	return store;
}
export const kindNames: Record<Kind, string> = {
	hourly: "Почасовая",
	fixed: "Фиксированная",
	monthly: "Подписка",
};
export const stages: Record<Stage, string> = {
	planned: "Запланировано",
	active: "В работе",
	done: "Выполнено",
	void: "Отменено",
};
export const monthNames = [
	"Январь",
	"Февраль",
	"Март",
	"Апрель",
	"Май",
	"Июнь",
	"Июль",
	"Август",
	"Сентябрь",
	"Октябрь",
	"Ноябрь",
	"Декабрь",
];
export const shortMonths = [
	"Янв",
	"Фев",
	"Мар",
	"Апр",
	"Май",
	"Июн",
	"Июл",
	"Авг",
	"Сен",
	"Окт",
	"Ноя",
	"Дек",
];
export const monthNumber = (s: string) => Number(s.slice(5, 7)) - 1;
export const monthLabel = (s: string) =>
	`${monthNames[monthNumber(s)]} ${s.slice(0, 4)}`;
export const move = (s: string, n: number) =>
	new Date(Date.UTC(Number(s.slice(0, 4)), monthNumber(s) + n, 1))
		.toISOString()
		.slice(0, 7);
export const dateLabel = (s: string) =>
	s.slice(8, 10) +
	" " +
	[
		"янв",
		"фев",
		"мар",
		"апр",
		"мая",
		"июн",
		"июл",
		"авг",
		"сен",
		"окт",
		"ноя",
		"дек",
	][monthNumber(s)];
export const fullDate = (s: string) => s.split("-").reverse().join(".");
const whole = new Intl.NumberFormat("ru-RU", { useGrouping: true });
const fractional = new Intl.NumberFormat("ru-RU", {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
	useGrouping: true,
});
export const money = (n: number) =>
	(n % 100 ? fractional : whole).format(n / 100);
export const duration = (n: number) =>
	[n >= 60 ? `${Math.floor(n / 60)} ч` : "", n % 60 ? `${n % 60} мин` : ""]
		.filter(Boolean)
		.join(" ") || "0 ч";
export const textError = (e: unknown) =>
	e instanceof Error ? e.message : "Не удалось выполнить запрос";
export const range = (month: string) => ({
	from_month: month,
	to_month: month,
});

let userId: number | undefined;
let accountCurrency: string | undefined;
export type SessionResult = Omit<Session, "user"> & { user: User | null };
export class FactorRequired extends Error {}
async function post<T>(
	path: string,
	body: object,
	headers: Record<string, string>,
	signal?: AbortSignal,
): Promise<T> {
	const abort = AbortSignal.timeout(20000);
	const res = await fetch(path, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...headers },
		body: JSON.stringify(body),
		signal: signal ? AbortSignal.any([signal, abort]) : abort,
	});
	if (!res.ok) {
		const error = await res.json().catch(() => null);
		if (res.status === 428) throw new FactorRequired(error?.detail);
		if (
			(res.status === 401 &&
				(path.startsWith("/api/") || path === "/session/logout")) ||
			(res.status === 409 &&
				(error?.detail?.startsWith("Сменился") ||
					error?.detail?.startsWith("Сменилась валюта")))
		)
			window.dispatchEvent(new Event("session-expired"));
		throw new Error(error?.detail || `Ошибка сервера (${res.status})`);
	}
	return res.json();
}
export function securityAction<T>(
	action:
		| "2fa/start"
		| "2fa/enable"
		| "2fa/disable"
		| "tokens/issue"
		| "tokens/revoke",
	body: object,
) {
	return api<T>(action, body, undefined, "/session/");
}
export async function start(
	action: "start" | "login" | "logout" | "setup" | "activate" | "change",
	body: object = {},
	token?: string,
) {
	const headers: Record<string, string> = {};
	if (token) headers.Authorization = `Bearer ${token.trim()}`;
	if (userId) headers["X-WorkTask-User"] = String(userId);
	const info = await post<SessionResult>(`/session/${action}`, body, headers);
	if (action === "change" && info.currency !== accountCurrency)
		window.dispatchEvent(new Event("session-expired"));
	accountCurrency = info.currency;
	userId = info.user?.id;
	return info;
}
export function api<T>(
	method: string,
	data: object = {},
	signal?: AbortSignal,
	base: "/api/v1/" | "/session/" = "/api/v1/",
) {
	if (!userId || !accountCurrency)
		throw new Error("Сначала войдите в рабочую область");
	return post<T>(
		base + method,
		data,
		{
			"X-WorkTask-User": String(userId),
			"X-WorkTask-Currency": accountCurrency,
		},
		signal,
	);
}
export async function loadCompanies(signal: AbortSignal) {
	const rows: Company[] = [];
	for (;;) {
		const data = await api<List<Company>>(
			"list_companies",
			{ limit: 200, offset: rows.length, include_archived: true },
			signal,
		);
		rows.push(...data.items);
		if (rows.length >= data.total || !data.items.length) return rows;
	}
}
export function useQuery<T>(
	method: string,
	data: object = {},
	enabled = true,
	base: "/api/v1/" | "/session/" = "/api/v1/",
): { result?: T; error?: string } {
	const { version } = useStore();
	const key = JSON.stringify(data);
	const [state, set] = useState<{
		result?: T;
		error?: string;
		key: string;
		method: string;
	}>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: version invalidates cached data after a mutation.
	useEffect(() => {
		if (!enabled) return;
		const controller = new AbortController();
		api<T>(method, JSON.parse(key), controller.signal, base)
			.then((result) => {
				if (!controller.signal.aborted) set({ result, key, method });
			})
			.catch((e) => {
				if (!controller.signal.aborted)
					set({ error: textError(e), key, method });
			});
		return () => controller.abort();
	}, [key, method, version, enabled, base]);
	return state?.key === key && state.method === method ? state : {};
}
export function useSearch(value: string) {
	const [query, set] = useState(value);
	useEffect(() => {
		const t = setTimeout(() => set(value.trim()), 220);
		return () => clearTimeout(t);
	}, [value]);
	return query;
}
export function useMutation() {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const last = useRef({ body: "", id: "" });
	async function run(
		fn: (
			save: <T>(method: string, body: object) => Promise<T>,
		) => Promise<void>,
	) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			await fn((method, data) => {
				const body = method + JSON.stringify(data);
				if (last.current.body !== body)
					last.current = { body, id: crypto.randomUUID() };
				return api(method, { ...data, request_id: last.current.id });
			});
		} catch (e) {
			setError(textError(e));
		} finally {
			setBusy(false);
		}
	}
	return { busy, error, run };
}
export function Loading({ error }: { error?: string }) {
	const { refresh } = useStore();
	return error ? (
		<div className="empty">
			<CircleAlert />
			{error}
			<button type="button" className="link" onClick={() => refresh()}>
				Повторить
			</button>
		</div>
	) : (
		<div className="empty">
			<LoaderCircle className="spin" />
			Загрузка…
		</div>
	);
}
export function Empty({ children }: { children: ReactNode }) {
	return (
		<div className="empty">
			<Inbox size={30} strokeWidth={1.5} />
			{children}
		</div>
	);
}
export function Pager({
	data,
	onPage,
}: {
	data: List<unknown>;
	onPage: (v: number) => void;
}) {
	return data.total > data.limit ? (
		<div className="pager">
			{data.offset + 1}–{Math.min(data.offset + data.limit, data.total)} из{" "}
			{data.total}
			<button
				type="button"
				className="icon"
				aria-label="Назад"
				disabled={!data.offset}
				onClick={() => onPage(Math.max(0, data.offset - data.limit))}
			>
				<ChevronLeft />
			</button>
			<button
				type="button"
				className="icon"
				aria-label="Далее"
				disabled={data.offset + data.limit >= data.total}
				onClick={() => onPage(data.offset + data.limit)}
			>
				<ChevronRight />
			</button>
		</div>
	) : null;
}
export function Dialog({
	title,
	children,
	close,
}: {
	title: string;
	children: ReactNode;
	close: () => void;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const el = ref.current;
		el?.showModal();
		return () => el?.close();
	}, []);
	return (
		<dialog
			aria-label={title}
			ref={ref}
			onCancel={(e) => {
				e.preventDefault();
				close();
			}}
		>
			<div className="dialog-head">
				<h2>{title}</h2>
				<button
					className="icon"
					type="button"
					onClick={close}
					aria-label="Закрыть"
				>
					<X />
				</button>
			</div>
			{children}
		</dialog>
	);
}
export function CompanyName({ name }: { name: string }) {
	const badge = name
		.split(/\s+/)
		.filter((s) => !["SRL", "S.R.L.", "LLC"].includes(s.toUpperCase()))
		.map((s) => s[0])
		.join("")
		.slice(0, 2)
		.toUpperCase();
	const color = (name.codePointAt(0) ?? 0) % 7;
	return (
		<span className="company-name">
			<span aria-hidden className={`avatar a${color}`}>
				{badge || name[0]}
			</span>
			<span>{name}</span>
		</span>
	);
}
