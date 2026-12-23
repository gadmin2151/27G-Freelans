import {
	ArrowRight,
	Check,
	Copy,
	Eye,
	EyeOff,
	FileKey2,
	Globe,
	KeyRound,
	LockKeyhole,
	LogOut,
	Plus,
	Search,
	ShieldCheck,
	SquarePen,
	UserRound,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import {
	api,
	Dialog,
	Empty,
	FactorRequired,
	type List,
	Loading,
	Pager,
	type Right,
	rights,
	type SessionResult,
	start,
	type User,
	useMutation,
	useQuery,
	useSearch,
	useStore,
} from "./core";
import { FactorCode, TwoFactor } from "./twofactor";

export function Password({
	current = false,
	confirm = false,
	label,
}: {
	current?: boolean;
	confirm?: boolean;
	label: string;
}) {
	const [show, toggle] = useState(false);
	const name = confirm ? "confirm" : current ? "current_password" : "password";
	return (
		<div className="field">
			<label htmlFor={name}>{label}</label>
			<div className="input-wrap">
				{current && (
					<LockKeyhole className="input-icon" size={18} aria-hidden />
				)}
				<input
					id={name}
					type={show ? "text" : "password"}
					name={name}
					required
					minLength={current ? 1 : 12}
					maxLength={256}
					autoComplete={current ? "current-password" : "new-password"}
					placeholder={
						current
							? "Введите пароль"
							: confirm
								? "Ещё раз"
								: "Минимум 12 символов"
					}
				/>
				<button
					type="button"
					className="icon"
					aria-label={show ? "Скрыть пароль" : "Показать пароль"}
					aria-pressed={show}
					onClick={() => toggle(!show)}
				>
					{show ? <EyeOff /> : <Eye />}
				</button>
			</div>
		</div>
	);
}
function newPassword(data: FormData) {
	const password = String(data.get("password"));
	if (password !== data.get("confirm")) throw new Error("Пароли не совпадают");
	return password;
}
function NewPassword() {
	return (
		<>
			<Password label="Новый пароль" />
			<Password label="Повторите пароль" confirm />
		</>
	);
}
function Warning({ error }: { error: string }) {
	return error ? (
		<p role="alert" className="error wide">
			{error}
		</p>
	) : null;
}

export function SignIn({
	setup,
	onLogin,
}: {
	setup: boolean;
	onLogin: (s: SessionResult) => Promise<void>;
}) {
	const [activate, set] = useState(false);
	const [challenge, requireCode] = useState(false);
	const [key, setKey] = useState("");
	const action = activate ? "activate" : setup ? "setup" : "login";
	const { run, busy, error } = useMutation();
	function submit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const data = new FormData(e.currentTarget);
		run(async () => {
			const body =
				action === "login"
					? { login: data.get("login"), password: data.get("current_password") }
					: action === "activate"
						? {
								code: String(data.get("code")).trim(),
								password: newPassword(data),
							}
						: { password: newPassword(data) };
			try {
				await onLogin(
					await start(
						action,
						{ ...body, otp: data.get("otp") },
						action === "setup" ? key : undefined,
					),
				);
			} catch (err) {
				if (err instanceof FactorRequired) requireCode(true);
				else throw err;
			}
		});
	}
	return (
		<section className="access-page">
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
							<span>Учёт работ и оплат</span>
						</div>
					</div>
					<form className="signin" onSubmit={submit} key={action}>
						<h1>
							{action === "setup"
								? "Первый вход"
								: activate
									? "Активация доступа"
									: "Вход в систему"}
						</h1>
						{action === "setup" ? (
							<>
								<p>
									Установите пароль для администратора <strong>gadmin</strong>.
									Ключ владельца нужен только при настройке.
								</p>
								<div className="field">
									<label htmlFor="owner">Ключ владельца</label>
									<div className="input-wrap">
										<input
											id="owner"
											type="password"
											required
											autoComplete="off"
											value={key}
											placeholder="Вставьте ключ или выберите файл"
											onChange={(e) => setKey(e.target.value)}
										/>
										<label className="upload" title="Выбрать файл ключа">
											<FileKey2 size={18} />
											<input
												aria-label="Выбрать файл ключа"
												type="file"
												disabled={busy}
												onChange={(e) => {
													const f = e.target.files?.[0];
													if (f)
														run(async () => {
															if (f.size > 512)
																throw new Error("Выберите файл worktask.token");
															const value = (await f.text()).trim();
															if (!/^[a-f0-9]{64}$/.test(value))
																throw new Error("Проверьте формат ключа");
															setKey(value);
														});
												}}
											/>
										</label>
									</div>
									<small>
										Файл в проекте <code>.secrets/worktask.token</code>
									</small>
								</div>
								<NewPassword />
							</>
						) : activate ? (
							<>
								<p>
									Введите одноразовый код от администратора и задайте пароль.
								</p>
								<label>
									Код активации
									<input
										name="code"
										onChange={() => requireCode(false)}
										required
										type="password"
										autoComplete="one-time-code"
										placeholder="Код действует 24 часа"
									/>
								</label>
								<NewPassword />
							</>
						) : (
							<>
								<p>Введите данные своей учётной записи.</p>
								<div className="field">
									<label htmlFor="login">Логин</label>
									<div className="input-wrap">
										<UserRound className="input-icon" size={18} aria-hidden />
										<input
											id="login"
											name="login"
											autoCapitalize="off"
											spellCheck={false}
											onChange={() => requireCode(false)}
											required
											maxLength={40}
											autoComplete="username"
											placeholder="Введите логин"
										/>
									</div>
								</div>
								<Password current label="Пароль" />
							</>
						)}
						{challenge && <FactorCode focusOnChallenge />}
						<Warning error={error} />
						<button type="submit" disabled={busy} className="primary">
							{busy
								? "Подождите…"
								: action === "login"
									? "Войти"
									: activate
										? "Активировать"
										: "Установить пароль и войти"}
							<ArrowRight size={17} />
						</button>
					</form>
					{!setup && (
						<button
							type="button"
							className="link"
							disabled={busy}
							onClick={() => {
								requireCode(false);
								set(!activate);
							}}
						>
							{!activate && <KeyRound size={16} aria-hidden />}
							{activate ? "Вернуться ко входу" : "Ввести код активации"}
						</button>
					)}
				</div>
				<div className="server-label">
					<Globe size={14} aria-hidden />
					{window.location.host}
				</div>
			</div>
		</section>
	);
}

