import {
	Building2,
	Cable,
	CalendarDays,
	ChartNoAxesCombined,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronsUpDown,
	CircleUserRound,
	ClipboardList,
	LayoutDashboard,
	LoaderCircle,
	Menu,
	PanelLeftClose,
	PanelLeftOpen,
	Plus,
	Repeat2,
	Settings2,
	UsersRound,
	Wallet,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { SignIn, Users } from "./access";
import { t } from "./baseMessages";
import { Connect } from "./connect";
import {
	type Company,
	configureLanguage,
	type Filter,
	loadCompanies,
	type ModalState,
	monthLabel,
	move,
	type Nav,
	type Page,
	type Right,
	type Session,
	type SessionResult,
	shortMonths,
	start,
	textError,
	type User,
	useStore,
	Workspace,
} from "./core";
import { Modal } from "./edit";
import { Overview } from "./overview";
import { Reports } from "./reports";
import { Settings } from "./settings";
import { Companies, Payments, Subscriptions, Works } from "./worklist";
import "./style.css";
import "./access.css";
import "./motion.css";

const pages = {
	overview: { icon: LayoutDashboard, label: "Обзор", view: Overview },
	works: { icon: ClipboardList, label: "Работы и чеки", view: Works },
	companies: { icon: Building2, label: "Компании", view: Companies },
	subscriptions: { icon: Repeat2, label: "Подписки", view: Subscriptions },
	payments: { icon: Wallet, label: "Оплаты", view: Payments },
	reports: { icon: ChartNoAxesCombined, label: "Отчёты", view: Reports },
	users: { icon: UsersRound, label: "Пользователи", view: Users },
	settings: { icon: Settings2, label: "Настройки", view: Settings },
	connect: { icon: Cable, label: "API и MCP", view: Connect },
} as const;
function available(page: Page, user: User) {
	if (page === "connect") return true;
	if (page === "users" || page === "settings") return user.admin;
	return user.permissions.includes(
		page === "overview" ? "reports.read" : (`${page}.read` as Right),
	);
}
function currentPage(): Page {
	const key = location.hash.slice(1);
	return Object.hasOwn(pages, key) ? (key as Page) : "overview";
}
function DateNav() {
	const { month, setMonth, session } = useStore();
	const [visible, toggle] = useState(false);
	const [year, setYear] = useState(Number(month.slice(0, 4)));
	const node = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!visible) return;
		function outside(e: PointerEvent) {
			if (!node.current?.contains(e.target as Node)) toggle(false);
		}
		function closeOnEscape(e: KeyboardEvent) {
			if (e.key === "Escape") toggle(false);
		}
		window.addEventListener("pointerdown", outside);
		window.addEventListener("keydown", closeOnEscape);
		return () => {
			window.removeEventListener("pointerdown", outside);
			window.removeEventListener("keydown", closeOnEscape);
		};
	}, [visible]);
	function choose(next: string) {
		setMonth(next);
		toggle(false);
	}
	return (
		<div className="date-nav" ref={node}>
			<button
				className="icon"
				type="button"
				aria-label={t("Предыдущий месяц")}
				disabled={month === "2000-01"}
				onClick={() => choose(move(month, -1))}
			>
				<ChevronLeft />
			</button>
			<button
				className="date-button"
				type="button"
				aria-expanded={visible}
				onClick={() => {
					toggle(!visible);
					setYear(Number(month.slice(0, 4)));
				}}
			>
				<CalendarDays size={17} />
				{monthLabel(month)}
				<ChevronDown size={15} />
			</button>
			<button
				className="icon"
				type="button"
				aria-label={t("Следующий месяц")}
				disabled={month === "2099-12"}
				onClick={() => choose(move(month, 1))}
			>
				<ChevronRight />
			</button>
			{visible && (
				<div className="calendar panel">
					<div className="section-head">
						<button
							className="icon"
							type="button"
							aria-label={t("Предыдущий год")}
							disabled={year <= 2000}
							onClick={() => setYear(year - 1)}
						>
							<ChevronLeft />
						</button>
						<strong>{year}</strong>
						<button
							type="button"
							className="icon"
							aria-label={t("Следующий год")}
							disabled={year >= 2099}
							onClick={() => setYear(year + 1)}
						>
							<ChevronRight />
						</button>
					</div>
					<div className="month-grid">
						{shortMonths.map((name, i) => {
							const key = `${year}-${String(i + 1).padStart(2, "0")}`;
							return (
								<button
									type="button"
									key={key}
									aria-pressed={key === month}
									onClick={() => choose(key)}
								>
									{name}
								</button>
							);
						})}
					</div>
					<button
						type="button"
						className="link"
						onClick={() => choose(session.today.slice(0, 7))}
					>
						{t("Текущий месяц")}
					</button>
				</div>
			)}
		</div>
	);
}
function Layout() {
	const { nav, month, go, session, open, can } = useStore();
	const [mobile, setMobile] = useState(false);
	const [slim, setSlim] = useState(false);
	const page = available(nav.page, session.user)
		? nav.page
		: ((Object.keys(pages) as Page[]).find((p) => available(p, session.user)) ??
			"connect");
	const allowAdd =
		page === "companies"
			? can("companies.write")
			: page === "payments"
				? can("payments.write")
				: page === "subscriptions"
					? can("subscriptions.write")
					: !["users", "connect", "settings"].includes(page) &&
						can("works.write");
	const { view: View, label } = pages[page];
	const dateVisible =
		!["connect", "settings", "companies", "subscriptions", "users"].includes(
			page,
		) && !(page === "works" && nav.all);
	const add =
		page === "companies"
			? t("Добавить компанию")
			: page === "subscriptions"
				? t("Добавить подписку")
				: page === "payments"
					? t("Внести оплату")
					: t("Добавить работу");
	function action() {
		if (page === "payments") go("works", { status: "outstanding" }, true);
		else if (page === "companies") open({ type: "company" });
		else if (page === "subscriptions") open({ type: "subscription" });
		else open({ type: "work" });
	}
	function item(key: Page) {
		const { icon: Icon, label: pageLabel } = pages[key];
		const title = t(pageLabel);
		return (
			<button
				type="button"
				key={key}
				title={title}
				aria-label={title}
				aria-current={key === page ? "page" : undefined}
				onClick={() => {
					go(key);
					setMobile(false);
				}}
			>
				<Icon size={20} />
				<span>{title}</span>
			</button>
		);
	}
	return (
		<div
			className={`shell${slim ? " slim" : ""}${mobile ? " mobile-open" : ""}`}
		>
			{mobile && (
				<button
					type="button"
					className="shade"
					aria-label={t("Закрыть меню")}
					onClick={() => setMobile(false)}
				/>
			)}
			<aside>
				<div className="brand">
					<img
						src={new URL("./logo.svg", import.meta.url).href}
						alt=""
						width={37}
						height={37}
					/>
					<span>27G Freelance</span>
					<button
						type="button"
						aria-label={t("Закрыть")}
						className="mobile icon"
						onClick={() => setMobile(false)}
					>
						<X />
					</button>
				</div>
				<nav>
					{(Object.keys(pages) as Page[])
						.filter(
							(p) =>
								p !== "connect" &&
								p !== "settings" &&
								available(p, session.user),
						)
						.map(item)}
				</nav>
				<div className="bottom">
					<nav>
						{available("settings", session.user) && item("settings")}
						{item("connect")}
						<button
							type="button"
							className="collapse"
							aria-label={slim ? t("Развернуть меню") : t("Свернуть меню")}
							title={slim ? t("Развернуть меню") : t("Свернуть меню")}
							onClick={() => setSlim(!slim)}
						>
							{slim ? (
								<PanelLeftOpen size={20} />
							) : (
								<PanelLeftClose size={20} />
							)}
							<span>{t("Свернуть меню")}</span>
						</button>
					</nav>
					<button
						type="button"
						className="profile"
						title={t("Моя учётная запись")}
						aria-label={t("Моя учётная запись")}
						onClick={() => {
							open({ type: "profile" });
							setMobile(false);
						}}
					>
						<span className="tint">
							<CircleUserRound size={20} />
						</span>
						<span>
							{session.user.name}
							<small>{session.user.login}</small>
						</span>
						<ChevronsUpDown size={16} />
					</button>
				</div>
			</aside>
			<main>
				<header>
					<button
						type="button"
						aria-label={t("Меню")}
						className="mobile icon"
						onClick={() => setMobile(true)}
					>
						<Menu />
					</button>
					<h1>{t(label)}</h1>
					<div className="head-actions">
						{dateVisible && <DateNav />}
						{allowAdd && (
							<button
								type="button"
								className="primary"
								aria-label={add}
								onClick={action}
							>
								<Plus size={19} />
								<span>{add}</span>
							</button>
						)}
					</div>
				</header>
				<View
					key={page === "reports" || page === "overview" ? page : page + month}
				/>
			</main>
		</div>
	);
}
function Dashboard({
	session,
	onExit,
}: {
	session: Session;
	onExit: (s: SessionResult) => void;
}) {
	const [month, setMonth] = useState(session.today.slice(0, 7));
	const [version, setVersion] = useState(0);
	const [companies, setCompanies] = useState<Company[]>([]);
	const [nav, setNav] = useState<Nav>({ page: currentPage(), filter: {} });
	const [modal, open] = useState<ModalState>(null);
	const [notice, notify] = useState("");
	const [error, setError] = useState("");
	const can = (key: Right) => session.user.permissions.includes(key);
	useEffect(() => {
		function pop() {
			setNav({ page: currentPage(), filter: {} });
			open(null);
		}
		window.addEventListener("popstate", pop);
		return () => window.removeEventListener("popstate", pop);
	}, []);
	const companyPicker =
		can("companies.read") &&
		(["works", "subscriptions", "reports", "payments"].includes(nav.page) ||
			["work", "subscription"].includes(modal?.type ?? "") ||
			(!available(nav.page, session.user) && can("works.read")));
	const [companyVersion, invalidate] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: reload the options when a company is saved.
	useEffect(() => {
		if (!companyPicker) return;
		const controller = new AbortController();
		loadCompanies(controller.signal)
			.then((rows) => {
				if (!controller.signal.aborted) setCompanies(rows);
			})
			.catch((e) => {
				if (!controller.signal.aborted) setError(textError(e));
			});
		return () => controller.abort();
	}, [companyPicker, companyVersion]);
	useEffect(() => {
		if (!notice) return;
		const t = setTimeout(() => notify(""), 3000);
		return () => clearTimeout(t);
	}, [notice]);
	function refresh(text?: string, companyChanged = false) {
		if (companyChanged) invalidate((v) => v + 1);
		setVersion((v) => v + 1);
		if (text) notify(text);
	}
	function go(page: Page, filter: Filter = {}, all = false) {
		if (!available(page, session.user)) return;
		if (page !== nav.page) {
			history.pushState(null, "", `#${page}`);
			window.scrollTo(0, 0);
		}
		setNav({ page, filter, all });
	}
	async function logout() {
		const data = await start("logout");
		history.replaceState(null, "", location.pathname);
		onExit(data);
	}
	if (error)
		return (
			<div className="empty" role="alert">
				{error}
				<button
					type="button"
					className="link"
					onClick={() => location.reload()}
				>
					{t("Обновить страницу")}
				</button>
			</div>
		);
	return (
		<Workspace.Provider
			value={{
				session,
				month,
				setMonth,
				nav,
				go,
				open,
				companies,
				version,
				refresh,
				logout,
				can,
			}}
		>
			<Layout />
			<Modal state={modal} />
			{notice && (
				<div className="toast" role="status">
					<Check size={18} />
					{notice}
				</div>
			)}
		</Workspace.Provider>
	);
}

