import {
	ArrowRight,
	Check,
	Copy,
	Globe,
	KeyRound,
	LogOut,
	Plus,
	SquarePen,
	UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Password } from "./access";
import { t as access } from "./accessMessages";
import { t as base } from "./baseMessages";
import {
	api,
	configureLanguage,
	Dialog,
	Empty,
	type List,
	Loading,
	Pager,
	useMutation,
	useQuery,
	useStore,
} from "./core";
import { accountHeaders } from "./guestApi";
import { type LanguagePreference, locale } from "./i18n";
import { accountText as t } from "./portalAccountMessages";
import { p } from "./portalMessages";
import { errorText } from "./serverErrors";
import { CompanySelect } from "./worklist";
import "./portalAccounts.css";

const partnerLimit = 1000;

interface Account {
	id: number;
	company_id: number;
	company: string;
	login: string;
	active: boolean;
	allow_details: boolean;
	allow_statements: boolean;
	client_ids: number[];
	version: number;
}

function Username({ value }: { value?: string }) {
	const hint = t("От 3 до 80 знаков. Латинские буквы, цифры и символы . _ @ -");
	return (
		<div className="field">
			<label htmlFor="portal-login">{access("Логин")}</label>
			<div className="input-wrap">
				<UserRound className="input-icon" size={18} aria-hidden />
				<input
					id="portal-login"
					name="login"
					autoCapitalize="off"
					spellCheck={false}
					required
					minLength={3}
					maxLength={80}
					pattern={"[a-zA-Z0-9._@\\-]{3,80}"}
					title={hint}
					defaultValue={value}
					autoComplete={value === undefined ? "username" : "off"}
					placeholder={access("Введите логин")}
				/>
			</div>
		</div>
	);
}

function PasswordFields() {
	return (
		<>
			<Password label={access("Новый пароль")} />
			<Password confirm label={access("Повторите пароль")} />
		</>
	);
}

function checkedPassword(data: FormData) {
	const password = String(data.get("password") ?? "");
	if (password !== data.get("confirm"))
		throw new Error(access("Пароли не совпадают"));
	if (Array.from(password.trim()).length < 12)
		throw new Error(
			errorText("Введите минимум 12 символов без крайних пробелов", 422),
		);
	return password;
}

function SaveActions({
	busy,
	error,
	close,
}: {
	busy: boolean;
	error: string;
	close: () => void;
}) {
	return (
		<>
			{error && (
				<p className="wide error" role="alert">
					{error}
				</p>
			)}
			<div className="wide footer">
				<button
					type="button"
					className="secondary"
					disabled={busy}
					onClick={close}
				>
					{access("Отмена")}
				</button>
				<button type="submit" className="primary" disabled={busy}>
					{busy ? access("Подождите…") : access("Сохранить")}
				</button>
			</div>
		</>
	);
}

function PartnerPicker({
	payer,
	ids,
	onChange,
}: {
	payer: number;
	ids: number[];
	onChange: (ids: number[]) => void;
}) {
	const { companies } = useStore();
	const [search, setSearch] = useState("");
	const query = search.trim().toLocaleLowerCase(locale);
	const options = companies.filter(
		(c) =>
			!c.archived &&
			c.id !== payer &&
			c.name.toLocaleLowerCase(locale).includes(query),
	);
	const selected = new Set(ids);
	return (
		<fieldset className="wide portal-partners">
			<legend>{t("Задачи для других компаний")}</legend>
			<p className="hint">
				{t(
					"Плательщик видит все работы, которые оплачивает. Он может ставить задачи для своей компании и для выбранных ниже клиентов.",
				)}
			</p>
			<input
				type="search"
				aria-label={t("Поиск компаний")}
				placeholder={t("Поиск компаний")}
				value={search}
				onChange={(e) => setSearch(e.target.value)}
				autoComplete="off"
			/>
			<div className="portal-companies">
				{!options.length && (
					<span className="hint">{t("Компаний не найдено")}</span>
				)}
				{options.map(({ id, name }) => (
					<label key={id} className="check">
						<input
							type="checkbox"
							name="client_ids"
							value={id}
							checked={selected.has(id)}
							disabled={!selected.has(id) && selected.size >= partnerLimit}
							onChange={(e) =>
								onChange(
									e.target.checked
										? [...ids, id]
										: ids.filter((value) => value !== id),
								)
							}
						/>
						{name}
					</label>
				))}
			</div>
			<span className="hint" aria-live="polite">
				{t("Выбрано компаний · {count}", { count: ids.length })}
				{ids.length >= partnerLimit && ` / ${partnerLimit}`}
			</span>
		</fieldset>
	);
}