export function Profile() {
	const { session, open, logout, refresh } = useStore();
	const { user } = session;
	const [change, setChange] = useState(false);
	const [security, setSecurity] = useState(false);
	const { busy, error, run } = useMutation();
	function submit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const data = new FormData(e.currentTarget);
		run(async () => {
			await start("change", {
				current_password: data.get("current_password"),
				password: newPassword(data),
				otp: data.get("otp"),
			});
			open(null);
			refresh("Пароль сохранён");
		});
	}
	if (security) return <TwoFactor back={() => setSecurity(false)} />;
	return (
		<Dialog title="Моя учётная запись" close={() => open(null)}>
			<div className="details">
				<h3>
					{user.name} · {user.login}
				</h3>
				{change ? (
					<form className="form profile-form" onSubmit={submit}>
						<Password current label="Текущий пароль" />
						<NewPassword />
						{user.has_2fa && <FactorCode />}
						<Warning error={error} />
						<div className="footer wide">
							<button
								type="button"
								className="secondary"
								onClick={() => setChange(false)}
							>
								Отмена
							</button>
							<button disabled={busy} type="submit" className="primary">
								Сохранить пароль
							</button>
						</div>
					</form>
				) : (
					<>
						<p className="hint">
							{user.admin
								? "Администратор. Полный доступ к учёту и управлению пользователями."
								: user.permissions.map((p) => rights[p]).join(" · ") ||
									"Прав пока нет. Обратитесь к администратору."}
						</p>
						<button
							type="button"
							className="factor-row"
							onClick={() => setSecurity(true)}
						>
							<ShieldCheck size={20} />
							<span>Двухфакторная защита</span>
							<strong>{user.has_2fa ? "Включена" : "Включить"}</strong>
						</button>
						<Warning error={error} />
						<div className="footer">
							<button
								className="secondary"
								type="button"
								onClick={() => setChange(true)}
							>
								<KeyRound size={16} />
								Изменить пароль
							</button>
							<button
								type="button"
								className="primary"
								disabled={busy}
								onClick={() => run(logout)}
							>
								<LogOut size={17} />
								Выйти
							</button>
						</div>
					</>
				)}
			</div>
		</Dialog>
	);
}

type Action =
	| { type: "edit"; item?: User }
	| { type: "key"; item: User }
	| { type: "secret"; login: string; title: string; value: string }
	| null;
