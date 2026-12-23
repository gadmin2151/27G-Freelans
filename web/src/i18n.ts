export const languageNames = {
	ru: "Русский",
	ro: "Română",
	en: "English",
} as const;

export type Language = keyof typeof languageNames;
export type LanguagePreference = Language | "auto";

export function deviceLanguage(preferred = navigator.languages): Language {
	for (const tag of preferred.length ? preferred : [navigator.language]) {
		const code = tag.toLowerCase().split("-")[0];
		if (Object.hasOwn(languageNames, code)) return code as Language;
	}
	return "en";
}

const locales = { ru: "ru-RU", ro: "ro-MD", en: "en-GB" };
export let language = deviceLanguage();
export let locale = locales[language];

// The same language is used by all routes and by formatters outside React.
export function applyLanguage(preference: LanguagePreference) {
	language = preference === "auto" ? deviceLanguage() : preference;
	locale = locales[language];
	document.documentElement.lang = language;
	document.title = `27G Freelance — ${
		{
			ru: "учёт работ",
			ro: "evidența lucrărilor",
			en: "work tracking",
		}[language]
	}`;
}

type Dictionary = Record<string, readonly [ro: string, en: string]>;
type Values = Record<string, string | number>;

export function translator<const Messages extends Dictionary>(
	messages: Messages,
) {
	return (key: keyof Messages & string, values?: Values): string => {
		const text =
			language === "ru" ? key : messages[key][language === "ro" ? 0 : 1];
		return values
			? text.replace(/\{(\w+)\}/g, (token, name: string) =>
					Object.hasOwn(values, name) ? String(values[name]) : token,
				)
			: text;
	};
}
