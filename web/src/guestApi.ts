import { p } from "./portalMessages";
export function unavailable() {
	return p("Ссылка недоступна. Запросите новую ссылку у администратора.");
}

// Bind subsequent portal requests to the account loaded in this tab.
let account: number | undefined;
export function bindAccount(id?: number) {
	account = id;
}
export function accountHeaders(): Record<string, string> {
	return account ? { "X-Portal-Account": String(account) } : {};
}
export class GrantExpired extends Error {}
async function guestRequest(
	token: string,
	endpoint:
		| "view"
		| "respond"
		| "statement"
		| "work"
		| "comments"
		| "attachment"
		| "create_task"
		| "notifications"
		| "read_notification"
		| "dispute",
	body: object,
	signal?: AbortSignal,
): Promise<Response> {
	if (token !== "session" && !/^pt\.[A-Za-z0-9_-]{43}$/.test(token))
		throw new GrantExpired(unavailable());
	const timeout = AbortSignal.timeout(20000);
	const res = await fetch(`/portal/${endpoint}`, {
		method: "POST",
		credentials: token === "session" ? "same-origin" : "omit",
		cache: "no-store",
		mode: "same-origin",
		redirect: "error",
		headers: {
			"Content-Type": "application/json",
			...(token === "session" ? accountHeaders() : {}),
			Authorization: `Portal ${token}`,
		},
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
		body: JSON.stringify(body),
	});
	if (res.status === 401 || res.status === 403)
		throw new GrantExpired(unavailable());
	if (res.status === 404 || res.status === 409)
		throw new Error(p("Данные изменились. Обновите страницу."));
	if (!res.ok)
		throw new Error(p("Не удалось выполнить запрос. Повторите попытку."));
	return res;
}

export async function guestPost<T>(
	...args: Parameters<typeof guestRequest>
): Promise<T> {
	return (await guestRequest(...args)).json();
}
export async function guestFile(
	token: string,
	workId: number,
	id: number,
	signal?: AbortSignal,
): Promise<Blob> {
	return (
		await guestRequest(token, "attachment", { work_id: workId, id }, signal)
	).blob();
}
