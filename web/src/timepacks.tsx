import {
	Clock3,
	History,
	Pause,
	Play,
	Plus,
	Square,
	Timer,
	X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import {
	Dialog,
	duration,
	Empty,
	fullDate,
	type List,
	Loading,
	money,
	monthLabel,
	move,
	Pager,
	type Subscription,
	useMutation,
	useQuery,
	useSearch,
	useStore,
} from "./core";
import { locale } from "./i18n";
import { t } from "./timeMessages";
import { CompanySelect } from "./worklist";
import { t as w } from "./workMessages";
import "./timepacks.css";

type Contract = {
	client_id: number;
	payer_id: number;
	title: string;
	client: string;
	payer: string;
	rate_minor: number;
	version: number;
};
type Clock = Contract & {
	id: number;
	elapsed_seconds: number;
	state: "paused" | "running" | "discarded" | "finished";
	work_id: number | null;
	work_date: string | null;
	minutes: number | null;
	subscription_id: number | null;
};
type Pack = Contract & {
	subscription_id: number;
	charge_date: string | null;
	available: boolean;
	month: string;
	enabled: boolean;
	rollover: boolean;
	warning: boolean;
	included_minutes: number;
	carry_minutes: number;
	remaining_minutes: number;
	used_minutes: number;
	excess_minutes: number;
	pending_minutes: number;
};
type Entry = {
	id: number;
	title: string;
	work_date: string;
	minutes: number;
	excess_minutes: number;
	extra_minor: number;
	extra_work_id: number | null;
	extra_void: boolean;
};
type Session = { id: number; started_at: number; ended_at: number | null };
type Editor =
	| { kind: "start"; pack?: Pack }
	| { kind: "finish"; timer: Clock; seconds: number }
	| { kind: "discard" | "sessions"; timer: Clock }
	| { kind: "pack"; pack?: Pack }
	| { kind: "log" | "entries"; pack: Pack }
	| { kind: "bill"; entry: Entry };
type Close = () => void;
type Show = (editor: Editor) => void;
const amount = (minutes: number, rate: number) =>
	Math.round((minutes * rate) / 60);
const elapsed = (sec: number) =>
	[Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
		.map((n) => String(n).padStart(2, "0"))
		.join(":");

function useSeconds(timer?: Clock) {
	const [delta, set] = useState(0);
	useEffect(() => {
		set(0);
		if (timer?.state !== "running") return;
		const start = Date.now();
		const id = window.setInterval(
			() => set(Math.max(0, Math.floor((Date.now() - start) / 1000))),
			1000,
		);
		return () => window.clearInterval(id);
	}, [timer]);
	return (
		(timer?.elapsed_seconds ?? 0) + (timer?.state === "running" ? delta : 0)
	);
}

export function TimerButton() {
	const { go } = useStore();
	const { result } = useQuery<List<Clock>>("list_timers", { limit: 1 });
	const active = result?.items.find((item) => item.state === "running");
	const seconds = useSeconds(active);
	return (
		<button
			type="button"
			className="timer-shortcut"
			data-running={!!active}
			aria-label={t("Таймер")}
			title={active ? `${active.title} · ${elapsed(seconds)}` : t("Таймер")}
			onClick={() => go("time")}
		>
			<Timer size={19} />
			{active && <span>{elapsed(seconds)}</span>}
		</button>
	);
}

function ActionForm({
	title,
	method,
	payload,
	submit,
	notice,
	close,
	children,
	disabled = false,
}: {
	title: string;
	method: string;
	payload: (fields: FormData) => object;
	submit: string;
	notice?: string;
	close: Close;
	children: ReactNode;
	disabled?: boolean;
}) {
	const { refresh } = useStore();
	const { run, busy, error } = useMutation();
	function send(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = payload(new FormData(event.currentTarget));
		run(async (save) => {
			await save(method, data);
			close();
			refresh(notice);
		});
	}
	const dismiss = () => {
		if (!busy) close();
	};
	return (
		<Dialog title={title} close={dismiss}>
			<form className="form time-form" onSubmit={send}>
				{children}
				{error && (
					<div role="alert" className="wide error">
						{error}
					</div>
				)}
				<div className="footer wide">
					<button
						type="button"
						className="secondary"
						disabled={busy}
						onClick={dismiss}
					>
						{w("Отмена")}
					</button>
					<button type="submit" className="primary" disabled={busy || disabled}>
						{busy ? w("Сохранение…") : submit}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

function Names({ item }: { item: Contract }) {
	return (
		<div className="time-names">
			<strong>{item.title}</strong>
			<small>
				{item.client}
				{item.client_id !== item.payer_id &&
					` · ${w("Плательщик")} ${item.payer}`}
			</small>
		</div>
	);
}
function JobName() {
	return (
		<label className="wide">
			{w("Название работы")}
			<input
				name="title"
				required
				maxLength={160}
				pattern=".*\S.*"
				placeholder={w("Например, настройка сервера")}
			/>
		</label>
	);
}
function Rate({ label, initial }: { label: string; initial?: number }) {
	const { session } = useStore();
	return (
		<label className="wide">
			{label}, {session.currency}
			<input
				type="number"
				required
				min="0.01"
				max="999999999.99"
				step="0.01"
				inputMode="decimal"
				name="rate"
				defaultValue={initial ? initial / 100 : ""}
			/>
		</label>
	);
}
function startRate(f: FormData) {
	return Math.round(Number(f.get("rate")) * 100);
}
function Start({ pack, close }: { pack?: Pack; close: Close }) {
	const { companies } = useStore();
	const [client, setClient] = useState<number>();
	const [payer, setPayer] = useState<number>();
	return (
		<ActionForm
			title={t("Новый таймер")}
			method="start_timer"
			submit={t("Запустить")}
			close={close}
			payload={(f) => ({
				title: f.get("title"),
				client_id: pack?.client_id ?? client,
				payer_id: pack?.payer_id ?? payer,
				subscription_id: pack?.subscription_id,
				rate_minor: pack?.rate_minor ?? startRate(f),
			})}
		>
			{pack && (
				<div className="wide">
					<Names item={pack} />
				</div>
			)}
			<JobName />
			{!pack && (
				<>
					<div className="field">
						{w("Клиент")}
						<CompanySelect
							required
							value={client}
							set={setClient}
							placeholder={w("Выберите клиента")}
						/>
					</div>
					<div className="field">
						{w("Кто платит")}
						<CompanySelect
							value={payer}
							set={setPayer}
							placeholder={w("Клиент напрямую")}
						/>
					</div>
					<Rate
						key={client}
						label={w("Ставка за час")}
						initial={companies.find((c) => c.id === client)?.rate_minor}
					/>
				</>
			)}
		</ActionForm>
	);
}

function RecordMinutes({
	editor,
	close,
}: {
	editor: Extract<Editor, { kind: "finish" }> | { kind: "log"; pack: Pack };
	close: Close;
}) {
	const { session } = useStore();
	const timer = editor.kind === "finish" ? editor.timer : undefined;
	const pack = editor.kind === "log" ? editor.pack : undefined;
	const [minutes, set] = useState(
		editor.kind === "finish"
			? Math.max(1, Math.round(editor.seconds / 60))
			: 30,
	);
	const isPack = !!(pack || timer?.subscription_id);
	const end =
		pack && pack.month < session.today.slice(0, 7)
			? new Date(Date.parse(`${move(pack.month, 1)}-01`) - 86400000)
					.toISOString()
					.slice(0, 10)
			: session.today;
	const chargeable = pack
		? Math.max(0, minutes - pack.remaining_minutes)
		: minutes;
	return (
		<ActionForm
			title={timer ? t("Завершить работу") : t("Добавить время")}
			method={timer ? "finish_timer" : "record_pack_time"}
			close={close}
			submit={isPack ? t("Учесть время") : t("Создать чек")}
			notice={isPack ? t("Время учтено") : t("Чек создан")}
			payload={(f) => ({
				minutes,
				work_date: f.get("day"),
				...(timer
					? { id: timer.id, version: timer.version, confirm: true }
					: {
							title: f.get("title"),
							subscription_id: pack?.subscription_id,
							version: pack?.version,
						}),
			})}
		>
			<div className="wide time-stack">
				<Names item={editor.kind === "finish" ? editor.timer : editor.pack} />
				{editor.kind === "finish" && (
					<small>
						{t("По таймеру")} · {elapsed(editor.seconds)}
					</small>
				)}
			</div>
			{pack && <JobName />}
			<label>
				{w("Дата работы")}
				<input
					required
					name="day"
					type="date"
					defaultValue={end}
					min={pack?.charge_date ?? "2000-01-01"}
					max={end}
				/>
			</label>
			<label>
				{t("Минуты к учёту")}
				<input
					type="number"
					min="1"
					max="44640"
					required
					value={minutes || ""}
					onChange={(e) => set(Number(e.target.value))}
				/>
			</label>
			<div className="wide time-summary">
				<strong>{duration(minutes)}</strong>
				{pack && (
					<span>
						{t("Осталось")} · {duration(pack.remaining_minutes)}
					</span>
				)}
				{(!isPack || !!pack) && (
					<b>
						{isPack ? t("Доплата") : w("Сумма")} ·{" "}
						{money(
							amount(
								chargeable,
								editor.kind === "finish"
									? editor.timer.rate_minor
									: editor.pack.rate_minor,
							),
						)}{" "}
						{session.currency}
					</b>
				)}
				{isPack && (
					<small>{t("Доплата оформляется отдельно в истории пакета.")}</small>
				)}
			</div>
		</ActionForm>
	);
}

function Intervals({ timer, close }: { timer: Clock; close: Close }) {
	const [offset, set] = useState(0);
	const { result, error } = useQuery<List<Session>>("timer_sessions", {
		timer_id: timer.id,
		limit: 10,
		offset,
	});
	const stamp = (seconds: number) =>
		new Date(seconds * 1000).toLocaleString(locale);
	return (
		<Dialog title={t("Сессии")} close={close}>
			<div className="details time-stack">
				<Names item={timer} />
				{!result ? (
					<Loading error={error} />
				) : (
					<>
						{result.items.map((s) => (
							<div className="time-session" key={s.id}>
								{stamp(s.started_at)} —{" "}
								{s.ended_at ? stamp(s.ended_at) : t("Идёт отсчёт")}
								{s.ended_at && (
									<strong>{elapsed(s.ended_at - s.started_at)}</strong>
								)}
							</div>
						))}
						<Pager data={result} onPage={set} />
					</>
				)}
			</div>
		</Dialog>
	);
}

function TimerRow({
	timer,
	show,
	running,
}: {
	timer: Clock;
	show: Show;
	running: boolean;
}) {
	const { refresh, session, open } = useStore();
	const seconds = useSeconds(timer);
	const playing = timer.state === "running";
	const closed = timer.state === "discarded" || timer.state === "finished";
	const { run, busy, error } = useMutation();
	const action = () =>
		run(async (save) => {
			await save("change_timer", {
				id: timer.id,
				version: timer.version,
				action: playing ? "pause" : "resume",
			});
			refresh();
		});
	return (
		<div className="time-row" data-running={playing}>
			<div className="time-meta">
				<Names item={timer} />
				<button
					type="button"
					className="link"
					onClick={() => show({ kind: "sessions", timer })}
				>
					<History size={14} />
					{t("Сессии")}
				</button>
			</div>
			<div className="time-clock">
				<b>{elapsed(seconds)}</b>
				<small>
					{timer.subscription_id
						? t("По пакету")
						: money(
								amount(
									timer.minutes ?? Math.max(1, Math.round(seconds / 60)),
									timer.rate_minor,
								),
							) +
							" " +
							session.currency}
				</small>
			</div>
			{closed ? (
				<div className="time-controls">
					{timer.work_date && (
						<span>
							{fullDate(timer.work_date)} · {duration(timer.minutes ?? 0)}
						</span>
					)}
					{timer.work_id ? (
						<button
							type="button"
							className="link"
							onClick={() => open({ type: "details", id: timer.work_id ?? 0 })}
						>
							{t("Чек №{id}", { id: timer.work_id })}
						</button>
					) : (
						<span>
							{timer.state === "discarded" ? t("Отменён") : t("Завершён")}
						</span>
					)}
				</div>
			) : (
				<div className="time-controls">
					<button
						type="button"
						disabled={busy || (!playing && running)}
						className="secondary"
						onClick={action}
					>
						{playing ? <Pause size={15} /> : <Play size={15} />}
						{playing ? t("Пауза") : t("Продолжить")}
					</button>
					<button
						type="button"
						disabled={busy}
						className="primary"
						onClick={() => show({ kind: "finish", timer, seconds })}
					>
						<Square size={14} />
						{t("Завершить")}
					</button>
					<button
						type="button"
						className="icon"
						disabled={busy}
						title={t("Отменить таймер")}
						aria-label={t("Отменить таймер")}
						onClick={() => show({ kind: "discard", timer })}
					>
						<X />
					</button>
				</div>
			)}
			{error && (
				<div role="alert" className="error">
					{error}
				</div>
			)}
		</div>
	);
}

function Configure({ pack, close }: { pack?: Pack; close: Close }) {
	const { month, go } = useStore();
	const [term, search] = useState("");
	const [offset, set] = useState(0);
	const [choice, choose] = useState<Subscription>();
	const { result, error } = useQuery<List<Subscription>>(
		"list_subscriptions",
		{ search: useSearch(term), offset, limit: 8 },
		!pack,
	);
	const { result: existing, error: lookupError } = useQuery<List<Pack>>(
		"list_time_packs",
		{ month, subscription_id: choice?.id },
		!!choice,
	);
	const current = pack ?? existing?.items[0];
	if (!pack && (!choice || !existing)) {
		return (
			<Dialog title={t("Выберите подписку")} close={close}>
				<div className="details time-stack">
					<input
						type="search"
						aria-label={t("Подписка, клиент или плательщик")}
						placeholder={t("Подписка, клиент или плательщик")}
						value={term}
						onChange={(e) => {
							set(0);
							search(e.target.value);
						}}
					/>
					{choice ? (
						<Loading error={lookupError} />
					) : !result ? (
						<Loading error={error} />
					) : (
						<>
							{result.items.map((sub) => (
								<button
									type="button"
									className="time-option"
									key={sub.id}
									onClick={() => choose(sub)}
								>
									<strong>
										{sub.title}
										{sub.location && ` · ${sub.location}`}
									</strong>
									<small>
										{sub.client} · {sub.payer} · №{sub.id}
									</small>
								</button>
							))}
							{!result.total && (
								<button
									type="button"
									className="link"
									onClick={() => go("subscriptions")}
								>
									{t("Создайте подписку")}
								</button>
							)}
							<Pager data={result} onPage={set} />
						</>
					)}
				</div>
			</Dialog>
		);
	}
	const frozen = !!current?.used_minutes;
	return (
		<ActionForm
			title={t("Условия пакета")}
			method="save_time_pack"
			close={close}
			notice={t("Условия сохранены")}
			submit={w("Сохранить")}
			disabled={frozen}
			payload={(f) => ({
				subscription_id: current?.subscription_id ?? choice?.id,
				month,
				version: current?.version,
				included_minutes: Math.round(Number(f.get("hours")) * 60),
				rate_minor: startRate(f),
				rollover: f.has("rollover"),
				enabled: f.has("enabled"),
			})}
		>
			<div className="time-summary wide">
				<strong>{current?.title ?? choice?.title}</strong>
				<span>
					{current?.client ?? choice?.client} ·{" "}
					{t("С {month}", { month: monthLabel(month) })}
				</span>
			</div>
			<p className="wide">
				{t(
					"Подключите часы к существующей подписке. Плата за месяц уже входит в её стоимость.",
				)}
			</p>
			<label className="wide">
				{t("Часов в месяц")}
				<input
					type="number"
					required
					step="0.25"
					min="0.25"
					max="744"
					name="hours"
					defaultValue={current ? current.included_minutes / 60 : 10}
				/>
			</label>
			<Rate label={t("Сверх лимита за час")} initial={current?.rate_minor} />
			<label className="check wide">
				<input
					type="checkbox"
					name="rollover"
					defaultChecked={current?.rollover}
				/>
				{t("Переносить остаток на следующий месяц")}
			</label>
			<label className="check wide">
				<input
					type="checkbox"
					name="enabled"
					defaultChecked={current?.enabled ?? true}
				/>
				{t("Пакет включён")}
			</label>
			{frozen && (
				<div className="wide error">
					{t("Новые условия можно задать со следующего месяца.")}
				</div>
			)}
		</ActionForm>
	);
}

function HistoryPanel({
	pack,
	close,
	show,
}: {
	pack: Pack;
	close: Close;
	show: Show;
}) {
	const { open, session } = useStore();
	const [offset, set] = useState(0);
	const { result, error } = useQuery<List<Entry>>("list_pack_entries", {
		subscription_id: pack.subscription_id,
		month: pack.month,
		limit: 10,
		offset,
	});
	return (
		<Dialog title={t("Записи за месяц")} close={close}>
			<div className="details time-stack">
				<Names item={pack} />
				<p>
					{monthLabel(pack.month)} · {duration(pack.used_minutes)}
				</p>
				{!result ? (
					<Loading error={error} />
				) : (
					<>
						{result.items.map((entry) => (
							<div className="time-entry" key={entry.id}>
								<strong>{entry.title}</strong>
								<small>
									{fullDate(entry.work_date)} · {duration(entry.minutes)}
								</small>
								{entry.extra_minor > 0 ? (
									<div className="time-session">
										<span>
											{t("Сверх лимита")} · {duration(entry.excess_minutes)} ·{" "}
											{money(entry.extra_minor)} {session.currency}
										</span>
										{entry.extra_work_id ? (
											<button
												type="button"
												className="link"
												onClick={() => {
													close();
													open({
														type: "details",
														id: entry.extra_work_id ?? 0,
													});
												}}
											>
												{t("Чек №{id}", { id: entry.extra_work_id })}
												{entry.extra_void && ` · ${t("Отменён")}`}
											</button>
										) : (
											<button
												type="button"
												className="secondary"
												onClick={() => show({ kind: "bill", entry })}
											>
												{t("Начислить")}
											</button>
										)}
									</div>
								) : (
									<small>{t("Включено в пакет")}</small>
								)}
							</div>
						))}
						{!result.total && <Empty>{t("Время ещё не учитывали")}</Empty>}
						<Pager data={result} onPage={set} />
					</>
				)}
			</div>
		</Dialog>
	);
}

function PackCard({
	pack,
	show,
	running,
}: {
	pack: Pack;
	show: Show;
	running: boolean;
}) {
	const { session, can } = useStore();
	const thisMonth = session.today.slice(0, 7);
	const limit = pack.included_minutes + pack.carry_minutes;
	const pct = Math.floor((pack.used_minutes / limit) * 100);
	return (
		<article className="panel pad time-plan">
			<div className="time-bar">
				<Names item={pack} />
				{can("subscriptions.write") && pack.month >= thisMonth && (
					<button
						type="button"
						className="link"
						onClick={() => show({ kind: "pack", pack })}
					>
						{t("Изменить")}
					</button>
				)}
			</div>
			<div className="time-quota" data-warning={pack.warning}>
				<div className="time-bar">
					<span>
						{t("Использовано")} · {duration(pack.used_minutes)} /{" "}
						{duration(limit)}
					</span>
					<b
						title={
							pack.warning
								? t("Пакет использован на 80% или больше")
								: undefined
						}
					>
						{pack.warning && "⚠ "}
						{pct}%
					</b>
				</div>
				<progress
					value={Math.min(100, pct)}
					max={100}
					aria-label={t("Использовано")}
				/>
			</div>
			<dl>
				{!!pack.carry_minutes && (
					<>
						<dt>{t("Перенесено")}</dt>
						<dd>{duration(pack.carry_minutes)}</dd>
					</>
				)}
				<dt>{t("Осталось")}</dt>
				<dd>{duration(pack.remaining_minutes)}</dd>
				<dt>{t("Сверх лимита за час")}</dt>
				<dd>
					{money(pack.rate_minor)} {session.currency}
				</dd>
				{!!pack.excess_minutes && (
					<>
						<dt>{t("Сверх лимита")}</dt>
						<dd>{duration(pack.excess_minutes)}</dd>
					</>
				)}
				{!!pack.pending_minutes && (
					<>
						<dt>{t("Ожидает начисления")}</dt>
						<dd className="danger">{duration(pack.pending_minutes)}</dd>
					</>
				)}
			</dl>
			<div className="time-controls">
				{pack.available ? (
					<>
						{pack.month === thisMonth && (
							<button
								type="button"
								className="primary"
								disabled={running}
								onClick={() => show({ kind: "start", pack })}
							>
								<Play size={15} />
								{t("Таймер")}
							</button>
						)}
						<button
							type="button"
							className="secondary"
							onClick={() => show({ kind: "log", pack })}
						>
							{t("Добавить время")}
						</button>
					</>
				) : (
					<small>{t("Пакет недоступен")}</small>
				)}
				<button
					type="button"
					className="link"
					onClick={() => show({ kind: "entries", pack })}
				>
					{t("История")}
				</button>
			</div>
		</article>
	);
}

function Packs({ show, running }: { show: Show; running: boolean }) {
	const { month, session, can } = useStore();
	const [offset, set] = useState(0);
	const [term, search] = useState("");
	const { result, error } = useQuery<List<Pack>>("list_time_packs", {
		month,
		offset,
		limit: 12,
		search: useSearch(term),
	});
	return (
		<section className="time-stack">
			<div className="time-bar">
				<h2>
					{t("Пакеты часов")} · {monthLabel(month)}
				</h2>
				{can("subscriptions.write") && month >= session.today.slice(0, 7) && (
					<button
						type="button"
						className="secondary"
						onClick={() => show({ kind: "pack" })}
					>
						<Plus size={16} />
						{t("Новый пакет")}
					</button>
				)}
			</div>
			{term || result?.total || !result ? (
				<input
					type="search"
					placeholder={t("Подписка, клиент или плательщик")}
					aria-label={t("Подписка, клиент или плательщик")}
					value={term}
					onChange={(e) => {
						set(0);
						search(e.target.value);
					}}
				/>
			) : null}
			{!result ? (
				<Loading error={error} />
			) : (
				<>
					<div className="time-cards">
						{result.items.map((pack) => (
							<PackCard
								key={pack.subscription_id}
								{...{ pack, show, running }}
							/>
						))}
						{!result.total && (
							<div className="panel pad time-stack">
								<h3>{t("Нет пакетов за этот месяц")}</h3>
								<p>
									{t(
										"Подключите часы к существующей подписке. Плата за месяц уже входит в её стоимость.",
									)}
								</p>
							</div>
						)}
					</div>
					<Pager data={result} onPage={set} />
				</>
			)}
		</section>
	);
}

function EditorPane({
	editor,
	close,
	show,
}: {
	editor: Editor;
	close: Close;
	show: Show;
}) {
	const { session } = useStore();
	switch (editor.kind) {
		case "start":
			return <Start pack={editor.pack} close={close} />;
		case "finish":
			return <RecordMinutes editor={editor} close={close} />;
		case "log":
			return (
				<RecordMinutes
					editor={{ kind: "log", pack: editor.pack }}
					close={close}
				/>
			);
		case "sessions":
			return <Intervals timer={editor.timer} close={close} />;
		case "discard":
			return (
				<ActionForm
					title={t("Отменить таймер")}
					method="change_timer"
					close={close}
					submit={w("Подтвердить отмену")}
					payload={() => ({
						id: editor.timer.id,
						version: editor.timer.version,
						action: "discard",
					})}
				>
					<div className="wide">
						<Names item={editor.timer} />
					</div>
					<p className="wide">
						{t("Время останется в истории. Начисления не будет.")}
					</p>
				</ActionForm>
			);
		case "pack":
			return <Configure pack={editor.pack} close={close} />;
		case "entries":
			return <HistoryPanel pack={editor.pack} close={close} show={show} />;
		case "bill":
			return (
				<ActionForm
					title={t("Подтвердить начисление")}
					method="bill_pack_time"
					close={close}
					submit={t("Создать чек")}
					notice={t("Чек создан")}
					payload={() => ({
						id: editor.entry.id,
						expected_minor: editor.entry.extra_minor,
						confirm: true,
					})}
				>
					<div className="time-summary wide">
						<strong>{editor.entry.title}</strong>
						<span>
							{fullDate(editor.entry.work_date)} · {t("Сверх лимита")} ·{" "}
							{duration(editor.entry.excess_minutes)}
						</span>
						<b>
							{t("Доплата")} · {money(editor.entry.extra_minor)}{" "}
							{session.currency}
						</b>
					</div>
				</ActionForm>
			);
	}
}

export function TimePacks() {
	const { can } = useStore();
	const [editor, selectEditor] = useState<Editor>();
	const [offset, set] = useState(0);
	const [closed, history] = useState(false);
	function show(next?: Editor) {
		if (next?.kind === "start") {
			history(false);
			set(0);
		}
		selectEditor(next);
	}

	const { result, error } = useQuery<List<Clock>>("list_timers", {
		limit: 8,
		offset,
		closed,
	});
	const running = !!result?.items.some((timer) => timer.state === "running");
	const packs = can("subscriptions.read");
	useEffect(() => {
		if (result && offset && offset >= result.total) set(0);
	}, [result, offset]);
	return (
		<div className="time-page">
			<section className="panel pad time-stack">
				<div className="time-bar">
					<div className="segments">
						{[false, true].map((archive) => (
							<button
								key={String(archive)}
								type="button"
								aria-pressed={archive === closed}
								onClick={() => {
									set(0);
									history(archive);
								}}
							>
								{archive ? t("История") : t("Мои таймеры")}
							</button>
						))}
					</div>
					{!closed && (
						<button
							type="button"
							className="primary"
							disabled={running}
							onClick={() => show({ kind: "start" })}
						>
							<Plus size={16} />
							{t("Новый таймер")}
						</button>
					)}
				</div>
				{!result ? (
					<Loading error={error} />
				) : (
					<>
						{!result.total && (
							<div className="time-zero">
								<Clock3 size={25} />
								<span>
									{closed
										? t("В истории пока нет таймеров")
										: packs
											? t(
													"Запустите таймер для почасовой работы или выберите пакет ниже.",
												)
											: t("Запустите таймер для почасовой работы.")}
								</span>
							</div>
						)}
						{result.items.map((timer) => (
							<TimerRow
								key={timer.id}
								timer={timer}
								running={running}
								show={show}
							/>
						))}
						{running && (
							<small>
								{t("Приостановите активный таймер, чтобы запустить другой.")}
							</small>
						)}
						<Pager data={result} onPage={set} />
					</>
				)}
			</section>
			{packs && <Packs running={running} show={show} />}
			{editor && (
				<EditorPane editor={editor} close={() => show(undefined)} show={show} />
			)}
		</div>
	);
}
