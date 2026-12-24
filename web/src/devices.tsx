import {
	ChevronRight,
	Monitor,
	Plus,
	QrCode,
	RefreshCw,
	Search,
	SquarePen,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import {
	CompanyName,
	Dialog,
	Empty,
	fullDate,
	type List,
	Loading,
	money,
	Pager,
	type Subscription,
	useMutation,
	useQuery,
	useSearch,
	useStore,
} from "./core";
import { t } from "./devicesMessages";
import { locale } from "./i18n";
import { CompanySelect } from "./worklist";
import { t as work } from "./workMessages";
import "./devices.css";

const statuses = {
	online: "В сети",
	offline: "Нет связи",
	never: "Не подключалось",
	disabled: "Отключено",
} as const;
const terms = {
	active: "Действует",
	planned: "Запланирована",
	paused: "На паузе",
	ended: "Завершена",
} as const;
const events = {
	registered: "Регистрация",
	activated: "Активация",
	disabled: "Отключение",
	updated: "Изменение",
	transferred: "Перенос",
	software: "Обновление ПО",
} as const;

interface Assignment {
	subscription_id: number;
	device_id: string;
	product: string;
	software_version: string;
	active: boolean;
	version: number;
}
interface Device extends Assignment {
	id: number;
	status: keyof typeof statuses;
	last_seen: number | null;
}
interface Change extends Assignment {
	changed_at: number;
	event: keyof typeof events;
	actor_id: number;
}
type Contract = Pick<
	Subscription,
	| "id"
	| "title"
	| "client_id"
	| "client"
	| "payer"
	| "location"
	| "quantity"
	| "status"
	| "end_date"
	| "price_minor"
> & {
	registered: number;
	outstanding_minor: number | null;
};
interface Registry extends List<Device> {
	contracts: Contract[];
	contract_count: number;
	outstanding_minor: number | null;
	currency: string;
}

function timestamp(seconds: number) {
	return new Date(seconds * 1000).toLocaleString(locale, {
		dateStyle: "short",
		timeStyle: "short",
	});
}

function DeviceStatus({ device }: { device: Device }) {
	const color = {
		online: "paid",
		offline: "waiting",
		disabled: "void",
		never: "planned",
	}[device.status];
	return (
		<span className={`status ${color}`}>
			<i />
			{t(statuses[device.status])}
		</span>
	);
}

type Choice = Pick<Contract, "id" | "client" | "title" | "location">;
function option(s: Choice) {
	return [`#${s.id}`, s.client, s.location, s.title]
		.filter(Boolean)
		.join(" · ");
}

function SubscriptionPicker({
	selected,
	choose,
}: {
	selected?: Choice;
	choose: (s: Choice) => void;
}) {
	const [text, setText] = useState("");
	const [offset, page] = useState(0);
	const { result, error } = useQuery<List<Subscription>>("list_subscriptions", {
		search: useSearch(text),
		limit: 50,
		offset,
	});
	const rows: Choice[] = result?.items ?? [];
	const options =
		selected && !rows.some((s) => s.id === selected.id)
			? [selected, ...rows]
			: rows;
	return (
		<div className="wide device-subscription">
			<label>
				{t("Поиск подписки")}
				<input
					type="search"
					value={text}
					maxLength={120}
					onChange={(e) => {
						setText(e.target.value);
						page(0);
					}}
					placeholder={work("Поиск…")}
				/>
			</label>
			<label>
				{work("Подписка")}
				<select
					value={selected?.id ?? ""}
					onChange={(e) => {
						const next = options.find((s) => s.id === Number(e.target.value));
						if (next) choose(next);
					}}
					required
				>
					<option value="" disabled>
						{t("Выберите подписку")}
					</option>
					{options.map((s) => (
						<option value={s.id} key={s.id}>
							{option(s)}
						</option>
					))}
				</select>
			</label>
			{!result ? (
				<Loading error={error} />
			) : result.total ? (
				<Pager data={result} onPage={page} />
			) : (
				<p className="hint">{t("Нет подходящих подписок")}</p>
			)}
		</div>
	);
}

function DeviceForm({
	item,
	contract,
	close,
}: {
	item?: Device;
	contract?: Contract;
	close: () => void;
}) {
	const { refresh } = useStore();
	const { run, busy, error } = useMutation();
	const [selected, choose] = useState<Choice | undefined>(contract);
	const [product, changeProduct] = useState(item?.product ?? "");
	const [deviceId, changeId] = useState(item?.device_id ?? "");
	const transferring =
		!!item &&
		(selected?.id !== item.subscription_id ||
			item.device_id.toLowerCase() !== deviceId.trim().toLowerCase());

	function submit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (!selected) return;
		const form = new FormData(e.currentTarget);
		run(async (save) => {
			await save("save_device", {
				id: item?.id,
				version: item?.version,
				subscription_id: selected.id,
				device_id: deviceId,
				product,
				software_version: form.get("software_version"),
				active: form.has("active"),
			});
			refresh(t("Устройство сохранено"));
			close();
		});
	}
	return (
		<Dialog
			title={item ? t("Изменить привязку") : t("Добавить устройство")}
			close={() => !busy && close()}
		>
			<form className="form" onSubmit={submit}>
				<SubscriptionPicker
					selected={selected}
					choose={(s) => {
						if (!product.trim() || product === selected?.title)
							changeProduct(s.title);
						choose(s);
					}}
				/>
				<label className="wide">
					{t("Продукт")}
					<input
						required
						maxLength={160}
						value={product}
						onChange={(e) => changeProduct(e.target.value)}
					/>
				</label>
				<label>
					{t("ID устройства")}
					<input
						required
						value={deviceId}
						onChange={(e) => changeId(e.target.value)}
						maxLength={96}
						pattern="[A-Za-z0-9][A-Za-z0-9._:\-]*"
						title={t(
							"Первая буква или цифра. Допустимы A–Z, a–z, 0–9, точка, дефис, двоеточие и подчёркивание.",
						)}
						placeholder="POS-002"
						autoComplete="off"
					/>
				</label>
				<label>
					{t("Версия ПО")}
					<input
						name="software_version"
						maxLength={64}
						defaultValue={item?.software_version}
						placeholder="3.1.0"
					/>
				</label>
				<label className="wide check">
					<input
						name="active"
						type="checkbox"
						defaultChecked={item?.active ?? true}
					/>
					{t("Устройство активно")}
				</label>
				<p className="hint wide">
					{item
						? t(
								"Для переноса измените ID устройства или подписку. Начисления останутся прежними.",
							)
						: t(
								"Регистрация занимает одно место в подписке. Отключение освобождает место и сохраняет начисления.",
							)}
				</p>
				{transferring && (
					<p className="wide note">
						{t(
							"Проверьте новый ID и версию ПО. После переноса ожидается новое подключение.",
						)}
					</p>
				)}
				{error && (
					<p role="alert" className="wide error">
						{error}
					</p>
				)}
				<div className="wide footer">
					<button
						type="button"
						className="secondary"
						onClick={close}
						disabled={busy}
					>
						{work("Отмена")}
					</button>
					<button
						className="primary"
						type="submit"
						disabled={busy || !selected || !product.trim()}
					>
						{busy
							? work("Сохранение…")
							: transferring
								? t("Перенести лицензию")
								: work("Сохранить")}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

function DeviceQR({ id }: { id: number }) {
	const { result, error } = useQuery<{
		size: number;
		path: string;
		url: string;
	}>("device_qr", { id, local_port: Number(location.port) || 8765 });
	if (!result) return <Loading error={error} />;
	return (
		<div className="device-qr">
			<svg
				role="img"
				shapeRendering="crispEdges"
				width={176}
				height={176}
				viewBox={`0 0 ${result.size} ${result.size}`}
			>
				<title>{t("QR-код карточки")}</title>
				<path d={result.path} />
			</svg>
			<div>
				<strong>{result.url}</strong>
				<p className="hint">
					{result.url.startsWith("https://")
						? t("Для просмотра нужно войти в CRM.")
						: t(
								"Локальная ссылка работает только на этом компьютере. Для телефона настройте HTTPS-домен.",
							)}
				</p>
			</div>
		</div>
	);
}

function DeviceHistory({ id }: { id: number }) {
	const [offset, page] = useState(0);
	const { result, error } = useQuery<List<Change>>("device_history", {
		id,
		offset,
		limit: 10,
	});
	if (!result) return <Loading error={error} />;
	return (
		<div>
			<h3>{t("История устройства")}</h3>
			{result.items.map((h) => (
				<div className="device-event" key={h.version}>
					<span>
						<strong>{t(events[h.event])}</strong> · {timestamp(h.changed_at)}
						<small>
							{t("Пользователь № {id}", { id: h.actor_id })} ·{" "}
							{work("Подписка")} #{h.subscription_id}
						</small>
					</span>
					<span>
						{h.device_id}
						<small>
							{[h.product, h.software_version, !h.active ? t("Отключено") : ""]
								.filter(Boolean)
								.join(" · ")}
						</small>
					</span>
				</div>
			))}
			<Pager data={result} onPage={page} />
		</div>
	);
}

function DeviceCard({ id, close }: { id: number; close: () => void }) {
	const { can, go, session } = useStore();
	const [qr, showQR] = useState(false);
	const [editing, edit] = useState(false);
	const { result, error } = useQuery<Registry>("list_devices", { id });
	const item = result?.items[0],
		contract = result?.contracts[0];
	if (editing && item && contract)
		return (
			<DeviceForm item={item} contract={contract} close={() => edit(false)} />
		);
	return (
		<Dialog title={t("Устройство № {id}", { id })} close={close}>
			{!result ? (
				<Loading error={error} />
			) : !item || !contract ? (
				<Empty>{t("Устройства не найдены")}</Empty>
			) : (
				<div className="details device-card">
					<div className="total">
						<strong>
							{item.device_id} · {item.product}
						</strong>
						<DeviceStatus device={item} />
					</div>
					<div>
						<button
							type="button"
							className="link"
							onClick={() =>
								go("subscriptions", {
									company_id: contract.client_id,
									search: contract.title.slice(0, 120),
								})
							}
						>
							{option(contract)}
						</button>
						<p className="hint">
							{work("Плательщик")} · {contract.payer}
						</p>
						<p className="hint">
							{work(terms[contract.status])}
							{contract.end_date && ` · ${fullDate(contract.end_date)}`}
						</p>
						<p>
							{t("Версия ПО")} · {item.software_version || "—"}
						</p>
						<p>
							{t("Последняя связь")} ·{" "}
							{item.last_seen ? timestamp(item.last_seen) : "—"}
						</p>
						{contract.outstanding_minor !== null && (
							<p>
								{t("Долг по договору")} ·{" "}
								<strong>
									{money(contract.outstanding_minor)} {session.currency}
								</strong>
							</p>
						)}
					</div>
					<div className="actions">
						<button
							type="button"
							className="secondary"
							aria-expanded={qr}
							onClick={() => showQR(!qr)}
						>
							<QrCode size={16} />
							QR
						</button>
						{can("works.read") && (
							<button
								className="secondary"
								type="button"
								onClick={() =>
									go("works", { subscription_id: item.subscription_id }, true)
								}
							>
								{work("Чеки")}
							</button>
						)}
						{can("subscriptions.write") && (
							<button
								className="primary"
								type="button"
								onClick={() => edit(true)}
							>
								<SquarePen size={16} />
								{t("Изменить привязку")}
							</button>
						)}
					</div>
					{qr && <DeviceQR id={id} />}
					<DeviceHistory id={id} />
				</div>
			)}
		</Dialog>
	);
}

function ContractGroup({
	contract,
	items,
	currency,
}: {
	contract: Contract;
	items: Device[];
	currency: string;
}) {
	const { go } = useStore();
	return (
		<section className="device-contract">
			<div className="device-caption">
				<div>
					<CompanyName name={contract.client} />
					<small>
						{work("Плательщик")} · {contract.payer}
					</small>
				</div>
				<div>
					<strong>
						{[contract.location, contract.title].filter(Boolean).join(" · ")}
					</strong>
					<small>
						#{contract.id} · {work(terms[contract.status])} ·{" "}
						<span
							className={
								contract.registered > contract.quantity ? "late" : undefined
							}
						>
							{t("Занято {used} из {total}", {
								used: contract.registered,
								total: contract.quantity,
							})}
						</span>
					</small>
				</div>
				<div className="right">
					{contract.outstanding_minor !== null && (
						<strong>
							{t("Долг по договору")} · {money(contract.outstanding_minor)}{" "}
							{currency}
						</strong>
					)}
					<small>
						{t("За лицензию")} · {money(contract.price_minor)} {currency}
					</small>
				</div>
			</div>
			{items.map((item) => (
				<button
					key={item.id}
					type="button"
					className="device-row"
					onClick={() => go("devices", { device_id: item.id })}
				>
					<Monitor size={18} />
					<span>
						<strong>{item.device_id}</strong>
						<small>
							{item.product}
							{item.software_version && ` · ${item.software_version}`}
						</small>
					</span>
					<span>
						{item.last_seen ? timestamp(item.last_seen) : "—"}
						<small>{t("Последняя связь")}</small>
					</span>
					<DeviceStatus device={item} />
					<ChevronRight size={16} />
				</button>
			))}
		</section>
	);
}

function DeviceList({ data }: { data: Registry }) {
	const grouped = new Map<number, Device[]>();
	for (const d of data.items) {
		const group = grouped.get(d.subscription_id);
		if (group) group.push(d);
		else grouped.set(d.subscription_id, [d]);
	}
	return (
		<>
			<div className="device-summary">
				<span>
					{t("Устройства")} <strong>{data.total}</strong>
				</span>
				<span>
					{t("Подписки")} <strong>{data.contract_count}</strong>
				</span>
				{data.outstanding_minor !== null && (
					<span title={t("Каждый договор учтён один раз.")}>
						{t("Долг по подпискам")}{" "}
						<strong>
							{money(data.outstanding_minor)} {data.currency}
						</strong>
					</span>
				)}
			</div>
			{data.contracts.map((contract) => (
				<ContractGroup
					key={contract.id}
					contract={contract}
					items={grouped.get(contract.id) ?? []}
					currency={data.currency}
				/>
			))}
		</>
	);
}

export function Devices() {
	const { nav, go, refresh, can } = useStore();
	const [create, showCreate] = useState(false);
	const [search, setSearch] = useState("");
	const [company, setCompany] = useState<number>();
	const [status, setStatus] = useState("");
	const [contract, setContract] = useState("");
	const [offset, page] = useState(0);
	const { result, error } = useQuery<Registry>("list_devices", {
		search: useSearch(search),
		company_id: company,
		status: status || undefined,
		contract_status: contract || undefined,
		limit: 30,
		offset,
	});
	const filtered = !!(search || company || status || contract || offset);
	const selected = nav.filter.device_id;
	return (
		<div className="panel device-registry">
			<div className="tools">
				<label className="search">
					<Search size={17} />
					<input
						type="search"
						aria-label={work("Поиск")}
						maxLength={120}
						placeholder={t("ID, продукт, точка…")}
						value={search}
						onChange={(e) => {
							setSearch(e.target.value);
							page(0);
						}}
					/>
				</label>
				<CompanySelect
					archived
					value={company}
					placeholder={work("Все компании")}
					set={(n) => {
						setCompany(n);
						page(0);
					}}
				/>
				<select
					aria-label={work("Статус")}
					value={status}
					onChange={(e) => {
						setStatus(e.target.value);
						page(0);
					}}
				>
					<option value="">{work("Все статусы")}</option>
					{Object.entries(statuses).map(([key, label]) => (
						<option value={key} key={key}>
							{t(label)}
						</option>
					))}
				</select>
				<select
					aria-label={work("Статус подписки")}
					value={contract}
					onChange={(e) => {
						setContract(e.target.value);
						page(0);
					}}
				>
					<option value="">{work("Все подписки")}</option>
					{Object.entries(terms).map(([key, label]) => (
						<option value={key} key={key}>
							{work(label)}
						</option>
					))}
				</select>
				<button
					type="button"
					className="icon"
					aria-label={t("Обновить")}
					title={t("Обновить")}
					onClick={() => refresh()}
				>
					<RefreshCw />
				</button>
				{filtered && (
					<button
						className="link"
						type="button"
						onClick={() => {
							setSearch("");
							setCompany(undefined);
							setContract("");
							setStatus("");
							page(0);
						}}
					>
						{work("Сбросить")}
					</button>
				)}
				{can("subscriptions.write") && (
					<button
						className="primary"
						type="button"
						onClick={() => showCreate(true)}
					>
						<Plus size={17} />
						{t("Добавить устройство")}
					</button>
				)}
			</div>
			{!result ? (
				<Loading error={error} />
			) : (
				<>
					{result.items.length ? (
						<DeviceList data={result} />
					) : (
						<Empty>
							{filtered ? t("Устройства не найдены") : t("Нет устройств")}
							{!filtered && (
								<button
									type="button"
									className="link"
									onClick={() => go("subscriptions")}
								>
									{t("Открыть подписки")}
								</button>
							)}
						</Empty>
					)}
					<Pager data={result} onPage={page} />
				</>
			)}
			<p className="hint device-foot">
				{t(
					"В сети при подключении за последние 15 минут. Данные передаёт интеграция через API.",
				)}{" "}
				{can("works.read") && t("Каждый договор учтён один раз.")}
			</p>
			{selected ? (
				<DeviceCard id={selected} key={selected} close={() => go("devices")} />
			) : (
				create && <DeviceForm close={() => showCreate(false)} />
			)}
		</div>
	);
}