type ActionProps = { set: (s: Action) => void };
const keys = Object.keys(rights) as Right[];
export function Permissions({
	allowed,
	allow,
	available = keys,
}: {
	allowed: Right[];
	allow: (v: Right[]) => void;
	available?: Right[];
}) {
	const { session } = useStore();
	function toggle(key: Right, checked: boolean) {
		const next = new Set(allowed);
		if (checked) {
			let current: Right | undefined = key;
			while (current) {
				next.add(current);
				current = session.requires[current];
			}
		} else {
			next.delete(key);
			for (const right of keys) {
				let dep = session.requires[right];
				while (dep) {
					if (!next.has(dep)) {
						next.delete(right);
						break;
					}
					dep = session.requires[dep];
				}
			}
		}
		allow([...next]);
	}
	return (
		<fieldset className="rights wide">
			<legend>Права доступа</legend>
			{available.map((k) => (
				<label className="check" key={k}>
					<input
						type="checkbox"
						checked={allowed.includes(k)}
						onChange={(e) => toggle(k, e.target.checked)}
					/>
					{rights[k]}
				</label>
			))}
		</fieldset>
	);
}
function UserEditor({ item, set }: ActionProps & { item?: User }) {
	const { refresh } = useStore();
	const [admin, setAdmin] = useState(item?.admin ?? false);
	const [active, setActive] = useState(item?.active ?? true);
	const [reset, setReset] = useState(false);
	const [allowed, allow] = useState<Right[]>(
		item?.permissions ?? ["companies.read", "works.read"],
	);
	const { busy, error, run } = useMutation();
	function submit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const form = new FormData(e.currentTarget);
		run(async () => {
			const data = await api<{ user: User; activation_code: string | null }>(
				"save_user",
				{
					id: item?.id,
					version: item?.version,
					login: form.get("login"),
					name: form.get("name"),
					active,
					admin,
					permissions: admin ? [] : allowed,
					reset_password: active && reset,
				},
			);
			refresh("Пользователь сохранён");
			set(
				data.activation_code
					? {
							type: "secret",
							login: data.user.login,
							title: "Код активации",
							value: data.activation_code,
						}
					: null,
			);
		});
	}
	return (
		<Dialog
			title={item ? "Изменить пользователя" : "Новый пользователь"}
			close={() => set(null)}
		>
			<form className="form" onSubmit={submit}>
				<label>
					Логин
					<input
						name="login"
						required
						autoComplete="off"
						pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,39}"
						title="3–40 знаков, латиница, цифры, точка, дефис и подчёркивание"
						defaultValue={item?.login}
						placeholder="username"
					/>
				</label>
				<label>
					Имя
					<input
						name="name"
						required
						maxLength={100}
						defaultValue={item?.name}
						placeholder="Имя сотрудника"
					/>
				</label>
				<label className="check">
					<input
						type="checkbox"
						checked={admin}
						onChange={(e) => {
							setAdmin(e.target.checked);
							if (!e.target.checked) allow(["companies.read", "works.read"]);
						}}
					/>
					Администратор
				</label>
				{item && (
					<label className="check">
						<input
							type="checkbox"
							checked={active}
							onChange={(e) => setActive(e.target.checked)}
						/>
						Доступ включён
					</label>
				)}
				{admin ? (
					<p className="note wide">
						Полный доступ, включая управление пользователями и их токенами.
					</p>
				) : (
					<Permissions allowed={allowed} allow={allow} />
				)}
				{item && active && (
					<label className="check wide">
						<input
							type="checkbox"
							checked={reset}
							onChange={(e) => setReset(e.target.checked)}
						/>
						Сбросить пароль и выдать новый код
					</label>
				)}
				<p className="hint wide">
					{!active || reset
						? "Сеансы завершатся, ключи будут отозваны. Защита 2FA сохранится."
						: !item?.has_password
							? "После сохранения появится одноразовый код для установки пароля."
							: "После изменения доступа сотруднику нужно войти заново."}
				</p>
				<Warning error={error} />
				<div className="footer wide">
					<button type="button" className="secondary" onClick={() => set(null)}>
						Отмена
					</button>
					<button className="primary" type="submit" disabled={busy}>
						{!active
							? "Отключить доступ"
							: reset
								? "Сбросить пароль"
								: "Сохранить"}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

