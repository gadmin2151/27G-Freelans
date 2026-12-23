import { ArrowRight, Coins, Info, Languages } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Loading, money, useMutation, useQuery } from "./core";
import {
	deviceLanguage,
	type LanguagePreference,
	languageNames,
	locale,
	translator,
} from "./i18n";
import "./settings.css";

const t = translator({
	"Язык интерфейса": ["Limba interfeței", "Interface language"],
	"Как в системе": ["Limba sistemului", "System language"],
	"CRM выбирает первый доступный язык из списка браузера. Если совпадений нет, используется английский.":
		[
			"CRM folosește prima limbă acceptată din lista browserului. Dacă nu există nicio potrivire, se folosește engleza.",
			"The first supported language in each browser’s list is used. If none match, the interface defaults to English.",
		],
	"Выбранный язык применяется ко всем пользователям, включая страницу входа.": [
		"Limba selectată se aplică tuturor utilizatorilor, inclusiv pe pagina de autentificare.",
		"The selected language applies to all users, including the sign-in page.",
	],
	"Валюта учёта": ["Moneda de evidență", "Accounting currency"],
	"Основная валюта": ["Moneda principală", "Base currency"],
	"Общая для всех пользователей 27G Freelance": [
		"Comună tuturor utilizatorilor 27G Freelance",
		"Shared by all 27G Freelance users",
	],
	"Выбор применяется к ставкам, чекам, оплатам, долгам и отчётам за все периоды. Сохранённые акты сверки останутся в исходной валюте.":
		[
			"Se aplică tarifelor, facturilor, plăților, datoriilor și rapoartelor din toate perioadele. Actele de verificare salvate păstrează moneda inițială.",
			"Applies to rates, invoices, payments, balances and reports for all periods. Saved statements keep their original currency.",
		],
	Пример: ["Exemplu", "Example"],
	"Подтверждаю смену валюты без конвертации. Все суммы будут указаны в {currency} без изменения чисел.":
		[
			"Confirm schimbarea monedei fără conversie. Toate sumele vor fi exprimate în {currency}, fără modificarea valorilor.",
			"I confirm the currency change without conversion. All amounts will be labelled in {currency} with the same numeric values.",
		],
	Отмена: ["Anulați", "Cancel"],
	"Сохранение…": ["Se salvează…", "Saving…"],
	"Сохранить настройки": ["Salvați setările", "Save settings"],
});

interface LedgerSettings {
	currency: string;
	currencies: string[];
	language: LanguagePreference;
	languages: LanguagePreference[];
	version: number;
}

function Preferences({ settings }: { settings: LedgerSettings }) {
	const names = new Intl.DisplayNames(locale, { type: "currency" });
	const [language, setLanguage] = useState(settings.language);
	const [currency, setCurrency] = useState(settings.currency);
	const [confirmed, setConfirmed] = useState(false);
	const { busy, error, run } = useMutation();
	const changeCurrency = currency !== settings.currency;
	const changeLanguage = language !== settings.language;
	const changed = changeLanguage || changeCurrency;
	const canSave = changed && (!changeCurrency || confirmed) && !busy;
	function choose(value: string) {
		setCurrency(value);
		setConfirmed(false);
	}
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!canSave) return;
		run(async (save) => {
			await save<LedgerSettings>("save_settings", {
				version: settings.version,
				...(changeLanguage && { language }),
				...(changeCurrency && { currency, confirm_relabel: true }),
			});
			window.dispatchEvent(new Event("session-expired"));
		});
	}
	return (
		<form className="panel preferences" onSubmit={submit}>
			<section>
				<div className="preference-title">
					<span className="tint plum">
						<Languages size={20} />
					</span>
					<h2>
						<label htmlFor="language">{t("Язык интерфейса")}</label>
					</h2>
				</div>
				<div className="preference-fields">
					<select
						id="language"
						name="language"
						value={language}
						disabled={busy}
						aria-describedby="language-hint"
						onChange={(e) => setLanguage(e.target.value as LanguagePreference)}
					>
						{settings.languages.map((code) =>
							code === "auto" ? (
								<option key={code} value={code}>
									{t("Как в системе")} · {languageNames[deviceLanguage()]}
								</option>
							) : (
								<option key={code} value={code} lang={code}>
									{languageNames[code]}
								</option>
							),
						)}
					</select>
					<p className="hint" id="language-hint">
						{language === "auto"
							? t(
									"CRM выбирает первый доступный язык из списка браузера. Если совпадений нет, используется английский.",
								)
							: t(
									"Выбранный язык применяется ко всем пользователям, включая страницу входа.",
								)}
					</p>
				</div>
			</section>
			<section>
				<div className="preference-title">
					<span className="tint gold">
						<Coins size={20} />
					</span>
					<div>
						<h2>{t("Валюта учёта")}</h2>
						<p className="hint">
							{t("Общая для всех пользователей 27G Freelance")}
						</p>
					</div>
				</div>
				<div className="preference-fields">
					<select
						aria-label={t("Основная валюта")}
						aria-describedby="currency-hint"
						name="currency"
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
					<p className="hint" id="currency-hint">
						{t(
							"Выбор применяется к ставкам, чекам, оплатам, долгам и отчётам за все периоды. Сохранённые акты сверки останутся в исходной валюте.",
						)}
					</p>
					{changeCurrency && (
						<div className="currency-warning">
							<div className="currency-preview" aria-live="polite">
								<Info size={17} />
								<span>{t("Пример")}</span>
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
								{t(
									"Подтверждаю смену валюты без конвертации. Все суммы будут указаны в {currency} без изменения чисел.",
									{ currency },
								)}
							</label>
						</div>
					)}
				</div>
			</section>
			<div className="preference-actions">
				{error && (
					<p className="error" role="alert">
						{error}
					</p>
				)}
				{changed && (
					<button
						className="secondary"
						type="button"
						disabled={busy}
						onClick={() => {
							choose(settings.currency);
							setLanguage(settings.language);
						}}
					>
						{t("Отмена")}
					</button>
				)}
				<button type="submit" className="primary" disabled={!canSave}>
					{busy ? t("Сохранение…") : t("Сохранить настройки")}
				</button>
			</div>
		</form>
	);
}

export function Settings() {
	const { result, error } = useQuery<LedgerSettings>("get_settings");
	if (!result) return <Loading error={error} />;
	return <Preferences key={result.version} settings={result} />;
}
