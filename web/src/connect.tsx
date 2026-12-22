import {
	ArrowUpRight,
	Check,
	Copy,
	KeyRound,
	Plus,
	Search,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { Password, Permissions, Secret } from "./access";
import {
	Dialog,
	Empty,
	type List,
	Loading,
	Pager,
	type Right,
	rights,
	securityAction,
	type User,
	useMutation,
	useQuery,
	useSearch,
	useStore,
} from "./core";
import { FactorCode } from "./twofactor";
import "./connect.css";

const channels = { mcp: "MCP", api: "HTTP API", both: "API и MCP" };
interface Key {
	id: number;
	name: string;
	login: string;
	channel: keyof typeof channels;
	suffix: string;
	permissions: Right[];
	created: number;
	expires: number;
	last_used: number | null;
	revoked: number | null;
}
type Action =
	| { type: "issue"; userId?: number }
	| { type: "details"; item: Key }
	| { type: "secret"; login: string; value: string; title: string }
	| null;
type SetAction = (action: Action) => void;
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
	dateStyle: "short",
	timeStyle: "short",
	timeZone: "Europe/Chisinau",
});
const date = (timestamp: number | null) =>
	timestamp ? dateFormat.format(timestamp * 1000) : "—";
function status(item: Key) {
	if (item.revoked) return "Отозван";
	if (item.expires * 1000 <= Date.now()) return "Истёк";
	return "Активен";
}

function Issue({ set, userId }: { set: SetAction; userId?: number }) {
	const { session, refresh } = useStore();
	const [search, find] = useState("");
	const [id, select] = useState(userId ?? session.user.id);
	const { result, error: loadError } = useQuery<List<User>>("list_users", {
		limit: 200,
		search: useSearch(search),
	});
	const users =
		result?.items.filter(
			(u) => u.active && (u.id !== 1 || session.user.id === 1),
		) ?? [];
	const target = users.find((u) => u.id === id);
	const [allowed, allow] = useState<Right[]>([]);
	const { busy, error, run } = useMutation();
	const available = target?.permissions ?? [];
	function submit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (!target || !allowed.length) return;
		const form = new FormData(e.currentTarget);
		run(async () => {
			const result = await securityAction<{ token: string }>("tokens/issue", {
				user_id: target.id,
				name: form.get("name"),
				days: Number(form.get("days")),
				channel: form.get("channel"),
				permissions: allowed,
				current_password: form.get("current_password"),
				otp: form.get("otp"),
			});
			set({
				type: "secret",
				title: "Токен подключения",
				login: target.login,
				value: result.token,
			});
			refresh();
		});
	}
	return (
		<Dialog title="Новый токен" close={() => !busy && set(null)}>
			<form className="form" onSubmit={submit}>
				<label>
					Название
					<input
						name="name"
						required
						maxLength={80}
						placeholder="Например, Codex"
						autoComplete="off"
					/>
				</label>
				{(search || (result?.total ?? 0) > 200) && (
					<label>
						Поиск пользователя
						<input
							type="search"
							value={search}
							onChange={(e) => find(e.target.value)}
						/>
					</label>
				)}
				<label>
					Пользователь
					<select
						name="user_id"
						required
						value={target?.id ?? ""}
						onChange={(e) => {
							select(Number(e.target.value));
							allow([]);
						}}
					>
						<option value="" disabled>
							Выберите пользователя
						</option>
						{users.map((u) => (
							<option key={u.id} value={u.id}>
								{u.login} · {u.name}
							</option>
						))}
					</select>
				</label>
				<label>
					Подключение
					<select name="channel">
						{Object.entries(channels).map(([k, v]) => (
							<option key={k} value={k}>
								{v}
							</option>
						))}
					</select>
				</label>
				<label>
					Срок в днях
					<input
						required
						type="number"
						name="days"
						defaultValue={90}
						min={1}
						max={365}
					/>
				</label>
				{!result ? (
					<div className="wide">
						<Loading error={loadError} />
					</div>
				) : (
					target &&
					(available.length ? (
						<>
							<div className="key-presets wide">
								<button
									type="button"
									className="link"
									onClick={() =>
										allow(available.filter((k) => k.endsWith(".read")))
									}
								>
									Только чтение
								</button>
								<button
									type="button"
									className="link"
									onClick={() => allow(available)}
								>
									Все доступные
								</button>
								<button
									type="button"
									className="link"
									onClick={() => allow([])}
								>
									Снять выбор
								</button>
							</div>
							<Permissions
								allowed={allowed}
								allow={allow}
								available={available}
							/>
						</>
					) : (
						<p className="hint wide">У пользователя нет доступных прав.</p>
					))
				)}
				<Password current label="Ваш текущий пароль" />
				{session.user.has_2fa && <FactorCode />}
				{error && (
					<p className="error wide" role="alert">
						{error}
					</p>
				)}
				<div className="footer wide">
					<button
						type="button"
						className="secondary"
						disabled={busy}
						onClick={() => set(null)}
					>
						Отмена
					</button>
					<button
						type="submit"
						className="primary"
						disabled={busy || !target || !allowed.length}
					>
						Выпустить токен
					</button>
				</div>
			</form>
		</Dialog>
	);
}

