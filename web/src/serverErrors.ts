import { deviceErrors } from "./devicesMessages";
import { locale, translator } from "./i18n";
import { timeErrors } from "./timeMessages";

const messages = {
	"Сначала решите спор по задаче": [
		"Mai întâi soluționați contestația",
		"Resolve this dispute first",
	],
	"Открытый спор не найден": [
		"Contestația deschisă nu a fost găsită",
		"Open dispute not found",
	],
	"Укажите стоимость работы": [
		"Indicați prețul lucrării",
		"Enter the price of the work",
	],
	"Укажите пароль для новой учётной записи": [
		"Introduceți parola contului nou",
		"Enter a password for the new account",
	],
	"Нельзя изменить компанию учётной записи": [
		"Nu puteți schimba compania contului",
		"You cannot change the company of this account",
	],
	...deviceErrors,
	...timeErrors,
	"Задача из пакета доступна только для просмотра": [
		"Activitatea din pachet poate fi doar vizualizată.",
		"Package tasks are read-only.",
	],
	"Проверьте имя и формат вложения": [
		"Verificați numele și formatul fișierului",
		"Check file name and format",
	],
	"Не удалось прочитать вложение": [
		"Fișierul nu poate fi citit",
		"Unable to read attachment",
	],
	"Размер файла до 5 МБ": [
		"Dimensiunea maximă este de 5 MB",
		"The maximum file size is 5 MB",
	],
	"К чеку можно прикрепить до 12 файлов": [
		"Până la 12 fișiere per factură",
		"Up to 12 files per invoice",
	],
	"Этот файл уже прикреплён": [
		"Fișierul este deja atașat",
		"This file is already attached",
	],
	"Введите минимум 12 символов без крайних пробелов": [
		"Introduceți cel puțin 12 caractere, fără spații la început sau la sfârșit",
		"Enter at least 12 characters without leading or trailing spaces",
	],
	"Пользователь не найден": ["Utilizatorul nu a fost găsit", "User not found"],
	"Недостаточно прав": [
		"Nu aveți permisiunile necesare",
		"Insufficient permissions",
	],
	"Доступ изменён. Войдите снова": [
		"Drepturile de acces s-au schimbat. Autentificați-vă din nou",
		"Your access has changed. Sign in again",
	],
	"Войдите снова": ["Autentificați-vă din nou", "Sign in again"],
	"Неверный логин или пароль": [
		"Nume de utilizator sau parolă incorectă",
		"Incorrect username or password",
	],
	"Данные изменились. Попробуйте снова": [
		"Datele s-au schimbat. Încercați din nou",
		"The data has changed. Try again",
	],
	"Сессия завершена": ["Sesiunea s-a încheiat", "Session ended"],
	"Код неверен или истёк": [
		"Codul este incorect sau a expirat",
		"The code is incorrect or has expired",
	],
	"Для настройки нужен ключ владельца": [
		"Pentru configurare este necesară cheia proprietarului",
		"The owner key is required for setup",
	],
	"Пароль администратора уже установлен": [
		"Parola administratorului a fost deja setată",
		"The administrator password has already been set",
	],
	"Нельзя изменить права владельца или собственную учётную запись": [
		"Nu puteți modifica permisiunile proprietarului sau propriul cont",
		"You cannot change the owner’s permissions or edit your own account",
	],
	"Пользователь изменён. Обновите список": [
		"Datele utilizatorului s-au schimbat. Actualizați lista",
		"The user’s details have changed. Refresh the list",
	],
	"Логин уже занят": [
		"Numele de utilizator este deja folosit",
		"This username is already taken",
	],
	"Создайте именованный токен в разделе API и MCP": [
		"Creați un token cu nume în secțiunea „API și MCP”",
		"Create a named token in “API and MCP”",
	],
	"Пользователь отключён": [
		"Contul de utilizator este dezactivat",
		"This user account is disabled",
	],
	"Плательщик не найден": ["Plătitorul nu a fost găsit", "Payer not found"],
	"Для одного расчёта выберите сумму не более чем на 200 чеков": [
		"Alegeți o sumă care acoperă cel mult 200 de facturi într-un singur calcul",
		"Choose an amount that covers at most 200 invoices in a single calculation",
	],
	"Подписка не найдена": [
		"Abonamentul nu a fost găsit",
		"Subscription not found",
	],
	"Требуется HTTPS": ["Este necesară o conexiune HTTPS", "HTTPS is required"],
	"Недопустимый источник": [
		"Originea cererii nu este permisă",
		"This request origin is not allowed",
	],
	"Превышен размер запроса": [
		"Cererea depășește dimensiunea maximă permisă",
		"The request exceeds the size limit",
	],
	"Слишком много попыток. Повторите через минуту": [
		"Prea multe încercări. Încercați din nou peste un minut",
		"Too many attempts. Try again in a minute",
	],
	"Войдите в систему или проверьте токен": [
		"Autentificați-vă sau verificați tokenul",
		"Sign in or check your token",
	],
	"Требуется вход через браузер": [
		"Autentificați-vă în browser",
		"Sign in through a browser",
	],
	"Сменился пользователь. Обновите страницу": [
		"Utilizatorul s-a schimbat. Reîncărcați pagina",
		"The signed-in user has changed. Reload the page",
	],
	"Проверьте поля формы, пароль и одноразовый код": [
		"Verificați câmpurile formularului, parola și codul de unică folosință",
		"Check the form fields, password and one-time code",
	],
	"Проверьте данные. Новый пароль должен содержать от 12 до 256 символов.": [
		"Verificați datele. Parola nouă trebuie să conțină între 12 și 256 de caractere.",
		"Check your details. The new password must contain 12 to 256 characters.",
	],
	"Недопустимый символ в строке": [
		"Textul conține un caracter nepermis",
		"The text contains an invalid character",
	],
	"Ожидается дата YYYY-MM-DD": [
		"Introduceți data în formatul AAAA-LL-ZZ",
		"Enter a date in YYYY-MM-DD format",
	],
	"Для изменения нужны id и version": [
		"Pentru modificări sunt necesare câmpurile id și version",
		"Both id and version are required for edits",
	],
	"Окончание раньше начала": [
		"Data de sfârșit este anterioară datei de început",
		"The end date is before the start date",
	],
	"Срок оплаты раньше даты работы": [
		"Scadența este anterioară datei lucrării",
		"The due date is before the work date",
	],
	"Для почасовой работы нужно указать время": [
		"Pentru lucrările plătite la oră, indicați timpul lucrat",
		"Enter the time worked for hourly work",
	],
	"Используйте save_subscription для ежемесячного чека": [
		"Utilizați save_subscription pentru o factură lunară",
		"Use save_subscription for a monthly invoice",
	],
	"Нельзя оплатить один чек дважды": [
		"Nu puteți plăti aceeași factură de două ori",
		"You cannot pay the same invoice twice",
	],
	"Период задан неверно": ["Perioada nu este validă", "Invalid period"],
	"Укажите язык или валюту": [
		"Selectați limba sau moneda",
		"Select a language or currency",
	],
	"Шаблон недоступен": ["Șablonul nu este disponibil", "Template unavailable"],
	"Сменилась валюта. Обновите страницу": [
		"Moneda s-a schimbat. Reîncărcați pagina",
		"The currency has changed. Reload the page",
	],
	"Ключ повтора уже использован для другой операции": [
		"Cheia de reîncercare a fost deja folosită pentru o altă operațiune",
		"The retry key has already been used for another operation",
	],
	"База занята. Повторите запрос": [
		"Baza de date este ocupată. Încercați din nou",
		"The database is busy. Try again",
	],
	"Запись не найдена": ["Înregistrarea nu a fost găsită", "Record not found"],
	"Данные изменились. Обновите страницу и повторите действие": [
		"Datele s-au schimbat. Reîncărcați pagina și repetați acțiunea",
		"The data has changed. Reload the page and try again",
	],
	"Запись изменена или отсутствует. Обновите данные": [
		"Înregistrarea a fost modificată sau nu mai există. Actualizați datele",
		"The record has changed or no longer exists. Refresh the data",
	],
	"Сначала приостановите подписки компании": [
		"Suspendați mai întâi abonamentele companiei",
		"Pause the company’s subscriptions first",
	],
	"Компания с таким именем уже есть": [
		"Există deja o companie cu această denumire",
		"A company with this name already exists",
	],
	"Компания в архиве. Сначала восстановите её": [
		"Compania este arhivată. Mai întâi, restaurați-o",
		"This company is archived. Restore it first",
	],
	"Сумма за месяц превышает допустимый предел": [
		"Suma lunară depășește limita permisă",
		"The monthly amount exceeds the limit",
	],
	"Сократите название или точку. Заголовок чека длиннее 160 символов": [
		"Scurtați denumirea sau numele punctului de lucru. Titlul facturii depășește 160 de caractere",
		"Shorten the name or site. The invoice title exceeds 160 characters",
	],
	"Начало подписки неизменно. Для другой даты создайте новую": [
		"Data de început a abonamentului nu poate fi modificată. Pentru o altă dată, creați un abonament nou",
		"The subscription start date cannot be changed. Create a new subscription for a different date",
	],
	"Можно отменить только выполненный чек": [
		"Puteți anula doar o factură finalizată",
		"Only a completed invoice can be voided",
	],
	"Сначала отмените оплаты по этому чеку": [
		"Anulați mai întâi plățile pentru această factură",
		"Reverse the payments for this invoice first",
	],
	"Для снятия начисления отмените чек": [
		"Pentru a anula suma facturată, anulați factura",
		"Void the invoice to remove the charge",
	],
	"Отменённый чек доступен только для просмотра": [
		"Factura anulată poate fi doar vizualizată",
		"Voided invoices are read-only",
	],
	"Сумма вне допустимого диапазона": [
		"Suma depășește intervalul permis",
		"The amount is outside the allowed range",
	],
	"Для будущей даты выберите запланированную задачу": [
		"Pentru o dată viitoare, selectați o sarcină planificată",
		"For a future date, select a planned task",
	],
	"Нельзя изменить связь чека с подпиской": [
		"Nu puteți modifica legătura dintre factură și abonament",
		"You cannot change the link between an invoice and a subscription",
	],
	"Дата подписки фиксирована. Чек можно отменить": [
		"Data abonamentului este fixă. Puteți anula factura",
		"The subscription date is fixed. You can void the invoice",
	],
	"Срок оплаты чека по подписке фиксирован": [
		"Scadența facturii de abonament este fixă",
		"The subscription invoice due date is fixed",
	],
	"Оплата уже отменена": [
		"Plata a fost deja anulată",
		"This payment has already been reversed",
	],
	"Подтвердите смену валюты без пересчёта сумм": [
		"Confirmați schimbarea monedei fără recalcularea sumelor",
		"Confirm the currency change without converting amounts",
	],
	"Настройки изменены. Обновите страницу": [
		"Setările s-au modificat. Reîncărcați pagina",
		"Settings have changed. Reload the page",
	],
	"Не найдены шрифты или логотип для формирования PDF": [
		"Fonturile sau sigla necesare pentru a genera PDF-ul nu au fost găsite",
		"The fonts or logo needed to generate the PDF could not be found",
	],
	"Дата окончания раньше начала периода": [
		"Data de sfârșit este anterioară începutului perioadei",
		"The end date is before the start of the period",
	],
	"Выберите дату окончания не позднее сегодняшнего дня": [
		"Alegeți o dată de sfârșit care să nu fie ulterioară zilei de azi",
		"Choose an end date no later than today",
	],
	"Акт сверки не найден": [
		"Actul de verificare nu a fost găsit",
		"Reconciliation statement not found",
	],
	"Расчёты изменились. Обновите акт и проверьте суммы": [
		"Calculele s-au schimbat. Actualizați actul de verificare și verificați sumele",
		"The calculations have changed. Refresh the reconciliation statement and check the amounts",
	],
	"Статус акта изменился. Обновите список": [
		"Starea actului de verificare s-a schimbat. Actualizați lista",
		"The statement status has changed. Refresh the list",
	],
	"Сначала отметьте отправку акта": [
		"Marcați mai întâi actul de verificare ca expediat",
		"Mark the statement as sent first",
	],
	"Выпуск доступен администратору для себя или сотрудников": [
		"Numai administratorii pot emite tokenuri pentru ei sau pentru angajați",
		"Only administrators can issue tokens for themselves or employees",
	],
	"Укажите название подключения": [
		"Introduceți denumirea conexiunii",
		"Enter the connection name",
	],
	"Добавьте зависимые права доступа": [
		"Adăugați permisiunile necesare celor selectate",
		"Add the permissions required by your selection",
	],
	"Проверьте пользователя и его права": [
		"Verificați utilizatorul și permisiunile acestuia",
		"Check the user and their permissions",
	],
	"Токен недоступен или уже отозван": [
		"Tokenul nu este disponibil sau a fost deja revocat",
		"The token is unavailable or has already been revoked",
	],
	"Код неверен или уже использован. Введите новый код.": [
		"Codul este incorect sau a fost deja folosit. Introduceți un cod nou.",
		"The code is incorrect or has already been used. Enter a new code.",
	],
	"Ключ 2FA недоступен. Восстановите ключ или используйте резервный код.": [
		"Cheia 2FA nu este disponibilă. Restaurați cheia sau folosiți un cod de rezervă.",
		"The 2FA key is unavailable. Restore it or use a backup code.",
	],
	"Введите код из приложения или резервный код": [
		"Introduceți codul din aplicație sau un cod de rezervă",
		"Enter an authenticator app code or a backup code",
	],
	"Проверьте ключ 2FA или используйте резервный код.": [
		"Verificați cheia 2FA sau folosiți un cod de rezervă.",
		"Check the 2FA key or use a backup code.",
	],
	"Ошибка данных 2FA. Используйте резервный код.": [
		"Eroare de date 2FA. Folosiți un cod de rezervă.",
		"There is a problem with the 2FA data. Use a backup code.",
	],
	"Проверьте текущий пароль": [
		"Verificați parola actuală",
		"Check your current password",
	],
	"Сеанс завершён. Войдите снова": [
		"Sesiunea s-a încheiat. Autentificați-vă din nou",
		"Your session has ended. Sign in again",
	],
	"Состояние 2FA изменилось. Обновите страницу": [
		"Setările 2FA s-au schimbat. Reîncărcați pagina",
		"The 2FA settings have changed. Reload the page",
	],
	"Срок настройки истёк. Начните заново": [
		"Timpul pentru configurare a expirat. Începeți din nou",
		"Setup has expired. Start again",
	],
	"Настройка начата в другом сеансе. Начните заново": [
		"Configurarea a început într-o altă sesiune. Începeți din nou",
		"Setup began in another session. Start again",
	],
} as const;