function AccountEditor({
	account,
	initial,
	close,
	saved,
}: {
	account: Account | null;
	initial?: number;
	close: () => void;
	saved: (company: number) => void;
}) {
	const { companies } = useStore();
	const [company, setCompany] = useState(account?.company_id ?? initial);
	const [change, setChange] = useState(!account);
	const [ids, setIds] = useState(() => {
		const clients = new Set(account?.client_ids);
		return companies
			.filter((c) => !c.archived && c.id !== company && clients.has(c.id))
			.map((c) => c.id);
	});
	const { busy, error, run } = useMutation();
	function submit(form: HTMLFormElement) {
		if (!company) return;
		const data = new FormData(form);
		void run(async () => {
			await api<Account>("save_portal_account", {
				id: account?.id,
				version: account?.version,
				company_id: company,
				login: data.get("login"),
				password: change ? checkedPassword(data) : undefined,
				active: data.has("active"),
				allow_details: data.has("allow_details"),
				allow_statements: data.has("allow_statements"),
				client_ids: ids,
			});
			saved(company);
		});
	}
	return (
		<Dialog
			title={account ? t("Изменить аккаунт") : t("Создать аккаунт")}
			close={() => {
				if (!busy) close();
			}}
		>
			<form
				className="form portal-account-editor"
				onSubmit={(e) => {
					e.preventDefault();
					submit(e.currentTarget);
				}}
			>
				<div className="field">
					{t("Компания-плательщик")}
					<CompanySelect
						required
						placeholder={t("Компания-плательщик")}
						value={company}
						disabled={!!account}
						set={(id) => {
							setCompany(id);
							setIds([]);
						}}
					/>
				</div>
				<Username value={account?.login ?? ""} />
				<p className="wide hint">
					{t("От 3 до 80 знаков. Латинские буквы, цифры и символы . _ @ -")}
				</p>
				{account && (
					<label className="check wide">
						<input
							type="checkbox"
							checked={change}
							onChange={(e) => setChange(e.target.checked)}
						/>
						{t("Задать новый пароль")}
					</label>
				)}
				{change && <PasswordFields />}
				<label className="check wide">
					<input
						type="checkbox"
						name="active"
						defaultChecked={account?.active ?? true}
					/>
					{access("Доступ включён")}
				</label>
				<label className="check wide">
					<input
						type="checkbox"
						name="allow_details"
						defaultChecked={account?.allow_details ?? true}
					/>
					{t(
						"Показывать все заметки и комментарии к работам и задачам, фотографии и файлы, включая документы",
					)}
				</label>
				<label className="check wide">
					<input
						type="checkbox"
						name="allow_statements"
						defaultChecked={account?.allow_statements ?? false}
					/>
					{p("Разрешить скачивание отправленных актов сверки")}
				</label>
				{company && (
					<PartnerPicker
						key={company}
						payer={company}
						ids={ids}
						onChange={setIds}
					/>
				)}
				{account && (
					<p className="wide hint">
						{t(
							"После сохранения плательщику нужно будет войти снова на всех устройствах.",
						)}
					</p>
				)}
				<SaveActions busy={busy} error={error} close={close} />
			</form>
		</Dialog>
	);
}

function CabinetAddress() {
	const address = `${location.origin}/#cabinet`;
	const [copied, setCopied] = useState<boolean>();
	async function copy() {
		try {
			await navigator.clipboard.writeText(address);
			setCopied(true);
		} catch {
			setCopied(false);
		}
	}
	return (
		<div className="guest-row portal-address">
			<span>{t("Адрес входа")}</span>
			<code>{address}</code>
			<button className="link" type="button" onClick={copy}>
				{copied ? <Check size={16} /> : <Copy size={16} />}
				{copied ? p("Скопировано") : p("Скопировать")}
			</button>
			{copied === false && (
				<p role="alert" className="hint">
					{p("Выделите и скопируйте ссылку вручную.")}
				</p>
			)}
		</div>
	);
}

