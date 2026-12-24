import { translator } from "./i18n";

export const p = translator({
	Клиент: ["Client", "Client"],
	Плательщик: ["Plătitor", "Payer"],
	Ссылки: ["Linkuri", "Links"],
	Ответы: ["Răspunsuri", "Responses"],
	"Все компании": ["Toate companiile", "All companies"],
	"Создать ссылку": ["Creează link", "Create link"],
	"Выберите компанию": ["Selectați compania", "Choose company"],
	Роль: ["Rol", "Role"],
	"Срок в днях": ["Durata în zile", "Days of access"],
	"Все выполненные работы и время для этого клиента без цен, платежей и данных посредников.":
		[
			"Toate lucrările efectuate pentru client și timpul lucrat. Prețurile, plățile și datele intermediarilor rămân private.",
			"All work completed for this client and time spent. Prices, payments and intermediary details stay private.",
		],
	"Все работы этого плательщика, имена клиентов, начисления, остатки и история оплат.":
		[
			"Toate lucrările acestui plătitor, numele clienților, sumele facturate, soldurile și istoricul plăților.",
			"All work billed to this payer, client names, charges, balances and payment history.",
		],
	"Разрешить скачивание отправленных актов сверки": [
		"Permite descărcarea actelor de verificare expediate",
		"Allow downloads of sent reconciliation statements",
	],
	"Передайте ссылку только получателю. Все, у кого она есть, смогут открыть кабинет и отправить ответ.":
		[
			"Transmiteți linkul doar destinatarului. Oricine îl deține poate accesa portalul și trimite răspunsuri.",
			"Only share this link with the recipient. Anyone with the link can view the portal and submit a response.",
		],
	"Ссылка видна один раз": [
		"Linkul este afișat o singură dată",
		"This link is shown only once",
	],
	Скопировать: ["Copiază", "Copy"],
	Скопировано: ["Copiat", "Copied"],
	Готово: ["Gata", "Done"],
	"Выделите и скопируйте ссылку вручную.": [
		"Selectați și copiați linkul manual.",
		"Select and copy the link manually.",
	],
	"Доступ до {date}": ["Acces până la {date}", "Access until {date}"],
	Отозвать: ["Revocă", "Revoke"],
	"Отозвать ссылку?": ["Revocați linkul?", "Revoke this link?"],
	Отозвана: ["Revocat", "Revoked"],
	"Срок истёк": ["Expirat", "Expired"],
	"Нет ссылок": ["Nu există linkuri", "No links yet"],
	"Нет ответов": ["Nu există răspunsuri", "No responses yet"],
	Отмена: ["Anulează", "Cancel"],
	"Открыть чек": ["Deschide factura", "View charge"],
	Обновить: ["Actualizează", "Refresh"],
	"Работа подтверждена": ["Lucrare confirmată", "Work approved"],
	Замечание: ["Observație", "Comment"],
	"Предыдущая версия": ["Versiune anterioară", "Earlier version"],
	"Акты сверки": ["Acte de verificare", "Statements"],
	"Выполненные работы": ["Lucrări efectuate", "Completed work"],
	Начислено: ["Facturat", "Billed"],
	Оплачено: ["Achitat", "Paid"],
	Остаток: ["Sold", "Balance"],
	"Срок оплаты": ["Termen de plată", "Due date"],
	"Нет записей": ["Nicio înregistrare", "No entries"],
	Ответить: ["Răspunde", "Respond"],
	"Подтвердить работу": ["Confirmă lucrarea", "Approve work"],
	"Оставить замечание": ["Trimite observația", "Leave a comment"],
	"Текст замечания": ["Textul observației", "Your comment"],
	"Можно ответить один раз для этой версии работы. Ответ не изменит сумму и статус оплаты.":
		[
			"Puteți răspunde o singură dată pentru această versiune a lucrării. Răspunsul nu modifică suma sau starea plății.",
			"You can respond once to this version of the work. Your response will not change the amount or payment status.",
		],
	"Ссылка недоступна. Запросите новую ссылку у администратора.": [
		"Linkul nu este disponibil. Solicitați unul nou administratorului.",
		"This link is unavailable. Ask the administrator for a new one.",
	],
	"Данные изменились. Обновите страницу.": [
		"Datele s-au modificat. Actualizați pagina.",
		"The data has changed. Refresh the page.",
	],
	"Не удалось выполнить запрос. Повторите попытку.": [
		"Cererea a eșuat. Încercați din nou.",
		"Request failed. Please try again.",
	],
});
