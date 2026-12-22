import { ArrowRight, Coins, Info } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Loading, money, useMutation, useQuery } from "./core";
import "./settings.css";

interface LedgerSettings {
	currency: string;
	currencies: string[];
	version: number;
}

const names = new Intl.DisplayNames("ru", { type: "currency" });

function CurrencyForm({ settings }: { settings: LedgerSettings }) {
	const [currency, setCurrency] = useState(settings.currency);
	const [confirmed, setConfirmed] = useState(false);
	const { busy, error, run } = useMutation();
	const changed = currency !== settings.currency;
	function choose(value: string) {
		setCurrency(value);
		setConfirmed(false);
	}
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!changed || !confirmed) return;
		run(async (save) => {
			await save<LedgerSettings>("save_settings", {
				currency,
				version: settings.version,
				confirm_relabel: true,
			});
			window.dispatchEvent(new Event("session-expired"));
		});
	}
	return (
		<form className="panel currency-form" onSubmit={submit}>
			<div className="currency-intro">
				<span className="tint cobalt">
					<Coins size={20} />
				</span>
				<div>
					<h2>Валюта учёта</h2>
					<p className="hint">Общая для всех пользователей 27G Freelance</p>
				</div>
			</div>
			<div className="currency-fields">
				<label className="field">
					Основная валюта
					<select
						value={currency}
						disabled={busy}
						onChange={(e) => choose(e.target.value)}
					>
						{settings.currencies.map((code) => (
							<option key={code} value={code}>
								{code} · {names.of(code)}
							</option>
						))}
					</select>
				</label>
				<p className="hint">
					Выбор применяется к ставкам, чекам, оплатам, долгам и отчётам за все
					периоды. Сохранённые акты сверки останутся в исходной валюте.
				</p>
				{changed && (
					<div className="currency-warning">
						<div className="currency-preview" aria-live="polite">
							<Info size={17} />
							<span>Пример</span>
							<strong>
								{money(125000)} {settings.currency}
							</strong>
							<ArrowRight size={15} />
							<strong>
								{money(125000)} {currency}
							</strong>
						</div>
						<label className="check">
							<input
								required
								type="checkbox"
								checked={confirmed}
								disabled={busy}
								onChange={(e) => setConfirmed(e.target.checked)}
							/>
							Подтверждаю смену валюты без конвертации. Все суммы будут указаны
							в {currency} без изменения чисел.
						</label>
					</div>
				)}
				{error && (
					<p className="error" role="alert">
						{error}
					</p>
				)}
			</div>
			<div className="currency-actions">
				<span>Сейчас · {settings.currency}</span>
				{changed && (
					<button
						className="secondary"
						type="button"
						disabled={busy}
						onClick={() => choose(settings.currency)}
					>
						Отмена
					</button>
				)}
				<button
					type="submit"
					className="primary"
					disabled={busy || !changed || !confirmed}
				>
					{busy ? "Сохранение…" : "Сохранить валюту"}
				</button>
			</div>
		</form>
	);
}

export function Settings() {
	const { result, error } = useQuery<LedgerSettings>("get_settings");
	if (!result) return <Loading error={error} />;
	return <CurrencyForm key={result.version} settings={result} />;
}
