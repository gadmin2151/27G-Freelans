import { Building2, Layers, Search, UsersRound } from "lucide-react";
import { money } from "./core";
import { p } from "./portalMessages";
import { t } from "./workMessages";

export interface Balance {
	count: number;
	billed_minor: number;
	paid_minor: number;
	outstanding_minor: number;
	direct_minor: number;
	partner_minor: number;
	overdue_minor: number;
}

const scopes = [
	["all", "Все работы", Layers],
	["direct", "Для нас", Building2],
	["partner", "Для других компаний", UsersRound],
] as const;

interface Filters {
	scope: (typeof scopes)[number][0];
	status: "outstanding" | "partial" | "overdue" | "paid" | "all";
	month: string;
	search: string;
}

export const initialFilters: Filters = {
	scope: "all",
	status: "outstanding",
	month: "",
	search: "",
};

export function PayerHeader({
	byClient,
	balance,
	currency,
}: {
	byClient: boolean;
	balance: Balance;
	currency: string;
}) {
	return (
		<dl className="payer-balance" aria-label={p("Суммы за всё время")}>
			<div>
				<dt>{p("Долг за всё время")}</dt>
				<dd className="payer-grand">
					{money(balance.outstanding_minor)} {currency}
				</dd>
			</div>
			<div>
				<dt>{byClient ? p("Для нас") : p("Начислено")}</dt>
				<dd>
					{money(byClient ? balance.direct_minor : balance.billed_minor)}{" "}
					{currency}
				</dd>
			</div>
			<div>
				<dt>{byClient ? p("Для других компаний") : p("Оплачено")}</dt>
				<dd>
					{money(byClient ? balance.partner_minor : balance.paid_minor)}{" "}
					{currency}
				</dd>
			</div>
			<div>
				<dt>{p("Из них просрочено")}</dt>
				<dd>
					{money(balance.overdue_minor)} {currency}
				</dd>
			</div>
		</dl>
	);
}

export function PayerFilters({
	value,
	set,
	disabled,
}: {
	value: Filters;
	set: (next: Filters) => void;
	disabled: boolean;
}) {
	return (
		<div className="payer-filters">
			<fieldset
				className="payer-scope"
				aria-label={p("Для себя и других компаний")}
			>
				{scopes.map(([scope, label, Icon]) => (
					<button
						type="button"
						key={scope}
						aria-pressed={scope === value.scope}
						disabled={disabled}
						onClick={() => set({ ...value, scope })}
					>
						<Icon size={16} aria-hidden="true" />
						{p(label)}
					</button>
				))}
			</fieldset>
			<div className="payer-fields">
				<label className="search">
					<Search size={16} aria-hidden="true" />
					<input
						type="search"
						maxLength={120}
						value={value.search}
						disabled={disabled}
						aria-label={p("Поиск работ")}
						placeholder={p("Работа, компания, №")}
						onChange={(e) => set({ ...value, search: e.target.value })}
					/>
				</label>
				<label className="payer-month">
					<input
						type="month"
						placeholder="YYYY-MM"
						pattern="20[0-9]{2}-(0[1-9]|1[0-2])"
						min="2000-01"
						max="2099-12"
						aria-label={p("Месяц работы")}
						disabled={disabled}
						value={value.month}
						onChange={(e) => {
							if (e.currentTarget.validity.valid)
								set({ ...value, month: e.target.value });
						}}
					/>
					{!value.month && <span aria-hidden="true">{p("Все месяцы")}</span>}
				</label>
				<select
					value={value.status}
					aria-label={p("Статус оплаты")}
					disabled={disabled}
					onChange={(e) =>
						set({ ...value, status: e.target.value as Filters["status"] })
					}
				>
					<option value="outstanding">{p("К оплате")}</option>
					<option value="partial">{t("Частично")}</option>
					<option value="overdue">{t("Просрочено")}</option>
					<option value="paid">{p("Оплачено")}</option>
					<option value="all">{t("Все статусы")}</option>
				</select>
				<button
					type="button"
					className="link"
					disabled={disabled}
					onClick={() => set(initialFilters)}
				>
					{t("Сбросить")}
				</button>
			</div>
		</div>
	);
}

export function SelectionTotals({
	summary,
	currency,
}: {
	summary: Balance;
	currency: string;
}) {
	return (
		<dl
			className="payer-totals"
			aria-label={p("По фильтру")}
			aria-live="polite"
		>
			<div>
				<dt>{p("Работ по фильтру")}</dt>
				<dd>{summary.count}</dd>
			</div>
			<div>
				<dt>{p("Начислено")}</dt>
				<dd>
					{money(summary.billed_minor)} {currency}
				</dd>
			</div>
			<div>
				<dt>{p("Оплачено")}</dt>
				<dd>
					{money(summary.paid_minor)} {currency}
				</dd>
			</div>
			<div>
				<dt>{p("К оплате")}</dt>
				<dd>
					{money(summary.outstanding_minor)} {currency}
				</dd>
			</div>
		</dl>
	);
}
