import { type FormEvent, useRef, useState } from "react";
import { Dialog, fullDate, textError } from "./core";
import { GrantExpired, guestPost } from "./guestApi";
import { p } from "./portalMessages";

export function NewPortalTask({
	clients,
	denied,
	close,
	created,
}: {
	clients: { id: number; name: string }[];
	denied: () => void;
	close: () => void;
	created: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const last = useRef({ body: "", id: "" });
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		const form = new FormData(event.currentTarget);
		const data = {
			title: String(form.get("title")).trim(),
			note: String(form.get("note")).trim(),
			client_id: Number(form.get("client_id")),
		};
		if (!data.title) return setError(p("Укажите название задачи"));
		const body = JSON.stringify(data);
		if (body !== last.current.body)
			last.current = { body, id: crypto.randomUUID() };
		setBusy(true);
		setError("");
		try {
			await guestPost("session", "create_task", {
				...data,
				request_id: last.current.id,
			});
			created();
		} catch (e) {
			if (e instanceof GrantExpired) denied();
			else setError(textError(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Dialog
			title={p("Новая задача")}
			close={() => {
				if (!busy) close();
			}}
		>
			<form className="form portal-task" onSubmit={submit}>
				<label className="wide">
					{p("Для какой компании")}
					<select name="client_id" required disabled={busy}>
						{clients.map((client) => (
							<option key={client.id} value={client.id}>
								{client.name}
							</option>
						))}
					</select>
				</label>
				<label className="wide">
					{p("Название задачи")}
					<input name="title" maxLength={160} required disabled={busy} />
				</label>
				<label className="wide">
					{p("Описание")}
					<textarea name="note" maxLength={2000} rows={4} disabled={busy} />
				</label>
				{error && (
					<p role="alert" className="error wide">
						{error}
					</p>
				)}
				<div className="footer wide">
					<button
						type="button"
						disabled={busy}
						className="secondary"
						onClick={close}
					>
						{p("Отмена")}
					</button>
					<button type="submit" className="primary" disabled={busy}>
						{p("Отправить")}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

export interface DisputeInfo {
	state: "active" | "done";
	version: number;
	disputed?: boolean;
	dispute_resolution?: string | null;
	dispute_reason?: string;
	dispute_reply?: string | null;
	dispute_until?: string;
	can_dispute?: boolean;
}

export function PortalDispute({
	info,
	token,
	workId,
	denied,
	refresh,
}: {
	info: DisputeInfo;
	token: string;
	workId: number;
	denied: () => void;
	refresh: () => void;
}) {
	const [editing, edit] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [reason, change] = useState("");
	if (info.state === "active")
		return <span className="status waiting">{p("В работе")}</span>;
	if (info.disputed || info.dispute_resolution)
		return (
			<div className="guest-resolution">
				<strong>{info.disputed ? p("Оспорено") : p("Спор закрыт")}</strong>
				{info.dispute_reason && <p className="note">{info.dispute_reason}</p>}
				{info.dispute_reply && (
					<p className="note">
						{p("Решение по спору")} · {info.dispute_reply}
					</p>
				)}
			</div>
		);
	if (!info.can_dispute || !info.dispute_until)
		return (
			<p className="hint">{p("Работа завершена. Срок оспаривания истёк.")}</p>
		);
	async function dispute(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy || !reason.trim()) return;
		setBusy(true);
		setError("");
		try {
			await guestPost(token, "dispute", {
				work_id: workId,
				version: info.version,
				reason: reason.trim(),
			});
			refresh();
		} catch (e) {
			if (e instanceof GrantExpired) denied();
			else setError(textError(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className="guest-resolution">
			<div className="hint">
				{p("Можно оспорить до {date} включительно", {
					date: fullDate(info.dispute_until),
				})}
			</div>
			{editing ? (
				<form className="form" onSubmit={dispute}>
					<label className="wide">
						{p("Причина спора")}
						<textarea
							required
							rows={3}
							maxLength={1000}
							disabled={busy}
							name="reason"
							value={reason}
							onChange={(e) => change(e.target.value)}
						/>
					</label>
					{error && (
						<p className="error wide" role="alert">
							{error}
						</p>
					)}
					<div className="footer wide">
						<button
							type="button"
							className="secondary"
							disabled={busy}
							onClick={() => edit(false)}
						>
							{p("Отмена")}
						</button>
						<button
							className="primary"
							type="submit"
							disabled={busy || !reason.trim()}
						>
							{p("Отправить спор")}
						</button>
					</div>
				</form>
			) : (
				<button type="button" className="link" onClick={() => edit(true)}>
					{p("Оспорить задачу")}
				</button>
			)}
		</div>
	);
}