const invoices = {
	"Чек №{ident} не найден": [
		"Factura nr. {ident} nu a fost găsită",
		"Invoice #{ident} not found",
	],
	"Чек №{ident} изменился. Обновите список чеков": [
		"Factura nr. {ident} s-a modificat. Actualizați lista facturilor",
		"Invoice #{ident} has changed. Refresh the invoice list",
	],
	"Чек №{ident} не завершён": [
		"Factura nr. {ident} nu este finalizată",
		"Invoice #{ident} is incomplete",
	],
	"Чек №{ident} уже оплачен": [
		"Factura nr. {ident} a fost deja achitată",
		"Invoice #{ident} is already paid",
	],
	"Сумма оплаты больше остатка по чеку №{ident}": [
		"Plata depășește soldul restant al facturii nr. {ident}",
		"The payment exceeds the outstanding balance on invoice #{ident}",
	],
	"Дата оплаты чека №{ident} должна быть между датой работы и сегодняшним днём":
		[
			"Data plății facturii nr. {ident} trebuie să fie între data lucrării și ziua de azi",
			"The payment date for invoice #{ident} must be between the work date and today",
		],
} as const;

const t = translator({
	...messages,
	...invoices,
	"Для {right} нужно право {required}": [
		"Permisiunea {right} necesită permisiunea {required}",
		"The {right} permission requires {required}",
	],
	"В акте больше {MAX_ENTRIES} операций. Выберите меньший период": [
		"Actul de verificare conține peste {MAX_ENTRIES} de operațiuni. Alegeți o perioadă mai scurtă",
		"The reconciliation statement has more than {MAX_ENTRIES} transactions. Choose a shorter period",
	],

	"Ошибка сервера ({status})": [
		"Eroare de server ({status})",
		"Server error ({status})",
	],
	"Обязательное поле": ["Câmp obligatoriu", "This field is required"],
	"Введите целое число": [
		"Introduceți un număr întreg",
		"Enter a whole number",
	],
	"Введите текст": ["Introduceți un text", "Enter text"],
	"Проверьте значение": ["Verificați valoarea", "Check the value"],
	"Проверьте формат": ["Verificați formatul", "Check the format"],
	"Проверьте список": ["Verificați lista", "Check the list"],
	"Выберите значение из списка": [
		"Selectați o valoare din listă",
		"Select a value from the list",
	],
	"Проверьте дату": ["Verificați data", "Check the date"],
	"Лишнее поле": ["Câmp suplimentar nepermis", "Unexpected field"],
	"Проверьте данные запроса": [
		"Verificați datele cererii",
		"Check the request data",
	],
	"Минимальная длина — {limit}": [
		"Lungime minimă în caractere – {limit}",
		"Minimum length in characters – {limit}",
	],
	"Максимальная длина — {limit}": [
		"Lungime maximă în caractere – {limit}",
		"Maximum length in characters – {limit}",
	],
	"Минимальное значение — {limit}": [
		"Valoare minimă – {limit}",
		"Minimum value – {limit}",
	],
	"Максимальное значение — {limit}": [
		"Valoare maximă – {limit}",
		"Maximum value – {limit}",
	],
	"Значение должно быть больше {limit}": [
		"Valoarea trebuie să fie mai mare decât {limit}",
		"The value must be greater than {limit}",
	],
	"Минимальное количество — {limit}": [
		"Număr minim de elemente – {limit}",
		"Minimum number of items – {limit}",
	],
	"Максимальное количество — {limit}": [
		"Număr maxim de elemente – {limit}",
		"Maximum number of items – {limit}",
	],
	Название: ["Denumire", "Name"],
	Заголовок: ["Titlu", "Title"],
	Клиент: ["Client", "Client"],
	Компания: ["Companie", "Company"],
	Плательщик: ["Plătitor", "Payer"],
	Комментарий: ["Comentariu", "Comment"],
	Логин: ["Nume de utilizator", "Username"],
	"Права доступа": ["Permisiuni de acces", "Access permissions"],
	"Количество лицензий": ["Număr de licențe", "Number of licenses"],
	Контакт: ["Contact", "Contact"],
	"Точка или объект": ["Punct de lucru sau locație", "Site or location"],
	"Ставка за час": ["Tarif orar", "Hourly rate"],
	Цена: ["Preț", "Price"],
	Сумма: ["Sumă", "Amount"],
	"Причина отмены": ["Motivul anulării", "Reason for cancellation"],
	Минуты: ["Minute", "Minutes"],
	"Тип работы": ["Tipul lucrării", "Work type"],
	"Статус задачи": ["Starea sarcinii", "Task status"],
	Статус: ["Stare", "Status"],
	Работа: ["Lucrare", "Work"],
	Оплата: ["Plată", "Payment"],
	Подписка: ["Abonament", "Subscription"],
	"Дата работы": ["Data lucrării", "Work date"],
	"Дата оплаты": ["Data plății", "Payment date"],
	"Срок оплаты": ["Scadență", "Due date"],
	"Начало подписки": ["Începutul abonamentului", "Subscription start"],
	"Конец подписки": ["Sfârșitul abonamentului", "Subscription end"],
	"Начало периода": ["Începutul perioadei", "Period start"],
	"Конец периода": ["Sfârșitul perioadei", "Period end"],
	"Первый месяц": ["Prima lună", "First month"],
	"Последний месяц": ["Ultima lună", "Last month"],
	Поиск: ["Căutare", "Search"],
	"Выбранные чеки": ["Facturi selectate", "Selected invoices"],
	Язык: ["Limbă", "Language"],
	Валюта: ["Monedă", "Currency"],
	"Размер страницы": ["Dimensiunea paginii", "Page size"],
	"Количество месяцев": ["Număr de luni", "Number of months"],
	"До окончания, дней": ["Zile până la expirare", "Days until expiration"],
	Активность: ["Stare activă", "Active status"],
	Идентификатор: ["Identificator", "ID"],
	Версия: ["Versiune", "Version"],
});