export function PortalAccounts() {
	const { session, refresh } = useStore();
	const [company, setCompany] = useState<number>();
	const [offset, page] = useState(0);
	const [editing, edit] = useState<Account | null>();
	const { result, error } = useQuery<List<Account>>(
		"list_portal_accounts",
		{ company_id: company, limit: 20, offset },
		session.user.admin,
	);
	if (!session.user.admin) return null;
	return (
		<section className="panel guest-list portal-accounts">
			<div className="tools">
				<h2>{t("Аккаунты плательщиков")}</h2>
				<CompanySelect
					placeholder={p("Все компании")}
					value={company}
					set={(id) => {
						setCompany(id);
						page(0);
					}}
				/>
				<button type="button" className="primary" onClick={() => edit(null)}>
					<Plus size={17} />
					{t("Создать аккаунт")}
				</button>
			</div>
			<CabinetAddress />
			{!result ? (
				<Loading error={error} />
			) : (
				<>
					{!result.items.length && <Empty>{t("Нет аккаунтов")}</Empty>}
					{result.items.map((account) => (
						<div key={account.id} className="guest-row">
							<div className="guest-main">
								<strong>{account.company}</strong>
								<div className="hint">{account.login}</div>
							</div>
							<div className="guest-main hint">
								<div>
									{t("Выбрано компаний · {count}", {
										count: account.client_ids.length,
									})}
								</div>
								{[
									account.allow_details && t("Комментарии и файлы"),
									account.allow_statements && p("Акты сверки"),
								]
									.filter(Boolean)
									.join(" · ")}
							</div>
							<span className={account.active ? "status paid" : "status void"}>
								<i />
								{account.active
									? access("Доступ включён")
									: t("Доступ отключён")}
							</span>
							<button
								type="button"
								className="icon"
								aria-label={t("Изменить {login}", { login: account.login })}
								onClick={() => edit(account)}
							>
								<SquarePen />
							</button>
						</div>
					))}
					<Pager data={result} onPage={page} />
				</>
			)}
			{editing !== undefined && (
				<AccountEditor
					account={editing}
					initial={company}
					close={() => edit(undefined)}
					saved={(payer) => {
						if (!editing) {
							page(0);
							if (company) setCompany(payer);
						}
						edit(undefined);
						refresh(t("Аккаунт сохранён"));
					}}
				/>
			)}
		</section>
	);
}

// The portal uses its own cookie. Never send staff credentials or cache a password in a mutation key.
async function portalAction(
	action: "login" | "logout" | "password",
	body: object,
) {
	const signal = AbortSignal.timeout(20000);
	const headers = new Headers({
		"Content-Type": "application/json",
		...accountHeaders(),
	});
	if (action !== "login") headers.set("Authorization", "Portal session");
	let response: Response;
	try {
		response = await fetch(`/portal/${action}`, {
			method: "POST",
			credentials: "same-origin",
			mode: "same-origin",
			cache: "no-store",
			redirect: "error",
			headers,
			body: JSON.stringify(body),
			signal,
		});
	} catch {
		throw new Error(
			signal.aborted
				? base("Время ожидания истекло. Повторите запрос.")
				: base("Нет связи с сервером. Проверьте подключение."),
		);
	}
	if (response.status === 429)
		throw new Error(t("Слишком много попыток. Попробуйте позже."));
	if (response.status === 401) {
		if (action === "login")
			throw new Error(errorText("Неверный логин или пароль", 401));
		return;
	}
	if (action === "password" && response.status === 403)
		throw new Error(errorText("Проверьте текущий пароль", 403));
	const data = await response.json().catch(() => null);
	if (!response.ok) throw new Error(errorText(data?.detail, response.status));
	if (data?.ok !== true) throw new Error(base("Не удалось выполнить запрос"));
}

