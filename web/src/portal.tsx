import {
	Check,
	Copy,
	Download,
	Link2,
	LoaderCircle,
	RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { t } from "./baseMessages";
import {
	api,
	configureLanguage,
	Dialog,
	duration,
	Empty,
	fullDate,
	type Kind,
	kindNames,
	type List,
	Loading,
	money,
	Pager,
	textError,
	useMutation,
	useQuery,
	useSearch,
	useStore,
} from "./core";
import { bindAccount, GrantExpired, guestPost, unavailable } from "./guestApi";
import { GuestDetails } from "./guestDetails";
import { type LanguagePreference, language, locale } from "./i18n";
import { GuestNotifications } from "./notifications";
import {
	type Balance,
	initialFilters,
	PayerFilters,
	PayerHeader,
	SelectionTotals,
} from "./payer";
import { AccountMenu, PortalAccounts, PortalLogin } from "./portalAccounts";
import { p } from "./portalMessages";
import { NewPortalTask } from "./portalTask";
import { CompanySelect, Status } from "./worklist";
import "./portal.css";

type Role = "client" | "payer";
type ResponseType = "approved" | "comment";
interface Link {
	allow_details: boolean;
	id: number;
	company: string;
	role: Role;
	expires: number;
	active: boolean;
	revoked: number | null;
	allow_statements: boolean;
}
interface Feedback {
	id: number;
	work_id: number;
	title: string;
	submitted: number;
	company: string;
	role: Role;
	current: boolean;
	message: string;
	response: ResponseType;
	link_id: number;
}

function stamp(seconds: number) {
	return new Date(seconds * 1000).toLocaleString(locale, {
		dateStyle: "medium",
		timeStyle: "short",
	});
}
const roleLabel = (role: Role) => p(role === "payer" ? "Плательщик" : "Клиент");

function IssueLink({
	initial,
	initialRole,
	close,
	issued,
}: {
	initial?: number;
	initialRole: Role;
	close: () => void;
	issued: () => void;
}) {
	const { companies } = useStore();
	const [company, setCompany] = useState(initial);
	const [role, setRole] = useState<Role>(initialRole);
	const [details, setDetails] = useState(true);
	const [docs, setDocs] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [url, setUrl] = useState("");
	const [copied, setCopied] = useState(false);
	async function issue(form: HTMLFormElement) {
		if (!company || busy) return;
		setBusy(true);
		setError("");
		try {
			const result = await api<{ token: string }>("issue_portal_link", {
				company_id: company,
				role,
				days: Number(new FormData(form).get("days")),
				allow_details: details,
				allow_statements: role === "payer" && docs,
			});
			setUrl(`${location.origin}/#portal=${result.token}`);
			issued();
		} catch (e) {
			setError(textError(e));
		} finally {
			setBusy(false);
		}
	}
	async function copy() {
		try {
			await navigator.clipboard.writeText(url);
			setCopied(true);
			setError("");
		} catch {
			setError(p("Выделите и скопируйте ссылку вручную."));
		}
	}
	return (
		<Dialog
			title={url ? p("Ссылка видна один раз") : p("Создать ссылку")}
			close={() => {
				if (!busy) close();
			}}
		>
			{url ? (
				<div className="form">
					<strong className="wide">
						{companies.find((item) => item.id === company)?.name} ·{" "}
						{roleLabel(role)}
					</strong>
					<p className="wide note">
						{p(
							"Передайте ссылку только получателю. Все, у кого она есть, смогут открыть кабинет и отправить ответ.",
						)}
					</p>
					<textarea
						className="wide"
						aria-label={p("Ссылки")}
						rows={3}
						readOnly
						spellCheck={false}
						autoComplete="off"
						value={url}
						onFocus={(e) => e.target.select()}
					/>
					{error && (
						<p className="error wide" role="alert">
							{error}
						</p>
					)}
					<div className="footer wide">
						<button type="button" className="secondary" onClick={close}>
							{p("Готово")}
						</button>
						<button type="button" className="primary" onClick={copy}>
							{copied ? <Check size={17} /> : <Copy size={17} />}
							{copied ? p("Скопировано") : p("Скопировать")}
						</button>
					</div>
				</div>
			) : (
				<form
					className="form"
					onSubmit={(e) => {
						e.preventDefault();
						void issue(e.currentTarget);
					}}
				>
					<div className="field wide">
						{p("Выберите компанию")}
						<CompanySelect
							placeholder={p("Выберите компанию")}
							required
							value={company}
							set={setCompany}
							disabled={busy}
						/>
					</div>
					<label>
						{p("Роль")}
						<select
							value={role}
							disabled={busy}
							onChange={(e) => {
								setRole(e.target.value === "client" ? "client" : "payer");
								setDocs(false);
							}}
						>
							<option value="client">{p("Клиент")}</option>
							<option value="payer">{p("Плательщик")}</option>
						</select>
					</label>
					<label>
						{p("Срок в днях")}
						<input
							name="days"
							type="number"
							disabled={busy}
							required
							min={1}
							max={90}
							defaultValue={7}
						/>
					</label>
					<p className="note wide">
						{role === "client"
							? p(
									"Все выполненные работы и время для этого клиента без цен, платежей и данных посредников.",
								)
							: p(
									"Компания увидит, сколько ей осталось оплатить за себя и за других клиентов, их названия, суммы и историю оплат.",
								)}
					</p>
					<label className="check wide">
						<input
							type="checkbox"
							disabled={busy}
							checked={details}
							onChange={(e) => setDetails(e.target.checked)}
						/>
						{p("Открыть материалы и задачи в работе")}
					</label>
					{details && (
						<p className="hint wide">
							{p(
								"Получатель увидит все комментарии и вложения, включая договоры и подтверждения оплаты, и сможет оспаривать работы.",
							)}
						</p>
					)}
					{role === "payer" && (
						<label className="check wide">
							<input
								type="checkbox"
								disabled={busy}
								checked={docs}
								onChange={(e) => setDocs(e.target.checked)}
							/>
							{p("Разрешить скачивание отправленных актов сверки")}
						</label>
					)}
					{error && (
						<p className="error wide" role="alert">
							{error}
						</p>
					)}
					<div className="footer wide">
						<button
							type="button"
							disabled={busy}
							className="secondary"
							onClick={close}
						>
							{p("Отмена")}
						</button>
						<button
							type="submit"
							disabled={busy || !company}
							className="primary"
						>
							{p("Создать ссылку")}
						</button>
					</div>
				</form>
			)}
		</Dialog>
	);
}

export function PortalAdmin() {
	const { open, refresh, nav } = useStore();
	const [company, setCompany] = useState(nav.filter.payer_id);
	const [offset, page] = useState(0);
	const [section, setSection] = useState<"links" | "feedback" | "accounts">(
		"links",
	);
	const feedback = section === "feedback";
	const accounts = section === "accounts";
	const [permission, setPermission] = useState<Link>();
	const [issuing, showIssue] = useState<Role | undefined>(
		nav.filter.payer_id ? "payer" : undefined,
	);
	const [target, revoke] = useState<Link>();
	const { busy, error, run } = useMutation();
	const query = useQuery<List<Link | Feedback>>(
		feedback ? "list_portal_feedback" : "list_portal_links",
		{ company_id: company, offset },
		!accounts,
	);
	function choose(v: boolean) {
		setSection(v ? "feedback" : "links");
		page(0);
	}
	return (
		<div className="panel guest-list">
			<div className="tools">
				<div className="segments">
					<button
						type="button"
						aria-pressed={section === "links"}
						onClick={() => choose(false)}
					>
						{p("Ссылки")}
					</button>
					<button
						type="button"
						aria-pressed={feedback}
						onClick={() => choose(true)}
					>
						{p("Ответы")}
					</button>
					<button
						type="button"
						aria-pressed={accounts}
						onClick={() => setSection("accounts")}
					>
						{p("Аккаунты")}
					</button>
				</div>
				{!accounts && (
					<>
						<CompanySelect
							placeholder={p("Все компании")}
							value={company}
							set={(id) => {
								setCompany(id);
								page(0);
							}}
						/>
						<button
							type="button"
							className="icon"
							aria-label={p("Обновить")}
							onClick={() => refresh()}
						>
							<RefreshCw />
						</button>
						<button
							type="button"
							className="primary"
							onClick={() => showIssue("client")}
						>
							<Link2 size={17} />
							{p("Создать ссылку")}
						</button>
					</>
				)}
			</div>
			{accounts ? (
				<PortalAccounts />
			) : !query.result ? (
				<Loading error={query.error} />
			) : (
				<>
					{!query.result.items.length && (
						<Empty>{feedback ? p("Нет ответов") : p("Нет ссылок")}</Empty>
					)}
					{query.result.items.map((r) => (
						<div className="guest-row" key={r.id}>
							<div className="guest-main">
								<strong>{r.company}</strong>
								<div className="hint">
									{roleLabel(r.role)} · #{"link_id" in r ? r.link_id : r.id}
								</div>
							</div>
							{"response" in r ? (
								<>
									<div className="guest-main">
										<div>
											{r.title} · {stamp(r.submitted)}
										</div>
										<strong>
											{r.response === "approved"
												? p("Работа подтверждена")
												: p("Замечание")}
										</strong>
										{r.message && <p className="note">{r.message}</p>}
										{!r.current && (
											<span className="hint"> · {p("Предыдущая версия")}</span>
										)}
									</div>
									<button
										className="link"
										type="button"
										onClick={() => open({ type: "details", id: r.work_id })}
									>
										{p("Открыть чек")} #{r.work_id}
									</button>
								</>
							) : (
								<>
									<div className="guest-main">
										<div>
											{p("Доступ до {date}", { date: stamp(r.expires) })}
										</div>
										{r.allow_statements && (
											<span className="hint">{p("Акты сверки")} · PDF</span>
										)}
									</div>
									{r.active && (
										<button
											type="button"
											className="link"
											onClick={() => setPermission(r)}
										>
											{r.allow_details
												? p("Закрыть материалы")
												: p("Открыть материалы")}
										</button>
									)}
									{r.active ? (
										<button
											className="secondary"
											type="button"
											onClick={() => revoke(r)}
										>
											{p("Отозвать")}
										</button>
									) : (
										<span className="status void">
											{r.revoked ? p("Отозвана") : p("Срок истёк")}
										</span>
									)}
								</>
							)}
						</div>
					))}
					<Pager data={query.result} onPage={page} />
				</>
			)}
			{issuing && (
				<IssueLink
					initial={company}
					initialRole={issuing}
					close={() => showIssue(undefined)}
					issued={() => {
						choose(false);
						refresh();
					}}
				/>
			)}
			{permission && (
				<Dialog
					title={
						permission.allow_details
							? p("Закрыть материалы")
							: p("Открыть материалы")
					}
					close={() => setPermission(undefined)}
				>
					<div className="details">
						<strong>
							{permission.company} · {roleLabel(permission.role)} · #
							{permission.id}
						</strong>
						<p className="note">
							{permission.allow_details
								? p(
										"Останется доступ к списку выполненных работ без материалов.",
									)
								: p(
										"Получатель увидит все комментарии и вложения, включая договоры и подтверждения оплаты, и сможет оспаривать работы.",
									)}
						</p>
						{error && (
							<p className="error" role="alert">
								{error}
							</p>
						)}
						<div className="footer">
							<button
								type="button"
								className="secondary"
								disabled={busy}
								onClick={() => setPermission(undefined)}
							>
								{p("Отмена")}
							</button>
							<button
								type="button"
								className="primary"
								disabled={busy}
								onClick={() =>
									run(async (save) => {
										await save("set_portal_details", {
											id: permission.id,
											allow_details: !permission.allow_details,
										});
										setPermission(undefined);
										refresh();
									})
								}
							>
								{p("Подтвердить")}
							</button>
						</div>
					</div>
				</Dialog>
			)}
			{target && (
				<Dialog title={p("Отозвать ссылку?")} close={() => revoke(undefined)}>
					<div className="details">
						<p>
							{target.company} · {roleLabel(target.role)} · #{target.id}
						</p>
						{error && (
							<p className="error" role="alert">
								{error}
							</p>
						)}
						<div className="footer">
							<button
								className="secondary"
								type="button"
								onClick={() => revoke(undefined)}
							>
								{p("Отмена")}
							</button>
							<button
								className="primary"
								type="button"
								disabled={busy}
								onClick={() =>
									run(async (save) => {
										await save("revoke_portal_link", { id: target.id });
										revoke(undefined);
										refresh();
									})
								}
							>
								{p("Отозвать")}
							</button>
						</div>
					</div>
				</Dialog>
			)}
		</div>
	);
}

type Section = "active" | "works" | "payments" | "statements";
interface GuestWork {
	client?: string;
	disputed?: boolean;
	id: number;
	version: number;
	title: string;
	work_date: string;
	minutes: number;
	kind: Kind;
	response: ResponseType | null;
	message: string | null;
}
interface BilledWork extends GuestWork {
	scope: "direct" | "partner";
	outstanding_minor: number;
	overdue: boolean;
	client: string;
	total_minor: number;
	paid_minor: number;
	due_date: string | null;
}
interface GuestPayment {
	id: number;
	paid_date: string;
	amount_minor: number;
	work_id: number;
	title: string;
	client: string;
}
interface GuestStatement {
	id: number;
	from_date: string;
	to_date: string;
	revision: number;
	closing_minor: number;
	currency: string;
}
interface GuestView
	extends List<GuestWork | BilledWork | GuestPayment | GuestStatement> {
	role: Role;
	company: string;
	language: LanguagePreference;
	allow_details: boolean;
	account_id?: number;
	clients?: { id: number; name: string }[];
	allow_statements: boolean;
	expires: number;
	currency?: string;
	balance?: Balance;
	summary?: Balance;
}

function Reply({
	item,
	send,
	busy,
	error,
	close,
}: {
	item: GuestWork;
	send: (response: ResponseType, msg: string) => void;
	busy: boolean;
	error: string;
	close: () => void;
}) {
	const [message, setMessage] = useState("");
	return (
		<Dialog title={p("Ответить")} close={close}>
			<div className="form">
				<strong className="wide">
					{item.title} · {fullDate(item.work_date)}
				</strong>
				<p className="hint wide">
					{p(
						"Можно ответить один раз для этой версии работы. Ответ не изменит сумму и статус оплаты.",
					)}
				</p>
				<label className="wide">
					{p("Текст замечания")}
					<textarea
						rows={3}
						maxLength={1000}
						value={message}
						disabled={busy}
						onChange={(e) => setMessage(e.target.value)}
					/>
				</label>
				{error && (
					<p className="wide error" role="alert">
						{error}
					</p>
				)}
				<div className="footer wide">
					<button
						type="button"
						className="secondary"
						disabled={busy || !message.trim()}
						onClick={() => send("comment", message.trim())}
					>
						{p("Оставить замечание")}
					</button>
					<button
						type="button"
						className="primary"
						disabled={busy || !!message.trim()}
						onClick={() => send("approved", "")}
					>
						{p("Подтвердить работу")}
					</button>
				</div>
			</div>
		</Dialog>
	);
}

async function downloadStatement(token: string, id: number) {
	const result = await guestPost<{ filename: string; pdf_base64: string }>(
		token,
		"statement",
		{ id, language },
	);
	const file = Uint8Array.from(atob(result.pdf_base64), (char) =>
		char.charCodeAt(0),
	);
	const a = document.createElement("a");
	a.href = URL.createObjectURL(new Blob([file], { type: "application/pdf" }));
	a.download = result.filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function GuestItem({
	details,
	active,
	item,
	currency,
	busy,
	download,
	respond,
}: {
	item: GuestView["items"][number];
	details?: (id: number) => void;
	active: boolean;
	currency?: string;
	busy: boolean;
	download: (id: number) => void;
	respond: (work: GuestWork) => void;
}) {
	if ("paid_date" in item)
		return (
			<>
				<div className="guest-main">
					<strong>{item.title}</strong>
					<div className="hint">
						{fullDate(item.paid_date)} · {item.client} · #{item.work_id}
					</div>
				</div>
				<strong>
					{money(item.amount_minor)} {currency}
				</strong>
			</>
		);
	if ("from_date" in item)
		return (
			<>
				<div className="guest-main">
					<strong>
						{fullDate(item.from_date)} — {fullDate(item.to_date)} · #{item.id}
					</strong>
					<div className="hint">
						{p("Остаток")} {money(item.closing_minor)} {item.currency}
					</div>
				</div>
				<button
					className="secondary"
					type="button"
					disabled={busy}
					onClick={() => download(item.id)}
				>
					<Download size={17} />
					PDF
				</button>
			</>
		);
	return (
		<>
			<div className="guest-main">
				{details ? (
					<button
						className="link guest-title"
						type="button"
						onClick={() => details(item.id)}
					>
						{item.title}
					</button>
				) : (
					<strong>{item.title}</strong>
				)}
				{active && item.client && (
					<div className="guest-party">
						{p("Для {company}", { company: item.client })}
					</div>
				)}
				{"total_minor" in item && (
					<div className="guest-party">
						{item.scope === "direct"
							? p("Для нас")
							: p("Для {company}", { company: item.client })}
					</div>
				)}
				<div className="hint">
					#{item.id} · {fullDate(item.work_date)}
					{!active && ` · ${kindNames[item.kind]}`}
					{item.minutes > 0 && ` · ${duration(item.minutes)}`}
				</div>
				{item.response === "comment" && <p className="note">{item.message}</p>}
			</div>
			{"total_minor" in item && (
				<div className="guest-charges">
					<div className="guest-due">
						<Status work={{ ...item, disputed: false, state: "done" }} />
						<strong>
							{money(item.outstanding_minor || item.total_minor)} {currency}
						</strong>
					</div>
					{item.paid_minor > 0 && item.outstanding_minor > 0 && (
						<div className="hint">
							{p("Оплачено")} {money(item.paid_minor)} {t("из")}{" "}
							{money(item.total_minor)} {currency}
						</div>
					)}
					{item.outstanding_minor > 0 && (
						<div className="hint">
							{item.due_date
								? `${p("Срок оплаты")} ${fullDate(item.due_date)}`
								: p("Без срока оплаты")}
						</div>
					)}
				</div>
			)}
			{active ? (
				<span className="status waiting">{p("В работе")}</span>
			) : item.disputed ? (
				<span className="status disputed">{p("Оспорено")}</span>
			) : item.response ? (
				<span
					className={`status ${item.response === "approved" ? "paid" : "waiting"}`}
				>
					{item.response === "approved"
						? p("Работа подтверждена")
						: p("Замечание")}
				</span>
			) : (
				<button
					className="secondary"
					type="button"
					disabled={busy}
					onClick={() => respond(item)}
				>
					{p("Ответить")}
				</button>
			)}
		</>
	);
}

export function PortalView() {
	const permanent = location.hash === "#cabinet";
	const [login, setLogin] = useState(false);
	const exit = useCallback(() => {
		bindAccount();
		setLogin(true);
	}, []);
	if (permanent && login)
		return <PortalLogin onLogin={() => setLogin(false)} />;
	const token = permanent ? "session" : location.hash.slice("#portal=".length);
	return (
		<PortalContent
			token={!permanent && token === "session" ? "" : token}
			exit={exit}
		/>
	);
}

function PortalContent({ token, exit }: { token: string; exit: () => void }) {
	const [selected, details] = useState<number>();
	const [creating, create] = useState(false);
	const [section, select] = useState<Section>("works");
	const [offset, page] = useState(0);
	const [filters, setFilters] = useState(initialFilters);
	const search = useSearch(filters.search);
	const { scope, status, month } = filters;
	const home = scope === "all" && status === "outstanding" && !month && !search;
	const query = JSON.stringify(
		section !== "works"
			? { section, offset }
			: home
				? { section: "home", offset }
				: { section, offset, scope, status, month: month || undefined, search },
	);
	const [result, show] = useState<{
		query: string;
		version: number;
		data: GuestView;
	}>();
	const data = result?.data;
	function filter(next: typeof initialFilters) {
		setFilters(next);
		page(0);
	}
	const [fetchError, fail] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [target, reply] = useState<GuestWork>();
	const [version, reload] = useState(0);
	const denied = useCallback(() => {
		if (token === "session") {
			exit();
			return;
		}
		show(undefined);
		fail(unavailable());
		reply(undefined);
		details(undefined);
		create(false);
	}, [exit, token]);
	function refresh() {
		reload((v) => v + 1);
	}
	const loading =
		result?.query !== query ||
		result?.version !== version ||
		(section === "works" && filters.search.trim() !== search);
	useEffect(() => {
		const controller = new AbortController();
		fail("");
		setError("");
		reply(undefined);
		guestPost<GuestView>(token, "view", JSON.parse(query), controller.signal)
			.then((data) => {
				if (controller.signal.aborted) return;
				configureLanguage(data.language);
				bindAccount(data.account_id);
				if (offset && offset >= data.total) {
					page(0);
					return;
				}
				show({ data, query, version });
			})
			.catch((e) => {
				if (!controller.signal.aborted) {
					if (e instanceof GrantExpired) {
						denied();
						return;
					}
					show(undefined);
					fail(textError(e));
				}
			});
		return () => controller.abort();
	}, [token, query, offset, version, denied]);
	useEffect(() => {
		if (!data) return;
		function expire() {
			if (data && Date.now() >= data.expires * 1000) {
				denied();
			}
		}
		const interval = setInterval(expire, 10000);
		document.addEventListener("visibilitychange", expire);
		return () => {
			clearInterval(interval);
			document.removeEventListener("visibilitychange", expire);
		};
	}, [data, denied]);
	async function act(fn: () => Promise<void>) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			await fn();
		} catch (e) {
			if (e instanceof GrantExpired) {
				denied();
			} else setError(textError(e));
		} finally {
			setBusy(false);
		}
	}
	function send(response: ResponseType, message: string) {
		if (target)
			void act(async () => {
				await guestPost(token, "respond", {
					work_id: target.id,
					version: target.version,
					response,
					message,
				});
				reply(undefined);
				refresh();
			});
	}
	function tab(id: Section, label: string) {
		return (
			<button
				type="button"
				disabled={busy}
				aria-pressed={section === id}
				onClick={() => {
					select(id);
					page(0);
				}}
			>
				{label}
			</button>
		);
	}
	return (
		<main className="guest-view">
			<div className="guest-head">
				<div className="guest-brand">
					<img
						width="36"
						height="36"
						src={new URL("./logo.svg", import.meta.url).href}
						alt=""
					/>
					27G Freelance
					{data?.allow_details && (
						<GuestNotifications
							token={token}
							version={version}
							openWork={details}
							denied={denied}
						/>
					)}
					{data?.account_id && <AccountMenu onExit={exit} />}
				</div>
				{data && (
					<>
						<h1>{data.company}</h1>
						<div>
							{roleLabel(data.role)} ·{" "}
							{p(data.account_id ? "Сеанс до {date}" : "Доступ до {date}", {
								date: stamp(data.expires),
							})}
						</div>
					</>
				)}
				{section !== "active" && data?.balance && data.currency && (
					<PayerHeader
						byClient={section === "works"}
						balance={data.balance}
						currency={data.currency}
					/>
				)}
			</div>
			{fetchError ? (
				<div className="empty" role="alert">
					{fetchError}
					<button className="link" type="button" onClick={refresh}>
						{t("Повторить")}
					</button>
				</div>
			) : !data ? (
				<div className="empty">
					<LoaderCircle className="spin" />
					{t("Загрузка…")}
				</div>
			) : (
				<div className="panel guest-list">
					<div className="tools">
						{data.role === "payer" || data.allow_details ? (
							<div className="segments">
								{tab("works", p("Выполненные работы"))}
								{(data.allow_details || data.account_id) &&
									tab("active", p("В работе"))}
								{data.role === "payer" && tab("payments", t("Оплаты"))}
								{data.allow_statements && tab("statements", p("Акты сверки"))}
							</div>
						) : (
							<h2>{p("Выполненные работы")}</h2>
						)}
						{data.account_id && (
							<button
								type="button"
								className="primary"
								onClick={() => create(true)}
								disabled={busy}
							>
								{p("Новая задача")}
							</button>
						)}
						<button
							type="button"
							className="icon"
							aria-label={p("Обновить")}
							disabled={busy}
							onClick={refresh}
						>
							<RefreshCw />
						</button>
					</div>
					{!target && error && (
						<p className="error" role="alert">
							{error}
						</p>
					)}
					{data.role === "payer" && section === "works" && (
						<PayerFilters value={filters} set={filter} disabled={busy} />
					)}
					{loading ? (
						<div className="empty" role="status">
							<LoaderCircle className="spin" />
							{t("Загрузка…")}
						</div>
					) : (
						<>
							{data.summary && data.currency && (
								<SelectionTotals
									summary={data.summary}
									currency={data.currency}
								/>
							)}
							{!data.items.length && (
								<Empty>
									{data.summary && home ? (
										<>
											{p("Нет работ к оплате")}
											<button
												type="button"
												className="link"
												onClick={() =>
													filter({ ...initialFilters, status: "all" })
												}
											>
												{p("Показать все работы")}
											</button>
										</>
									) : (
										p("Нет записей")
									)}
								</Empty>
							)}
							{data.items.map((item) => (
								<div className="guest-row" key={item.id}>
									<GuestItem
										item={item}
										active={section === "active"}
										details={data.allow_details ? details : undefined}
										currency={data.currency}
										busy={busy}
										download={(id) => act(() => downloadStatement(token, id))}
										respond={(work) => {
											setError("");
											reply(work);
										}}
									/>
								</div>
							))}
							<Pager data={data} onPage={page} />
						</>
					)}
				</div>
			)}
			{selected && data?.allow_details && (
				<GuestDetails
					key={selected}
					token={token}
					workId={selected}
					close={() => {
						details(undefined);
						refresh();
					}}
					denied={denied}
				/>
			)}
			{creating && data?.account_id && data.clients && (
				<NewPortalTask
					clients={data.clients}
					denied={denied}
					close={() => create(false)}
					created={() => {
						create(false);
						select("active");
						page(0);
						refresh();
					}}
				/>
			)}
			{target && (
				<Reply
					item={target}
					send={send}
					busy={busy}
					error={error}
					close={() => {
						if (!busy) {
							reply(undefined);
							setError("");
						}
					}}
				/>
			)}
		</main>
	);
}
