import { translator } from "./i18n";

export const deviceErrors = {
	"Перед уменьшением количества лицензий освободите занятые места": [
		"Eliberați locurile ocupate înainte de a reduce numărul de licențe",
		"Release assigned seats before reducing the license count",
	],
	"ID устройства уже зарегистрирован": [
		"Identificatorul dispozitivului este deja înregistrat",
		"Device ID is already registered",
	],
	"Все лицензии подписки уже заняты": [
		"Toate licențele abonamentului sunt ocupate",
		"All licenses on this subscription are assigned",
	],
	"Устройство не найдено": ["Dispozitivul nu a fost găsit", "Device not found"],
	"Устройство отключено": [
		"Dispozitivul este dezactivat",
		"Device is disabled",
	],
} as const;

export const t = translator({
	Устройства: ["Dispozitive", "Devices"],
	Продукт: ["Produs", "Product"],
	"Добавить устройство": ["Adăugați dispozitiv", "Add device"],
	"Изменить привязку": ["Modificați asocierea", "Edit assignment"],
	"ID устройства": ["ID dispozitiv", "Device ID"],
	"Версия ПО": ["Versiune software", "Software version"],
	"Последняя связь": ["Ultima conexiune", "Last check-in"],
	"В сети": ["Conectat", "Online"],
	"Нет связи": ["Deconectat", "Offline"],
	"Не подключалось": ["Nicio conexiune", "Never connected"],
	Отключено: ["Dezactivat", "Disabled"],
	"Устройство активно": ["Dispozitiv activ", "Device enabled"],
	"ID, продукт, точка…": ["ID, produs, locație…", "ID, product, site…"],
	"Нет устройств": ["Nu există dispozitive", "No devices"],
	"Устройства не найдены": ["Nu s-au găsit dispozitive", "No matching devices"],
	Подписки: ["Abonamente", "Subscriptions"],
	"Устройство сохранено": ["Dispozitivul a fost salvat", "Device saved"],
	"Выберите подписку": ["Selectați abonamentul", "Select a subscription"],
	"Поиск подписки": ["Căutați un abonament", "Find a subscription"],
	"Перенести лицензию": ["Transferați licența", "Transfer license"],
	"Для переноса измените ID устройства или подписку. Начисления останутся прежними.":
		[
			"Pentru transfer modificați ID-ul dispozitivului sau abonamentul. Sumele facturate rămân neschimbate.",
			"To transfer the assignment, change the device ID or subscription. Existing charges stay unchanged.",
		],
	"Регистрация занимает одно место в подписке. Отключение освобождает место и сохраняет начисления.":
		[
			"Înregistrarea ocupă un loc în abonament. Dezactivarea eliberează locul și păstrează facturarea.",
			"Registration uses one subscription seat. Disabling releases the seat and leaves billing unchanged.",
		],
	"Проверьте новый ID и версию ПО. После переноса ожидается новое подключение.":
		[
			"Verificați ID-ul nou și versiunea software. După transfer este necesară o nouă conexiune.",
			"Verify the new ID and software version. The new device must check in after transfer.",
		],
	"Первая буква или цифра. Допустимы A–Z, a–z, 0–9, точка, дефис, двоеточие и подчёркивание.":
		[
			"Începeți cu o literă sau cifră. Se admit A–Z, a–z, 0–9, punct, cratimă, două puncte și subliniere.",
			"Start with a letter or digit. Use A–Z, a–z, 0–9, dots, hyphens, colons and underscores.",
		],
	"Устройство № {id}": ["Dispozitivul nr. {id}", "Device #{id}"],
	"Занято {used} из {total}": [
		"Ocupate {used} din {total}",
		"{used} of {total} assigned",
	],
	"Долг по подпискам": ["Sold abonamente", "Subscription balance"],
	"Долг по договору": ["Sold contract", "Contract balance"],
	"За лицензию": ["Per licență", "Per license"],
	"Каждый договор учтён один раз.": [
		"Fiecare contract este inclus o singură dată.",
		"Each contract is counted once.",
	],
	"В сети при подключении за последние 15 минут. Данные передаёт интеграция через API.":
		[
			"Conectat în ultimele 15 minute. Datele sunt transmise de integrarea prin API.",
			"Online if the device checked in within the last 15 minutes. Check-ins come from the API integration.",
		],
	"История устройства": ["Istoricul dispozitivului", "Device history"],
	Регистрация: ["Înregistrare", "Registered"],
	Активация: ["Activare", "Activated"],
	Отключение: ["Dezactivare", "Disabled"],
	Изменение: ["Modificare", "Updated"],
	"Обновление ПО": ["Actualizare software", "Software updated"],
	Перенос: ["Transfer", "Transferred"],
	"QR-код карточки": ["Cod QR pentru fișă", "Device QR code"],
	"Для просмотра нужно войти в CRM.": [
		"Autentificați-vă în CRM pentru a vedea fișa.",
		"Sign in to the CRM to open this card.",
	],
	"Локальная ссылка работает только на этом компьютере. Для телефона настройте HTTPS-домен.":
		[
			"Linkul local funcționează doar pe acest computer. Configurați un domeniu HTTPS pentru telefon.",
			"The local link works on this computer only. Configure an HTTPS domain for mobile access.",
		],
	Обновить: ["Actualizați", "Refresh"],
	"Открыть подписки": ["Deschideți abonamentele", "Open subscriptions"],
	"Нет подходящих подписок": [
		"Nu s-au găsit abonamente compatibile",
		"No matching subscriptions",
	],
	"Пользователь № {id}": ["Utilizator nr. {id}", "User #{id}"],
});
