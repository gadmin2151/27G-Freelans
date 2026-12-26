import { CircleDollarSign, Copy, Pencil, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Profile } from "./access";
import {
	type Company,
	Dialog,
	duration,
	fullDate,
	type Kind,
	kindNames,
	type List,
	Loading,
	type ModalState,
	money,
	Pager,
	type Payment,
	type Stage,
	type Subscription,
	stages,
	useMutation,
	useQuery,
	useStore,
	type Work,
} from "./core";
import { dispute } from "./disputeMessages";
import { locale } from "./i18n";
import { PaymentDate, payable } from "./settlement";
import { CompanySelect, Status, UndoPayment } from "./worklist";
import { t } from "./workMessages";
import { WorkTasks } from "./workTasks";

type Form = FormEvent<HTMLFormElement>;
function read(e: Form) {
	e.preventDefault();
	const data = new FormData(e.currentTarget);
	return (name: string) => String(data.get(name) ?? "").trim();
}
function minor(value: string) {
	const [integer, fraction = ""] = value.trim().replace(",", ".").split(".");
	return Number(integer || 0) * 100 + Number(fraction.padEnd(2, "0"));
}
function decimal(amount?: number) {
	return amount
		? (amount / 100).toLocaleString(locale, {
				useGrouping: false,
				maximumFractionDigits: 2,
			})
		: "";
}
function Price({
	id,
	value,
	set,
	optional = false,
	disabled = false,
}: {
	id: string;
	value: string;
	set: (s: string) => void;
	optional?: boolean;
	disabled?: boolean;
}) {
	const { currency } = useStore().session;
	return (
		<input
			value={value}
			id={id}
			inputMode="decimal"
			placeholder={t("0,00")}
			pattern="[0-9]{1,9}([.,][0-9]{1,2})?"
			title={t("Сумма в {currency}, максимум две цифры после запятой", {
				currency,
			})}
			required={!optional}
			disabled={disabled}
			onChange={(e) => set(e.target.value)}
		/>
	);
}
function Note({ value }: { value?: string }) {
	return (
		<label className="wide">
			{t("Комментарий")}
			<textarea
				name="note"
				maxLength={2000}
				defaultValue={value}
				rows={2}
				placeholder={t("Необязательно")}
			/>
		</label>
	);
}
function Footer({
	busy,
	error,
	back,
	title = t("Сохранить"),
}: {
	busy: boolean;
	error: string;
	back: () => void;
	title?: string;
}) {
	return (
		<>
			{error && (
				<div className="error wide" role="alert">
					{error}
				</div>
			)}
			<div className="footer wide">
				<button
					className="secondary"
					type="button"
					onClick={back}
					disabled={busy}
				>
					{t("Отмена")}
				</button>
				<button className="primary" disabled={busy} type="submit">
					{busy ? t("Сохранение…") : title}
				</button>
			</div>
		</>
	);
}
function CompanyEditor({
	item,
	onSaved,
	close,
}: {
	item?: Company;
	onSaved: (c: Company) => void;
	close: () => void;
}) {
	const { currency } = useStore().session;
	const { run, busy, error } = useMutation();
	const [rate, setRate] = useState(decimal(item?.rate_minor));
	function submit(e: Form) {
		const get = read(e);
		run(async (save) => {
			const c = await save<Company>("save_company", {
				id: item?.id,
				version: item?.version,
				name: get("name"),
				contact: get("contact"),
				note: get("note"),
				rate_minor: minor(rate),
				archived: !!get("archived"),
			});
			onSaved(c);
		});
	}
	return (
		<Dialog
			title={item ? t("Редактировать компанию") : t("Новая компания")}
			close={close}
		>
			<form className="form" onSubmit={submit}>
				<label className="wide">
					{t("Название компании")}
					<input
						required
						defaultValue={item?.name}
						name="name"
						maxLength={120}
					/>
				</label>
				<label>
					{t("Контакт")}
					<input
						name="contact"
						defaultValue={item?.contact}
						placeholder={t("Телефон или почта")}
						maxLength={250}
					/>
				</label>
				<label htmlFor="rate">
					{t("Ставка за час")}, {currency}
					<Price id="rate" value={rate} set={setRate} optional />
				</label>
				<Note value={item?.note} />
				{item && (
					<label className="check wide">
						<input
							type="checkbox"
							name="archived"
							defaultChecked={!!item.archived}
						/>
						{t("В архиве")}
					</label>
				)}
				<Footer busy={busy} error={error} back={close} />
			</form>
		</Dialog>
	);
}