function App() {
	const [session, set] = useState<SessionResult>();
	const [error, fail] = useState("");
	useEffect(() => {
		if (session?.language !== "auto") return;
		function followDevice() {
			configureLanguage("auto");
			set((current) => current && { ...current });
		}
		window.addEventListener("languagechange", followDevice);
		return () => window.removeEventListener("languagechange", followDevice);
	}, [session?.language]);
	useEffect(() => {
		let active = true;
		function check() {
			start("start")
				.then((info) => {
					if (active) set(info);
				})
				.catch((e) => {
					if (active) fail(textError(e));
				});
		}
		function expire() {
			set(undefined);
			check();
		}
		check();
		window.addEventListener("session-expired", expire);
		return () => {
			active = false;
			window.removeEventListener("session-expired", expire);
		};
	}, []);
	if (error)
		return (
			<div className="empty" role="alert">
				{error}
				<button
					className="link"
					type="button"
					onClick={() => location.reload()}
				>
					{t("Повторить")}
				</button>
			</div>
		);
	if (!session)
		return (
			<div className="empty">
				<LoaderCircle className="spin" />
				27G Freelance
			</div>
		);
	async function enter(next: SessionResult) {
		if (
			!document.startViewTransition ||
			!window.matchMedia("(prefers-reduced-motion: no-preference)").matches
		) {
			set(next);
			return;
		}
		const transition = document.startViewTransition(() =>
			flushSync(() => set(next)),
		);
		await transition.updateCallbackDone;
	}
	if (!session.user)
		return (
			<SignIn
				setup={session.setup}
				ownerKey={session.setup_owner_key}
				onLogin={enter}
			/>
		);
	return (
		<Dashboard
			key={`${session.user.id}-${session.currency}`}
			session={{ ...session, user: session.user }}
			onExit={set}
		/>
	);
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
