import { CircleDollarSign } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
	Dialog,
	fullDate,
	money,
	useMutation,
	useStore,
	type Work,
} from "./core";
import { t } from "./workMessages";

export function PaymentDate({ min }: { min: string }) {
	const { session } = useStore();
	return (
		<label>
			{t("Дата оплаты")}
			<input type="date" name="date" min={min} max={session.today} />
			<span className="hint">
				{t(
					"Если оставить пустой, при подтверждении запишется сегодняшняя дата.",
				)}
			</span>
		</label>
	);
}

export const selectionLimit = 200;
export function payable(w: Work) {
	return !w.disputed && w.state === "done" && w.total_minor > w.paid_minor;
}

export interface Selection {
	items: ReadonlyMap<number, Work>;
	toggle: (works: Work[], checked: boolean) => void;
}

export function SelectionBar({
	rows,
	selection,
}: {
	rows: Work[];
	selection: Selection;
}) {
	const { currency } = useStore().session;
	const { items, toggle } = selection;
	const [confirming, confirm] = useState(false);
	const eligible = rows.filter(payable);
	const checked = eligible.filter((w) => items.has(w.id)).length;
	const selected = Array.from(items.values());
	const total = selected.reduce(
		(sum, w) => sum + w.total_minor - w.paid_minor,
		0,
	);
	const tooMany = items.size + eligible.length - checked > selectionLimit;
	if (!eligible.length && !items.size) return null;
	return (
		<>
			<div className={items.size ? "selection-bar selecting" : "selection-bar"}>
				<label className="check">
					<input
						type="checkbox"
						ref={(node) => {
							if (node)
								node.indeterminate = checked > 0 && checked < eligible.length;
						}}
						checked={checked > 0 && checked === eligible.length}
						disabled={!eligible.length || tooMany}
						onChange={(e) => toggle(eligible, e.target.checked)}
					/>
					{t("Выбрать все на странице")}
				</label>
				{tooMany && (
					<span>{t("До {limit} чеков за раз", { limit: selectionLimit })}</span>
				)}
				{items.size > 0 && (
					<>
						<strong aria-live="polite">
							{t("Выбрано {count}", { count: items.size })} · {money(total)}{" "}
							{currency}
						</strong>
						<button
							type="button"
							className="link"
							onClick={() => toggle(selected, false)}
						>
							{t("Снять выбор")}
						</button>
						<button
							type="button"
							className="primary"
							onClick={() => confirm(true)}
						>
							<CircleDollarSign size={17} /> {t("Отметить оплаченными")}
						</button>
					</>
				)}
			</div>
			{confirming && (
				<SettleDialog
					works={selected}
					total={total}
					close={() => confirm(false)}
				/>
			)}
		</>
	);
}

function SettleDialog({
	works,
	total,
	close,
}: {
	works: Work[];
	total: number;
	close: () => void;
}) {
	const {
		refresh,
		session: { currency },
	} = useStore();
	const { busy, error, run } = useMutation();
	const minDate =
		works
			.map((w) => w.work_date)
			.sort()
			.at(-1) ?? "";
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const date = new FormData(event.currentTarget).get("date");
		run(async (save) => {
			const result = await save<{ amount_minor: number; count: number }>(
				"settle_works",
				{
					items: works.map(({ id, version }) => ({ id, version })),
					paid_date: date || null,
				},
			);
			close();
			refresh(
				`${t("Оплачено {count}", { count: result.count })} · ${money(result.amount_minor)} ${currency}`,
			);
		});
	}
	return (
		<Dialog
			title={t("Подтверждение оплаты")}
			close={() => {
				if (!busy) close();
			}}
		>
			<form className="form" onSubmit={submit}>
				<div className="total wide">
					<span>{t("Выбрано чеков · {count}", { count: works.length })}</span>
					<strong>
						{money(total)} {currency}
					</strong>
				</div>
				<div className="settlement-list wide">
					{works.map((w) => (
						<div key={w.id}>
							<div>
								<strong>{w.payer}</strong>
								<div className="hint">
									{t("№ {id}", { id: w.id })} · {fullDate(w.work_date)} ·{" "}
									{w.title}
								</div>
							</div>
							<strong>
								{money(w.total_minor - w.paid_minor)} {currency}
							</strong>
						</div>
					))}
				</div>
				<div className="wide">
					<PaymentDate min={minDate} />
				</div>
				<p className="hint wide">
					{t(
						"Подтвердите получение денег. По каждому чеку будет внесён только неоплаченный остаток.",
					)}
				</p>
				{error && (
					<div className="error wide" role="alert">
						{error}{" "}
						<button className="link" type="button" onClick={() => refresh()}>
							{t("Обновить список")}
						</button>
					</div>
				)}
				<div className="footer wide">
					<button
						className="secondary"
						type="button"
						disabled={busy}
						onClick={close}
					>
						{t("Отмена")}
					</button>
					<button className="primary" type="submit" disabled={busy}>
						{busy ? t("Сохранение…") : t("Подтвердить оплату")}
					</button>
				</div>
			</form>
		</Dialog>
	);
}