function WorkEditor({
	work,
	subscription,
	monthly,
	copy = false,
}: {
	work?: Work;
	subscription?: Subscription;
	monthly: boolean;
	copy?: boolean;
}) {
	const { can, session, month, companies, refresh, open, go, setMonth } =
		useStore();
	const { currency } = session;
	const item = work ?? subscription;
	const [kind, setKind] = useState<Kind>(
		work?.kind ?? (monthly ? "monthly" : "hourly"),
	);
	const recurring = kind === "monthly" && !work;
	const [client, setClient] = useState(item?.client_id);
	const [payer, setPayer] = useState(
		item && item.client_id !== item.payer_id ? item.payer_id : undefined,
	);
	const [inline, setInline] = useState<"client" | "payer">();
	const [state, setState] = useState<Stage>(
		copy
			? "done"
			: (work?.state ??
					(month > session.today.slice(0, 7) ? "planned" : "done")),
	);
	const [price, setPrice] = useState(decimal(item?.price_minor));
	const [quantity, setQuantity] = useState(String(subscription?.quantity ?? 1));
	const [hours, setHours] = useState(
		work ? String(Math.floor(work.minutes / 60)) : "",
	);
	const [mins, setMins] = useState(work ? String(work.minutes % 60) : "");
	const [workDay, setWorkDay] = useState(
		copy
			? session.today
			: (work?.work_date ??
					(month === session.today.slice(0, 7)
						? session.today
						: `${month}-01`)),
	);
	const [startDate, setStartDate] = useState(
		subscription?.start_date ?? `${month}-01`,
	);
	const day = recurring ? startDate : workDay;
	const [due, setDue] = useState(copy ? "" : (work?.due_date ?? ""));
	const { busy, error, run } = useMutation();
	const edit = !!item && !copy,
		locked = !!work?.paid_minor && edit;
	const completed = edit && work?.state === "done";
	const priceOptional =
		!recurring &&
		(state === "active" || (state === "void" && work?.state === "active"));
	const totalMinutes = Number(hours) * 60 + Number(mins);
	const amount =
		kind === "hourly"
			? Math.round((minor(price) * totalMinutes) / 60)
			: minor(price) * (recurring ? Number(quantity) : 1);
	const back = () =>
		open(edit && work ? { type: "details", id: work.id } : null);
	function assign(id?: number, rate?: number) {
		setClient(id);
		if (payer === id) setPayer(undefined);
		if (!price && kind === "hourly")
			setPrice(decimal(rate ?? companies.find((c) => c.id === id)?.rate_minor));
	}
	function submit(e: Form) {
		const get = read(e);
		run(async (save) => {
			if (
				!Number.isSafeInteger(amount) ||
				(amount < 1 &&
					!(
						priceOptional &&
						(!minor(price) || (kind === "hourly" && !totalMinutes))
					))
			)
				throw new Error(t("Проверьте сумму и длительность работы"));
			const base = {
				id: edit ? item.id : undefined,
				version: edit ? item.version : undefined,
				client_id: client,
				payer_id: payer || client,
				title: get("title"),
				price_minor: minor(price),
				note: get("note"),
			};
			if (recurring) {
				await save("save_subscription", {
					...base,
					location: get("location"),
					quantity: Number(quantity),
					start_date: day,
					end_date: get("end") || null,
					due_date: get("due_date") || null,
					active: !!get("active"),
				});
				go("subscriptions");
			} else {
				await save("save_work", {
					...base,
					kind,
					state,
					work_date: day,
					due_date: due || null,
					minutes: totalMinutes,
				});
				if (!edit) {
					setMonth(day.slice(0, 7));
					go("works", { state });
				}
			}
			open(null);
			refresh(recurring ? t("Подписка сохранена") : t("Работа сохранена"));
		});
	}
	const title = edit
		? recurring
			? t("Изменить подписку")
			: t("Изменить работу")
		: recurring
			? t("Новая подписка")
			: t("Новая работа");
	return (
		<>
			<Dialog title={title} close={back}>
				<form className="form" onSubmit={submit}>
					{(!edit || (!recurring && kind !== "monthly")) && (
						<div className="segments wide">
							{(Object.keys(kindNames) as Kind[])
								.filter((k) =>
									k === "monthly"
										? !work && can("subscriptions.write")
										: can("works.write"),
								)
								.map((k) => (
									<button
										key={k}
										type="button"
										disabled={locked}
										aria-pressed={kind === k}
										onClick={() => {
											if (k !== kind) {
												setKind(k);
												setPrice(
													k === "hourly"
														? decimal(
																companies.find((c) => c.id === client)
																	?.rate_minor,
															)
														: "",
												);
											}
										}}
									>
										{kindNames[k]}
									</button>
								))}
						</div>
					)}
					<label className="wide">
						{recurring ? t("Название подписки") : t("Название работы")}
						<input
							name="title"
							defaultValue={item?.title}
							required
							maxLength={160}
							placeholder={
								recurring
									? t("Например, лицензия на программу")
									: t("Например, настройка сервера")
							}
						/>
					</label>
					<div className="field">
						{t("Клиент")}
						<div className="field-row">
							<CompanySelect
								placeholder={t("Выберите клиента")}
								value={client}
								set={assign}
								required
								disabled={locked}
							/>
							{!locked && can("companies.write") && (
								<button
									type="button"
									className="icon"
									aria-label={t("Добавить клиента")}
									title={t("Новая компания")}
									onClick={() => setInline("client")}
								>
									<Plus />
								</button>
							)}
						</div>
					</div>
					<div className="field">
						{t("Кто платит")}
						<div className="field-row">
							<CompanySelect
								placeholder={t("Клиент напрямую")}
								value={payer}
								set={(id) => setPayer(id === client ? undefined : id)}
								disabled={locked}
							/>
							{!locked && can("companies.write") && (
								<button
									type="button"
									className="icon"
									aria-label={t("Добавить плательщика")}
									title={t("Новая компания")}
									onClick={() => setInline("payer")}
								>
									<Plus />
								</button>
							)}
						</div>
					</div>
					<label>
						{recurring ? t("Начало подписки") : t("Дата работы")}
						<input
							type="date"
							value={day}
							required
							min="2000-01-01"
							max="2099-12-31"
							disabled={locked || (edit && kind === "monthly")}
							onChange={(e) => {
								if (recurring) return setStartDate(e.target.value);
								setWorkDay(e.target.value);
								if (due < e.target.value) setDue("");
							}}
						/>
					</label>
					{recurring ? (
						<label>
							{t("Конец подписки")}
							<input
								type="date"
								min={day}
								max="2099-12-31"
								defaultValue={subscription?.end_date ?? ""}
								name="end"
							/>
						</label>
					) : (
						<label>
							{t("Статус задачи")}
							<select
								value={state}
								disabled={locked || completed}
								onChange={(e) => setState(e.target.value as Stage)}
							>
								{(Object.keys(stages) as Stage[])
									.filter((s) =>
										completed ? s === "done" : s !== "void" || edit,
									)
									.map((s) => (
										<option key={s} value={s}>
											{stages[s]}
										</option>
									))}
							</select>
						</label>
					)}
					{recurring && (
						<>
							<label>
								{t("Дата оплаты")}
								<input
									type="date"
									name="due_date"
									min="2000-01-01"
									max="2099-12-31"
									defaultValue={subscription?.due_date ?? ""}
								/>
							</label>
							<label>
								{t("Точка или объект")}
								<input
									name="location"
									defaultValue={subscription?.location}
									placeholder={t("Например, магазин № 1")}
									maxLength={120}
								/>
							</label>
							<p className="hint wide">
								{t(
									"День оплаты повторяется ежемесячно. Без даты чек остаётся в долге без просрочки.",
								)}
								{edit &&
									` ${t("Новый срок применяется ко всем непогашенным чекам.")}`}
							</p>
						</>
					)}
					<label htmlFor="price">
						{recurring
							? t("За лицензию в месяц")
							: kind === "hourly"
								? t("Ставка за час")
								: t("Сумма")}
						, {currency}
						<Price
							optional={priceOptional}
							id="price"
							value={price}
							set={setPrice}
							disabled={locked}
						/>
					</label>
					{!recurring && (
						<div className="field">
							{t("Время работы")}
							<div className="field-row">
								<input
									type="number"
									aria-label={t("Часы")}
									min="0"
									max="744"
									placeholder="0"
									value={hours}
									disabled={locked}
									onChange={(e) => setHours(e.target.value)}
								/>
								{t("ч")}
								<input
									type="number"
									aria-label={t("Минуты")}
									min="0"
									max="59"
									placeholder="0"
									value={mins}
									disabled={locked}
									onChange={(e) => setMins(e.target.value)}
								/>
								{t("мин")}
							</div>
						</div>
					)}
					{recurring ? (
						<>
							<label>
								{t("Количество лицензий")}
								<input
									type="number"
									inputMode="numeric"
									required
									min="1"
									max="100000"
									step="1"
									value={quantity}
									onChange={(e) => setQuantity(e.target.value)}
								/>
							</label>
							<label className="check">
								<input
									type="checkbox"
									name="active"
									defaultChecked={subscription ? !!subscription.active : true}
								/>
								{t("Начисления включены")}
							</label>
						</>
					) : (
						<label>
							{t("Оплатить до")}
							<input
								type="date"
								value={due}
								disabled={!!work?.subscription_id}
								min={day}
								max="2099-12-31"
								onChange={(e) => setDue(e.target.value)}
							/>
						</label>
					)}
					<div className="total">
						<span>{recurring ? t("В месяц") : t("Итого")}</span>
						<strong>
							{priceOptional && !amount ? (
								t("Цена не задана")
							) : (
								<>
									{money(Number.isFinite(amount) ? amount : 0)} {currency}
								</>
							)}
						</strong>
					</div>
					{recurring && (
						<p className="hint wide">
							{t(
								"Первый чек — в день начала подписки, затем 1-го числа каждого месяца.",
							)}{" "}
							{edit
								? t(
										"Новый тариф действует на будущие чеки. Месяцы паузы пропускаются.",
									)
								: t("За прошедшие месяцы чеки создадутся сразу.")}
						</p>
					)}
					{locked && (
						<p className="hint wide">
							{t(
								"По чеку есть оплаты. Для изменения суммы или плательщика сначала отмените их.",
							)}
						</p>
					)}
					<Note value={item?.note} />
					<Footer
						busy={busy}
						error={error}
						back={back}
						title={
							edit
								? t("Сохранить")
								: recurring
									? t("Создать подписку")
									: t("Добавить работу")
						}
					/>
				</form>
			</Dialog>
			{inline && (
				<CompanyEditor
					close={() => setInline(undefined)}
					onSaved={(c) => {
						if (inline === "client") assign(c.id, c.rate_minor);
						else setPayer(c.id);
						setInline(undefined);
						refresh(t("Компания добавлена"), true);
					}}
				/>
			)}
		</>
	);
}
function CancelCheck({ work, back }: { work: Work; back: () => void }) {
	const {
		refresh,
		open,
		session: { currency },
	} = useStore();
	const { busy, error, run } = useMutation();
	function submit(e: Form) {
		const reason = read(e)("reason");
		run(async (save) => {
			if (!reason) throw new Error(t("Укажите причину отмены"));
			await save("cancel_work", { id: work.id, version: work.version, reason });
			open(null);
			refresh(t("Чек отменён"));
		});
	}
	return (
		<Dialog
			title={t("Отменить чек № {id}?", { id: work.id })}
			close={() => !busy && back()}
		>
			<form className="form" onSubmit={submit}>
				<div className="note wide">
					{work.title}
					<br />
					{work.payer} · {money(work.total_minor)} {currency}
				</div>
				<p className="hint wide">
					{t(
						"Сумма выйдет из начислений и долга. Чек сохранится в разделе «Отменённые» только для просмотра. Вернуть его в работу нельзя.",
					)}
					{work.subscription_id &&
						` ${t("Подписка продолжит действовать по своему расписанию. Повторного чека за этот месяц не будет.")}`}
				</p>
				<label className="wide">
					{t("Причина отмены")}
					<textarea
						required
						name="reason"
						rows={3}
						maxLength={500}
						disabled={busy}
					/>
				</label>
				{error && (
					<div role="alert" className="error wide">
						{error}
					</div>
				)}
				<div className="footer wide">
					<button
						className="secondary"
						type="button"
						onClick={back}
						disabled={busy}
					>
						{t("Назад")}
					</button>
					<button className="secondary danger" type="submit" disabled={busy}>
						{busy ? t("Отмена…") : t("Подтвердить отмену")}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

type Resolution = "done" | "void";

function ResolveDispute({
	work,
	resolution,
	back,
}: {
	work: Work;
	resolution: Resolution;
	back: () => void;
}) {
	const {
		refresh,
		open,
		session: { currency },
	} = useStore();
	const { busy, error, run } = useMutation();
	const cancel = resolution === "void";
	function submit(e: Form) {
		const reason = read(e)("reason");
		run(async (save) => {
			if (!reason) throw new Error(dispute("Укажите решение по спору"));
			await save("resolve_dispute", {
				work_id: work.id,
				version: work.version,
				resolution,
				reason,
			});
			open(null);
			refresh(cancel ? t("Чек отменён") : dispute("Спор закрыт"));
		});
	}
	return (
		<Dialog
			title={
				cancel
					? t("Отменить чек № {id}?", { id: work.id })
					: dispute("Завершить работу № {id}?", { id: work.id })
			}
			close={() => !busy && back()}
		>
			<form className="form" onSubmit={submit}>
				<div className="note wide">
					{work.title}
					<br />
					{work.payer} · {money(work.total_minor)} {currency}
				</div>
				<p className="hint wide">
					{cancel
						? t(
								"Сумма выйдет из начислений и долга. Чек сохранится в разделе «Отменённые» только для просмотра. Вернуть его в работу нельзя.",
							)
						: dispute("Спор закроется. Начисление и все оплаты сохранятся.")}
					{cancel &&
						work.subscription_id &&
						` ${t("Подписка продолжит действовать по своему расписанию. Повторного чека за этот месяц не будет.")}`}
				</p>
				<label className="wide">
					{dispute("Решение по спору")}
					<span className="hint">
						{dispute("Автор спора увидит текст решения.")}
					</span>
					<textarea
						required
						name="reason"
						rows={3}
						maxLength={500}
						disabled={busy}
					/>
				</label>
				{error && (
					<div role="alert" className="error wide">
						{error}
					</div>
				)}
				<div className="footer wide">
					<button
						className="secondary"
						type="button"
						onClick={back}
						disabled={busy}
					>
						{t("Назад")}
					</button>
					<button
						className={cancel ? "secondary danger" : "primary"}
						type="submit"
						disabled={busy}
					>
						{busy
							? t("Сохранение…")
							: cancel
								? t("Подтвердить отмену")
								: dispute("Подтвердить завершение")}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

function Dispute({
	work,
	resolve,
}: {
	work: Work;
	resolve: (resolution: Resolution) => void;
}) {
	const { can } = useStore();
	if (!work.disputed && !work.dispute_resolution) return null;
	return (
		<section className={work.disputed ? "staff-dispute open" : "staff-dispute"}>
			<div>
				<strong>{dispute("Причина спора")}</strong>
				<p>{work.dispute_reason || t("Не указана")}</p>
			</div>
			{work.dispute_resolution && (
				<div>
					<strong>
						{dispute("Спор закрыт")} ·{" "}
						{work.dispute_resolution === "void"
							? t("Чек отменён")
							: dispute("Работа подтверждена")}
					</strong>
					<p>{work.dispute_reply}</p>
				</div>
			)}
			{work.disputed && can("works.write") && (
				<>
					{work.paid_minor > 0 && (
						<p className="hint">
							{t("Для отмены чека сначала отмените каждую оплату отдельно.")}
							{!can("payments.reverse") &&
								` ${t("Обратитесь к пользователю с правом отмены оплат.")}`}
						</p>
					)}
					<div className="footer">
						<button
							type="button"
							className="secondary danger"
							disabled={work.paid_minor > 0}
							onClick={() => resolve("void")}
						>
							{dispute("Отменить")}
						</button>
						<button
							type="button"
							className="primary"
							onClick={() => resolve("done")}
						>
							{dispute("Завершить")}
						</button>
					</div>
				</>
			)}
		</section>
	);
}

function Detail({ id }: { id: number }) {
	const {
		open,
		can,
		session: { currency },
	} = useStore();
	const [offset, setOffset] = useState(0);
	const result = useQuery<Work>("get_work", { id });
	const payments = useQuery<List<Payment>>(
		"list_payments",
		{
			work_id: id,
			include_reversed: true,
			offset,
			limit: 5,
		},
		can("payments.read"),
	);
	const w = result.result;
	const [copy, setCopy] = useState(false);
	const [cancelling, setCancelling] = useState(false);
	const [resolution, resolve] = useState<Resolution>();
	const editable = can("works.write") && w?.state !== "void" && !w?.disputed;
	if (resolution && w?.disputed && can("works.write"))
		return (
			<ResolveDispute
				work={w}
				resolution={resolution}
				back={() => resolve(undefined)}
			/>
		);
	if (copy && w) return <WorkEditor work={w} monthly={false} copy />;
	if (cancelling && w && editable && w.state === "done" && !w.paid_minor)
		return <CancelCheck work={w} back={() => setCancelling(false)} />;
	return (
		<Dialog title={t("Чек № {id}", { id })} close={() => open(null)}>
			{!w ? (
				<Loading error={result.error} />
			) : (
				<div className="details">
					<div className="section-head">
						<h3>{w.title}</h3>
						<Status work={w} />
					</div>
					<Dispute work={w} resolve={resolve} />
					<dl>
						<dt>{t("Клиент")}</dt>
						<dd>{w.client}</dd>
						<dt>{t("Плательщик")}</dt>
						<dd>{w.payer}</dd>
						<dt>{t("Дата работы")}</dt>
						<dd>{fullDate(w.work_date)}</dd>
						<dt>{t("Тип")}</dt>
						<dd>
							{kindNames[w.kind]}
							{w.kind === "hourly" && w.price_minor > 0
								? ` · ${money(w.price_minor)} ${currency}/${t("ч")}`
								: ""}
						</dd>
						<dt>{t("Время")}</dt>
						<dd>{duration(w.minutes + (w.pack_minutes ?? 0))}</dd>
						<dt>{t("Срок оплаты")}</dt>
						<dd>{w.due_date ? fullDate(w.due_date) : t("Не задан")}</dd>
						<dt>{t("Сумма")}</dt>
						<dd>
							{w.total_minor > 0
								? `${money(w.total_minor)} ${currency}`
								: t("Цена не задана")}
						</dd>
						{w.state === "void" && (
							<>
								<dt>{t("Дата отмены")}</dt>
								<dd>{w.void_date ? fullDate(w.void_date) : t("Не указана")}</dd>
								{(!w.dispute_reply || w.void_reason !== w.dispute_reply) && (
									<>
										<dt>{t("Причина отмены")}</dt>
										<dd>{w.void_reason || t("Не указана")}</dd>
									</>
								)}
							</>
						)}
						{w.state === "done" && (
							<>
								<dt>{t("Оплачено")}</dt>
								<dd>
									{money(w.paid_minor)} {currency}
								</dd>
								<dt>{t("К получению")}</dt>
								<dd>
									<strong>
										{money(w.total_minor - w.paid_minor)} {currency}
									</strong>
								</dd>
							</>
						)}
					</dl>
					<WorkTasks key={w.id} work={w} />
					{!can("payments.read") ? null : payments.result ? (
						payments.result.total > 0 && (
							<>
								<h3>{t("История оплат")}</h3>
								{payments.result.items.map((p) => (
									<div
										className={`payment-row ${p.reversed ? "reversed" : ""}`}
										key={p.id}
									>
										<span>
											{fullDate(p.paid_date)} {p.note}
										</span>
										<strong>
											{money(p.amount_minor)} {currency}
										</strong>
										<UndoPayment payment={p} />
									</div>
								))}
								<Pager data={payments.result} onPage={setOffset} />
							</>
						)
					) : (
						<Loading error={payments.error} />
					)}
					{editable && w.state === "done" && w.paid_minor > 0 && (
						<p className="hint">
							{t("Для отмены чека сначала отмените каждую оплату отдельно.")}
							{!can("payments.reverse") &&
								` ${t("Обратитесь к пользователю с правом отмены оплат.")}`}
						</p>
					)}
					<div className="footer">
						{editable && w.state === "done" && (
							<button
								className="link danger"
								type="button"
								onClick={() => setCancelling(true)}
								disabled={w.paid_minor > 0}
							>
								{t("Отменить чек")}
							</button>
						)}
						{editable && w.kind !== "monthly" && (
							<button
								className="icon"
								type="button"
								aria-label={t("Скопировать работу")}
								title={t("Скопировать работу")}
								onClick={() => setCopy(true)}
							>
								<Copy />
							</button>
						)}
						{editable && (
							<button
								className="secondary"
								type="button"
								onClick={() => open({ type: "work", item: w })}
							>
								<Pencil size={16} />
								{t("Изменить")}
							</button>
						)}
						{can("payments.write") && payable(w) && (
							<button
								className="primary"
								type="button"
								onClick={() => open({ type: "payment", item: w })}
							>
								<CircleDollarSign size={18} />
								{t("Внести оплату")}
							</button>
						)}
					</div>
				</div>
			)}
		</Dialog>
	);
}
function Pay({ work: w }: { work: Work }) {
	const {
		refresh,
		open,
		session: { currency },
	} = useStore();
	const { busy, error, run } = useMutation();
	const [price, setPrice] = useState(decimal(w.total_minor - w.paid_minor));
	const back = () => open({ type: "details", id: w.id });
	function submit(e: Form) {
		const get = read(e);
		run(async (save) => {
			await save("record_payment", {
				work_id: w.id,
				version: w.version,
				amount_minor: minor(price),
				paid_date: get("date") || null,
				note: get("note"),
			});
			refresh(t("Оплата учтена"));
			back();
		});
	}
	return (
		<Dialog title={t("Внести оплату")} close={back}>
			<form className="form" onSubmit={submit}>
				<div className="note wide">
					{w.title}
					<br />
					{w.payer} · {t("Остаток")} {money(w.total_minor - w.paid_minor)}{" "}
					{currency}
				</div>
				<label htmlFor="payment">
					{t("Получено")}, {currency}
					<Price id="payment" value={price} set={setPrice} />
				</label>
				<PaymentDate min={w.work_date} />
				<Note />
				<Footer
					busy={busy}
					error={error}
					back={back}
					title={t("Учесть оплату")}
				/>
			</form>
		</Dialog>
	);
}
export function Modal({ state }: { state: ModalState }) {
	const { open, refresh } = useStore();
	switch (state?.type) {
		case "company":
			return (
				<CompanyEditor
					item={state.item}
					onSaved={() => {
						open(null);
						refresh(t("Компания сохранена"), true);
					}}
					close={() => open(null)}
				/>
			);
		case "subscription":
			return <WorkEditor subscription={state.item} monthly />;
		case "work":
			return <WorkEditor work={state.item} monthly={false} />;
		case "details":
			return <Detail id={state.id} />;
		case "payment":
			return <Pay work={state.item} />;
		case "profile":
			return <Profile />;
		default:
			return null;
	}
}