export function PortalLogin({ onLogin }: { onLogin: () => void }) {
	const { busy, error, run } = useMutation();
	const [preference, setPreference] = useState<LanguagePreference>();
	useEffect(() => {
		const controller = new AbortController();
		// Read only the public language preference, even if this browser also has a staff session.
		async function prepare() {
			let language: LanguagePreference = "auto";
			try {
				const res = await fetch("/session/start", {
					method: "POST",
					credentials: "omit",
					cache: "no-store",
					redirect: "error",
					signal: AbortSignal.any([
						controller.signal,
						AbortSignal.timeout(4000),
					]),
				});
				if (res.ok) language = (await res.json()).language;
			} catch {
				// A temporary preferences outage should not prevent a login attempt.
				language = "auto";
			}
			if (controller.signal.aborted) return;
			configureLanguage(language);
			setPreference(language);
		}
		void prepare();
		return () => controller.abort();
	}, []);
	if (!preference)
		return (
			<div className="empty" role="status">
				{base("Загрузка…")}
			</div>
		);
	return (
		<section className="access-page portal-login">
			<div className="access-cover" aria-hidden="true">
				<div className="landscape" />
			</div>
			<div className="access-body">
				<div className="access-content">
					<div className="wordmark">
						<img
							alt=""
							src={new URL("./logo.svg", import.meta.url).href}
							width={52}
							height={52}
						/>
						<div>
							<strong>27G Freelance</strong>
							<span>{access("Учёт работ и оплат")}</span>
						</div>
					</div>
					<form
						className="signin"
						onSubmit={(e) => {
							e.preventDefault();
							const data = new FormData(e.currentTarget);
							void run(async () => {
								await portalAction("login", {
									login: data.get("login"),
									password: data.get("current_password"),
								});
								onLogin();
							});
						}}
					>
						<h1>{t("Кабинет плательщика")}</h1>
						<p>
							{t(
								"Войдите с логином и паролем, которые вы получили от исполнителя.",
							)}
						</p>
						<Username />
						<Password current label={access("Пароль")} />
						{error && (
							<p role="alert" className="error">
								{error}
							</p>
						)}
						<button type="submit" disabled={busy} className="primary">
							{busy ? access("Подождите…") : access("Войти")}
							<ArrowRight size={17} />
						</button>
					</form>
				</div>
				<div className="server-label">
					<Globe size={14} aria-hidden />
					{location.host}
				</div>
			</div>
		</section>
	);
}

function ChangePassword({
	onExit,
	close,
}: {
	onExit: () => void;
	close: () => void;
}) {
	const { busy, error, run } = useMutation();
	return (
		<Dialog
			title={t("Сменить пароль")}
			close={() => {
				if (!busy) close();
			}}
		>
			<form
				className="form portal-password"
				onSubmit={(e) => {
					e.preventDefault();
					const data = new FormData(e.currentTarget);
					void run(async () => {
						await portalAction("password", {
							current_password: data.get("current_password"),
							password: checkedPassword(data),
						});
						onExit();
					});
				}}
			>
				<div className="wide">
					<Password current label={access("Текущий пароль")} />
				</div>
				<PasswordFields />
				<p className="wide hint">{t("После смены пароля войдите снова.")}</p>
				<SaveActions busy={busy} error={error} close={close} />
			</form>
		</Dialog>
	);
}

export function AccountMenu({ onExit }: { onExit: () => void }) {
	const [changing, setChanging] = useState(false);
	const { busy, error, run } = useMutation();
	return (
		<>
			<div className="portal-account-menu">
				<button type="button" disabled={busy} onClick={() => setChanging(true)}>
					<KeyRound size={16} aria-hidden />
					{t("Сменить пароль")}
				</button>
				<button
					type="button"
					disabled={busy}
					onClick={() =>
						void run(async () => {
							await portalAction("logout", {});
							onExit();
						})
					}
				>
					<LogOut size={16} aria-hidden />
					{access("Выйти")}
				</button>
				{error && (
					<p className="error" role="alert">
						{error}
					</p>
				)}
			</div>
			{changing && (
				<ChangePassword onExit={onExit} close={() => setChanging(false)} />
			)}
		</>
	);
}