const fields = {
	name: "Название",
	title: "Заголовок",
	client_id: "Клиент",
	company_id: "Компания",
	payer_id: "Плательщик",
	note: "Комментарий",
	login: "Логин",
	permissions: "Права доступа",
	quantity: "Количество лицензий",
	contact: "Контакт",
	location: "Точка или объект",
	rate_minor: "Ставка за час",
	price_minor: "Цена",
	amount_minor: "Сумма",
	reason: "Причина отмены",
	minutes: "Минуты",
	kind: "Тип работы",
	state: "Статус задачи",
	status: "Статус",
	work_id: "Работа",
	payment_id: "Оплата",
	subscription_id: "Подписка",
	work_date: "Дата работы",
	paid_date: "Дата оплаты",
	due_date: "Срок оплаты",
	start_date: "Начало подписки",
	end_date: "Конец подписки",
	from_date: "Начало периода",
	to_date: "Конец периода",
	from_month: "Первый месяц",
	to_month: "Последний месяц",
	search: "Поиск",
	items: "Выбранные чеки",
	language: "Язык",
	currency: "Валюта",
	limit: "Размер страницы",
	months: "Количество месяцев",
	expires_in_days: "До окончания, дней",
	active: "Активность",
	id: "Идентификатор",
	version: "Версия",
} as const;