function KeyEditor({ item, set }: ActionProps & { item: User }) {
	const { refresh, go } = useStore();
	const { busy, error, run } = useMutation();
	function revoke() {
		run(async () => {
			await api("set_user_token", {
				id: item.id,
				version: item.version,
				revoke: true,
			});
			refresh("Бессрочный ключ отозван");
			set(null);
		});
	}
	return (
		<Dialog title="Ключи подключения" close={() => set(null)}>
			<div className="details">
				<h3>
					{item.name} · {item.login}
				</h3>
				<p>
					{item.has_token
						? "У пользователя есть бессрочный ключ со всеми его правами. После отзыва подключения с этим ключом перестанут работать."
						: "Управление ключами со сроком действия и отдельными правами доступно в разделе «API и MCP»."}
				</p>
				<Warning error={error} />
				<div className="footer">
					{item.has_token && (
						<button
							className="secondary danger"
							type="button"
							disabled={busy}
							onClick={revoke}
						>
							Отозвать бессрочный
						</button>
					)}
					<button
						className="primary"
						type="button"
						disabled={busy}
						onClick={() => go("connect", { user_id: item.id })}
					>
						Перейти к выпуску
					</button>
				</div>
			</div>
		</Dialog>
	);
}
export function Secret({
	item,
	set,
}: {
	set: (s: null) => void;
	item: Extract<Action, { type: "secret" }>;
}) {
	const [copied, copy] = useState(false);
	const { error, run } = useMutation();
	return (
		<Dialog title={item.title} close={() => set(null)}>
			<div className="details">
				<p>
					Логин <strong>{item.login}</strong>. Значение показывается только
					сейчас. Передайте его по защищённому каналу.
				</p>
				{item.title === "Код активации" && (
					<p className="hint">
						Срок действия 24 часа. На странице входа выберите «Ввести код
						активации».
					</p>
				)}
				<input
					readOnly
					aria-label={item.title}
					value={item.value}
					onFocus={(e) => e.target.select()}
				/>
				<Warning error={error} />
				<div className="footer">
					<button
						type="button"
						className="secondary"
						onClick={() =>
							run(async () => {
								await navigator.clipboard.writeText(item.value);
								copy(true);
							})
						}
					>
						{copied ? <Check size={17} /> : <Copy size={17} />}
						{copied ? "Скопировано" : "Скопировать"}
					</button>
					<button className="primary" type="button" onClick={() => set(null)}>
						Готово
					</button>
				</div>
			</div>
		</Dialog>
	);
}
export function Users() {
	const { session } = useStore();
	const [search, setSearch] = useState("");
	const [offset, setOffset] = useState(0);
	const [action, set] = useState<Action>(null);
	const { result, error } = useQuery<List<User>>("list_users", {
		offset,
		limit: 20,
		search: useSearch(search),
	});
	return (
		<section className="panel users">
			<div className="tools">
				<label className="search">
					<Search size={17} />
					<input
						type="search"
						maxLength={120}
						placeholder="Имя или логин"
						aria-label="Поиск"
						value={search}
						onChange={(e) => {
							setSearch(e.target.value);
							setOffset(0);
						}}
					/>
				</label>
				<button
					className="primary"
					type="button"
					onClick={() => set({ type: "edit" })}
				>
					<Plus size={18} />
					Новый пользователь
				</button>
			</div>
			{!result ? (
				<Loading error={error} />
			) : result.items.length === 0 ? (
				<Empty>Пользователи не найдены</Empty>
			) : (
				<>
					<div className="scroll">
						<table>
							<thead>
								<tr>
									<th>Пользователь</th>
									<th>Доступ</th>
									<th>Статус</th>
									<th>Бессрочный ключ</th>
									<th>Действия</th>
								</tr>
							</thead>
							<tbody>
								{result.items.map((u) => (
									<tr key={u.id}>
										<td>
											<div className="actions">
												{u.admin ? (
													<ShieldCheck size={18} />
												) : (
													<UserRound size={18} />
												)}
												<div>
													<strong>{u.name}</strong>
													<small>
														{u.login}
														{u.id === session.user.id ? " · Вы" : ""}
													</small>
												</div>
											</div>
										</td>
										<td>
											{u.admin
												? "Администратор"
												: `${u.permissions.length} из ${keys.length} прав`}
										</td>
										<td>
											<span
												className={
													"status " +
													(!u.active
														? "void"
														: u.has_password
															? "paid"
															: "waiting")
												}
											>
												<i />
												{!u.active
													? "Отключён"
													: u.has_password
														? "Активен"
														: "Ожидает входа"}
											</span>
										</td>
										<td>
											{u.id === 1 ? "Владелец" : u.has_token ? "Выдан" : "—"}
										</td>
										<td>
											{u.id === 1 || u.id === session.user.id ? (
												<span className="hint">
													{u.id === 1 ? "Владелец" : "Ваш профиль"}
												</span>
											) : (
												<div className="actions">
													<button
														type="button"
														className="icon"
														aria-label={`Права ${u.login}`}
														title="Права и пароль"
														onClick={() => set({ type: "edit", item: u })}
													>
														<SquarePen />
													</button>
													{u.active && (
														<button
															type="button"
															className="icon"
															aria-label={`Ключ ${u.login}`}
															title="Управление токеном"
															onClick={() => set({ type: "key", item: u })}
														>
															<KeyRound />
														</button>
													)}
												</div>
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<Pager data={result} onPage={setOffset} />
				</>
			)}
			{action?.type === "edit" && <UserEditor item={action.item} set={set} />}
			{action?.type === "key" && <KeyEditor item={action.item} set={set} />}
			{action?.type === "secret" && <Secret item={action} set={set} />}
		</section>
	);
}
