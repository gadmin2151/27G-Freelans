import { translator } from "./i18n";

export const timeErrors = {
	"На эту дату нет действующего пакета с начислением": [
		"Nu există un pachet activ facturat la această dată",
		"No active billed package on this date",
	],
	"Нельзя изменить стороны чека с учтёнными часами": [
		"Nu puteți schimba părțile unei facturi cu ore înregistrate",
		"You cannot change the parties on a check with logged support hours",
	],
	"Нельзя менять расчёт за превышение пакета": [
		"Nu puteți modifica suma pentru orele suplimentare",
		"You cannot change a package overage charge",
	],
	"Нельзя изменить пакет за прошлый месяц": [
		"Nu puteți modifica un pachet pentru o lună anterioară",
		"You cannot change past package terms",
	],
	"Уже есть записи времени. Выберите следующий месяц": [
		"Timp deja înregistrat. Selectați luna următoare",
		"Time is already logged. Select the next month",
	],
	"Остаток уже перенесён в следующий период": [
		"Soldul a fost deja transferat în perioada următoare",
		"The balance has already rolled over to the next period",
	],
	"Приостановите запущенный таймер": [
		"Puneți în pauză cronometrul activ",
		"Pause the running timer first",
	],
} as const;

export const t = translator({
	Таймер: ["Cronometru", "Timer"],
	"Мои таймеры": ["Cronometrele mele", "My timers"],
	История: ["Istoric", "History"],
	"Новый таймер": ["Cronometru nou", "New timer"],
	Запустить: ["Porniți", "Start"],
	Пауза: ["Pauză", "Pause"],
	Продолжить: ["Reluați", "Resume"],
	Завершить: ["Finalizați", "Finish"],
	"Завершить работу": ["Finalizați lucrarea", "Finish work"],
	"Отменить таймер": ["Anulați cronometrul", "Discard timer"],
	"Время останется в истории. Начисления не будет.": [
		"Timpul rămâne în istoric. Nu se creează o factură.",
		"Time remains in history. No charge will be created.",
	],
	Отменён: ["Anulat", "Discarded"],
	Завершён: ["Finalizat", "Finished"],
	Сессии: ["Sesiuni", "Sessions"],
	"Идёт отсчёт": ["În curs", "Running"],
	"В истории пока нет таймеров": [
		"Nu aveți cronometre în istoric",
		"No timer history yet",
	],
	"Запустите таймер для почасовой работы или выберите пакет ниже.": [
		"Porniți un cronometru pentru o lucrare pe oră sau alegeți un pachet de mai jos.",
		"Start a timer for hourly work or select a package below.",
	],
	"Запустите таймер для почасовой работы.": [
		"Porniți un cronometru pentru o lucrare pe oră.",
		"Start a timer for hourly work.",
	],
	"Чек №{id}": ["Factura nr. {id}", "Invoice #{id}"],
	"Создать чек": ["Creați factura", "Create invoice"],
	"Чек создан": ["Factura a fost creată", "Invoice created"],
	"Приостановите активный таймер, чтобы запустить другой.": [
		"Puneți în pauză cronometrul activ pentru a porni altul.",
		"Pause the running timer before starting another.",
	],
	"Минуты к учёту": ["Minute de înregistrat", "Minutes to record"],
	"По таймеру": ["Cronometrat", "Measured"],
	"Время учтено": ["Timp înregistrat", "Time recorded"],
	"Пакеты часов": ["Pachete de ore", "Hour packages"],
	"По пакету": ["Din pachet", "Package"],
	"Новый пакет": ["Pachet nou", "New package"],
	"Нет пакетов за этот месяц": [
		"Nu există pachete pentru această lună",
		"No packages this month",
	],
	"Подключите часы к существующей подписке. Плата за месяц уже входит в её стоимость.":
		[
			"Asociați ore unui abonament existent. Costul lunar este deja inclus în abonament.",
			"Link hours to an existing subscription. The monthly price is included in the subscription.",
		],
	"Подписка, клиент или плательщик": [
		"Abonament, client sau plătitor",
		"Subscription, client or payer",
	],
	"Выберите подписку": ["Alegeți abonamentul", "Select a subscription"],
	"Создайте подписку": ["Creați un abonament", "Create a subscription"],
	"Условия пакета": ["Condițiile pachetului", "Package terms"],
	"Часов в месяц": ["Ore pe lună", "Hours per month"],
	"Сверх лимита за час": ["Tarif orar suplimentar", "Overage per hour"],
	"Переносить остаток на следующий месяц": [
		"Transferați orele neutilizate în luna următoare",
		"Carry unused hours to the next month",
	],
	"Пакет включён": ["Pachet activat", "Package enabled"],
	Перенесено: ["Transferat", "Carried over"],
	Использовано: ["Utilizat", "Used"],
	Осталось: ["Disponibil", "Remaining"],
	"Сверх лимита": ["Peste limită", "Overage"],
	"Ожидает начисления": ["De facturat", "Awaiting charge"],
	"Пакет недоступен": ["Pachet indisponibil", "Package unavailable"],
	Изменить: ["Modificați", "Edit"],
	"Учесть время": ["Înregistrați timpul", "Log time"],
	"Добавить время": ["Adăugați timp", "Add time"],
	"Записи за месяц": ["Înregistrări lunare", "Monthly entries"],
	"Время ещё не учитывали": ["Nu s-a înregistrat timp", "No time logged yet"],
	"Включено в пакет": ["Inclus în pachet", "Included in the package"],
	Доплата: ["Cost suplimentar", "Extra charge"],
	Начислить: ["Facturați", "Charge"],
	"Подтвердить начисление": ["Confirmați facturarea", "Confirm charge"],
	"Доплата оформляется отдельно в истории пакета.": [
		"Orele suplimentare se facturează separat în istoricul pachetului.",
		"Bill extra time separately from the package history.",
	],
	"Пакет использован на 80% или больше": [
		"Pachet utilizat în proporție de cel puțin 80%",
		"At least 80% of this package has been used",
	],
	"Новые условия можно задать со следующего месяца.": [
		"Puteți modifica termenii începând cu luna următoare.",
		"Change terms starting next month.",
	],
	"С {month}": ["Din {month}", "From {month}"],
	"Условия сохранены": ["Condiții salvate", "Terms saved"],
});