function hasKey<T extends object>(
	source: T,
	key: string,
): key is keyof T & string {
	return Object.hasOwn(source, key);
}

// API validation errors have the form "field: message" or "items.0.id: message".
function validationText(message: string, field: string) {
	switch (message) {
		case "Field required":
			return t("Обязательное поле");
		case "Input should be a valid integer":
			return t("Введите целое число");
		case "Input should be a valid string":
			return t("Введите текст");
		case "Input should be a valid list":
			return t("Проверьте список");
		case "Input should be a valid boolean":
		case "Input should be None":
			return t("Проверьте значение");
		case "Extra inputs are not permitted":
			return t("Лишнее поле");
		case "JSON decode error":
		case "Input should be a valid dictionary or object to extract fields from":
			return t("Проверьте данные запроса");
	}
	if (message.startsWith("Input should be a valid date"))
		return t("Проверьте дату");
	if (message.startsWith("String should match pattern "))
		return t("Проверьте формат");
	if (/^Input should be (?:'|\d+, )/.test(message))
		return t("Выберите значение из списка");

	const length = /^String should have at (least|most) (\d+) characters?$/.exec(
		message,
	);
	if (length)
		return t(
			length[1] === "least"
				? "Минимальная длина — {limit}"
				: "Максимальная длина — {limit}",
			{ limit: length[2] },
		);
	const count =
		/^List should have at (least|most) (\d+) items? after validation, not \d+$/.exec(
			message,
		);
	if (count)
		return t(
			count[1] === "least"
				? "Минимальное количество — {limit}"
				: "Максимальное количество — {limit}",
			{ limit: count[2] },
		);

	const bound =
		/^Input should be (greater than|greater than or equal to|less than or equal to) (\d{1,16}|\d{4}-\d{2}-\d{2})$/.exec(
			message,
		);
	if (!bound) return;
	const [, operator, raw] = bound;
	const limit =
		["price_minor", "rate_minor", "amount_minor"].includes(field) &&
		/^\d+$/.test(raw)
			? (Number(raw) / 100).toLocaleString(locale, { maximumFractionDigits: 2 })
			: raw;
	if (operator === "greater than")
		return t("Значение должно быть больше {limit}", { limit });
	return t(
		operator === "greater than or equal to"
			? "Минимальное значение — {limit}"
			: "Максимальное значение — {limit}",
		{ limit },
	);
}

// Only recognized responses and constrained parameters may reach the UI.
export function errorText(detail: unknown, status: number): string {
	const fallback = () => t("Ошибка сервера ({status})", { status });
	if (typeof detail !== "string" || !detail || detail.length > 1024)
		return fallback();
	if (hasKey(messages, detail)) return t(detail);

	const ident = /№(\d{1,16})/.exec(detail)?.[1];
	if (ident) {
		const template = detail.replace(`№${ident}`, "№{ident}");
		if (hasKey(invoices, template)) return t(template, { ident });
	}
	const entries =
		/^В акте больше (\d+) операций\. Выберите меньший период$/.exec(detail);
	if (entries)
		return t("В акте больше {MAX_ENTRIES} операций. Выберите меньший период", {
			MAX_ENTRIES: entries[1],
		});
	const permissions =
		/^Для ([a-z]+\.[a-z]+) нужно право ([a-z]+\.[a-z]+)$/.exec(detail);
	if (permissions)
		return t("Для {right} нужно право {required}", {
			right: permissions[1],
			required: permissions[2],
		});

	if (status !== 422) return fallback();
	const prefix = /^([a-z_]+|\d+)(?:\.\d+(?:\.[a-z_]+)?)?: (.+)$/.exec(detail);
	const field = prefix?.[1] ?? "";
	const message = prefix?.[2] ?? detail;
	const reason = hasKey(messages, message)
		? t(message)
		: validationText(message, field);
	if (!reason) return fallback();
	return hasKey(fields, field)
		? [t(fields[field]), reason].join(" · ")
		: reason;
}