function Details({ item, set }: { item: Key; set: SetAction }) {
	const { refresh } = useStore();
	const { busy, error, run } = useMutation();
	async function revoke() {
		await securityAction("tokens/revoke", { id: item.id });
		refresh("Токен отозван");
		set(null);
	}
	return (
		<Dialog title={item.name} close={() => set(null)}>
			<div className="details">
				<dl>
					<dt>Пользователь</dt>
					<dd>{item.login}</dd>
					<dt>Ключ</dt>
					<dd>
						{channels[item.channel]} · …{item.suffix}
					</dd>
					<dt>Создан</dt>
					<dd>{date(item.created)}</dd>
					<dt>{item.revoked ? "Отозван" : "Действует до"}</dt>
					<dd>{date(item.revoked ?? item.expires)}</dd>
					<dt>Последний запрос</dt>
					<dd>{date(item.last_used)}</dd>
				</dl>
				<h3>Выданные права</h3>
				<p>{item.permissions.map((p) => rights[p]).join(" · ")}</p>
				{status(item) === "Активен" && (
					<p className="hint">
						После отзыва подключение перестанет работать. Действие необратимо.
					</p>
				)}
				{error && (
					<p role="alert" className="error">
						{error}
					</p>
				)}
				<div className="footer">
					<button className="secondary" type="button" onClick={() => set(null)}>
						Закрыть
					</button>
					{status(item) === "Активен" && (
						<button
							className="secondary danger"
							type="button"
							disabled={busy}
							onClick={() => run(revoke)}
						>
							Отозвать токен
						</button>
					)}
				</div>
			</div>
		</Dialog>
	);
}
function Guide() {
	const { error, run } = useMutation();
	const [copied, copy] = useState(false);
	const base = window.location.origin;
	const example = `[mcp_servers.freelance27g]
url = "${base}/mcp"
bearer_token_env_var = "WORKTASK_MCP_TOKEN"`;
	return (
		<section className="panel info key-guide">
			<div className="section-head">
				<h2>Подключение</h2>
				<div className="key-presets">
					<a href="/docs" target="_blank" rel="noreferrer" className="link">
						Swagger UI <ArrowUpRight size={16} />
					</a>
					<a
						href="/openapi.json"
						target="_blank"
						rel="noreferrer"
						className="link"
					>
						OpenAPI JSON <ArrowUpRight size={16} />
					</a>
				</div>
			</div>
			<div className="key-endpoints">
				<div>
					<strong>MCP · Streamable HTTP</strong>
					<pre>{base}/mcp</pre>
				</div>
				<div>
					<strong>HTTP API · POST JSON</strong>
					<pre>{base}/api/v1/report</pre>
				</div>
			</div>
			<p>
				Передавайте токен в заголовке{" "}
				<code>Authorization: Bearer &lt;токен&gt;</code>. Для Swagger выберите
				HTTP API или совместный доступ.
			</p>
			<details>
				<summary>Настройка Codex</summary>
				<p>
					Задайте переменную окружения WORKTASK_MCP_TOKEN и добавьте в
					config.toml следующие строки.
				</p>
				<pre>{example}</pre>
				<button
					type="button"
					className="link"
					onClick={() =>
						run(async () => {
							await navigator.clipboard.writeText(example);
							copy(true);
						})
					}
				>
					{copied ? <Check size={15} /> : <Copy size={15} />}{" "}
					{copied ? "Скопировано" : "Скопировать настройки"}
				</button>
				{error && <p role="alert">{error}</p>}
			</details>
		</section>
	);
}
export function Connect() {
	const { session, nav } = useStore();
	const userId = nav.filter.user_id;
	const [action, set] = useState<Action>(
		session.user.admin && userId ? { type: "issue", userId } : null,
	);
	const [search, find] = useState("");
	const [offset, page] = useState(0);
	const { result, error } = useQuery<List<Key>>(
		"tokens/list",
		{ search: useSearch(search), offset, limit: 20 },
		true,
		"/session/",
	);
	return (
		<>
			<section className="panel keys">
				<div className="tools">
					<h2>
						<KeyRound size={18} />
						Токены
					</h2>
					<label className="search">
						<Search size={17} />
						<input
							type="search"
							value={search}
							placeholder="Название или логин"
							aria-label="Поиск токенов"
							maxLength={120}
							onChange={(e) => {
								find(e.target.value);
								page(0);
							}}
						/>
					</label>
					{session.user.admin && (
						<button
							type="button"
							className="primary"
							onClick={() => set({ type: "issue" })}
						>
							<Plus size={18} />
							Новый токен
						</button>
					)}
				</div>
				{!result ? (
					<Loading error={error} />
				) : !result.items.length ? (
					<Empty>
						{search
							? "Токены не найдены"
							: session.user.admin
								? "Выпустите отдельный токен для каждого подключения."
								: "Для получения токена обратитесь к администратору."}
					</Empty>
				) : (
					<>
						<div className="scroll">
							<table>
								<thead>
									<tr>
										<th>Токен</th>
										<th>Доступ</th>
										<th>Статус</th>
										<th>Действует до</th>
										<th>Последний запрос</th>
										<th>Действия</th>
									</tr>
								</thead>
								<tbody>
									{result.items.map((item) => (
										<tr key={item.id}>
											<td>
												<strong>{item.name}</strong>
												<small>
													{item.login} · …{item.suffix}
												</small>
											</td>
											<td>
												{channels[item.channel]}
												<small>Прав · {item.permissions.length}</small>
											</td>
											<td>
												<span
													className={
														"status " +
														(status(item) === "Активен" ? "paid" : "void")
													}
												>
													<i />
													{status(item)}
												</span>
											</td>
											<td>{date(item.expires)}</td>
											<td>{date(item.last_used)}</td>
											<td>
												<button
													type="button"
													className="link"
													onClick={() => set({ type: "details", item })}
												>
													Управление
												</button>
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
			<Guide />
			{action?.type === "issue" && <Issue userId={action.userId} set={set} />}
			{action?.type === "details" && <Details item={action.item} set={set} />}
			{action?.type === "secret" && <Secret item={action} set={set} />}
		</>
	);
}
