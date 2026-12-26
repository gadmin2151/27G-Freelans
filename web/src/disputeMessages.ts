import { translator } from "./i18n";

export const dispute = translator({
	"Автор спора увидит текст решения.": [
		"Autorul contestației va vedea textul deciziei.",
		"The person who opened the dispute will see this reply.",
	],
	Оспорено: ["Contestată", "Disputed"],
	"Спорные работы": ["Lucrări contestate", "Disputed work"],
	"Причина спора": ["Motivul contestației", "Reason for dispute"],
	"Решение по спору": ["Decizia privind contestația", "Dispute resolution"],
	"Укажите решение по спору": [
		"Descrieți decizia privind contestația",
		"Enter the dispute resolution",
	],
	"Спор закрыт": ["Contestație soluționată", "Dispute resolved"],
	"Работа подтверждена": ["Lucrare confirmată", "Work confirmed"],
	Завершить: ["Finalizați", "Complete"],
	Отменить: ["Anulați", "Cancel"],
	"Завершить работу № {id}?": [
		"Finalizați lucrarea nr. {id}?",
		"Complete work #{id}?",
	],
	"Спор закроется. Начисление и все оплаты сохранятся.": [
		"Contestația se va închide. Suma facturată și plățile vor rămâne neschimbate.",
		"The dispute will close. The charge and any payments will remain unchanged.",
	],
	"Подтвердить завершение": ["Confirmați finalizarea", "Confirm completion"],
});
