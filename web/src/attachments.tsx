import { Download, Paperclip, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { api, textError, useQuery, useStore, type Work } from "./core";
import { translator } from "./i18n";

const t = translator({
	Вложения: ["Fișiere", "Attachments"],
	Договор: ["Contract", "Contract"],
	Фото: ["Fotografie", "Photo"],
	"Подтверждение оплаты": ["Dovada plății", "Payment receipt"],
	Другое: ["Altele", "Other"],
	"Тип вложения": ["Tipul fișierului", "Attachment type"],
	Прикрепить: ["Atașați", "Attach"],
	"На весь чек до 12 файлов по 5 МБ.": [
		"Până la 12 fișiere de 5 MB fiecare pentru întreaga factură.",
		"Up to 12 files per charge, 5 MB each.",
	],
	"На этом чеке уже 12 файлов": [
		"Factura are deja 12 fișiere",
		"This charge already has 12 files",
	],
	"Размер файла до 5 МБ": [
		"Maximum 5 MB per fișier",
		"Maximum file size is 5 MB",
	],
	"Не удалось прочитать вложение": [
		"Fișierul nu poate fi citit",
		"Unable to read file",
	],
	"Можно добавить ещё {n} файлов": [
		"Puteți adăuga încă {n} fișiere",
		"You can add {n} more files",
	],
	Скачать: ["Descărcați", "Download"],
	Удалить: ["Ștergeți", "Delete"],
	"Удалить файл?": ["Ștergeți fișierul?", "Delete this file?"],
	Отмена: ["Anulare", "Cancel"],
	"Выполняется…": ["În curs…", "Working…"],
	"Нет вложений": ["Fără fișiere", "No attachments"],
	КБ: ["KB", "KB"],
});
const kinds = {
	contract: "Договор",
	photo: "Фото",
	receipt: "Подтверждение оплаты",
	other: "Другое",
} as const;
type Attachment = {
	id: number;
	task_id: number | null;
	name: string;
	mime: string;
	category: keyof typeof kinds;
	size: number;
};
function read(file: File) {
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1]);
		reader.onerror = () =>
			reject(new Error(t("Не удалось прочитать вложение")));
		reader.readAsDataURL(file);
	});
}

async function download(id: number, work_id: number) {
	const file = await api<Attachment & { content_base64: string }>(
		"download_attachment",
		{ id, work_id },
	);
	const bytes = Uint8Array.from(atob(file.content_base64), (s) =>
		s.charCodeAt(0),
	);
	const link = document.createElement("a");
	link.href = URL.createObjectURL(
		new Blob([bytes], { type: "application/octet-stream" }),
	);
	link.download = file.name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function useAttachments(work_id: number) {
	const { can } = useStore();
	return useQuery<{ items: Attachment[] }>(
		"list_attachments",
		{ work_id },
		can("attachments.read"),
	);
}

export function Attachments({
	work,
	taskId = null,
	files,
}: {
	work: Work;
	taskId?: number | null;
	files: ReturnType<typeof useAttachments>;
}) {
	const { can, refresh } = useStore();
	const work_id = work.id;
	const { result, error } = files;
	const items = result?.items.filter(
		(file) => (file.task_id ?? null) === taskId,
	);
	const [category, pick] = useState(taskId === null ? "contract" : "photo");
	const [busy, setBusy] = useState(false);
	const [fault, fail] = useState("");
	const [remove, ask] = useState<number>();
	const input = useRef<HTMLInputElement>(null);
	const editable = can("attachments.write") && work.state !== "void";
	async function run(operation: () => Promise<void>, write = true) {
		if (busy) return;
		setBusy(true);
		fail("");
		ask(undefined);
		try {
			await operation();
		} catch (e) {
			fail(textError(e));
		} finally {
			if (write) refresh();
			setBusy(false);
		}
	}
	const left = 12 - (result?.items.length ?? 0);
	async function upload(files: File[]) {
		if (files.length > left)
			throw new Error(t("Можно добавить ещё {n} файлов", { n: left }));
		if (files.some((f) => f.size > 5 * 1024 * 1024 || !f.size))
			throw new Error(t("Размер файла до 5 МБ"));
		for (const file of files) {
			try {
				await api("add_attachment", {
					work_id,
					task_id: taskId,
					category,
					name: file.name,
					content_base64: await read(file),
					request_id: crypto.randomUUID(),
				});
			} catch (e) {
				throw new Error(`${file.name} — ${textError(e)}`);
			}
		}
	}
	return (
		<section className="files">
			<h3>
				{t("Вложения")} {items && <small>· {items.length}</small>}
			</h3>
			{editable && result && left > 0 && (
				<>
					<div className="file-tools">
						<select
							disabled={busy}
							aria-label={t("Тип вложения")}
							value={category}
							onChange={(e) => pick(e.target.value)}
						>
							{Object.entries(kinds).map(([name, val]) => (
								<option value={name} key={name}>
									{t(val)}
								</option>
							))}
						</select>
						<input
							hidden
							type="file"
							ref={input}
							multiple
							accept=".pdf,.jpg,.jpeg,.png,.webp"
							aria-label={t("Вложения")}
							onChange={(e) => {
								const files = Array.from(e.target.files ?? []);
								e.target.value = "";
								if (files.length) void run(() => upload(files));
							}}
						/>
						<button
							type="button"
							disabled={busy}
							className="secondary"
							onClick={() => input.current?.click()}
						>
							<Paperclip size={15} />
							{t("Прикрепить")}
						</button>
					</div>
					<small>
						{t("На весь чек до 12 файлов по 5 МБ.")} PDF, JPEG, PNG, WebP.
					</small>
				</>
			)}
			{editable && left === 0 && (
				<small>{t("На этом чеке уже 12 файлов")}</small>
			)}
			{!editable && items?.length === 0 && <small>{t("Нет вложений")}</small>}
			{items?.map((f) => (
				<div key={f.id} className="file-row">
					<div>
						<strong>{f.name}</strong>
						<small>
							{t(kinds[f.category])} · {Math.ceil(f.size / 1024)} {t("КБ")}
						</small>
					</div>
					{remove === f.id ? (
						<div className="file-confirm">
							<span>{t("Удалить файл?")}</span>
							<button
								type="button"
								className="link danger"
								onClick={() =>
									run(() =>
										api("remove_attachment", {
											work_id,
											id: f.id,
											request_id: crypto.randomUUID(),
										}),
									)
								}
							>
								{t("Удалить")}
							</button>
							<button
								type="button"
								className="link"
								onClick={() => ask(undefined)}
							>
								{t("Отмена")}
							</button>
						</div>
					) : (
						<>
							<button
								type="button"
								className="icon"
								disabled={busy}
								aria-label={`${t("Скачать")} ${f.name}`}
								title={t("Скачать")}
								onClick={() => run(() => download(f.id, work_id), false)}
							>
								<Download size={17} />
							</button>
							{editable && (
								<button
									type="button"
									className="icon danger"
									disabled={busy}
									aria-label={`${t("Удалить")} ${f.name}`}
									title={t("Удалить")}
									onClick={() => ask(f.id)}
								>
									<Trash2 size={16} />
								</button>
							)}
						</>
					)}
				</div>
			))}
			{(busy || (!result && !error)) && (
				<small role="status">{t("Выполняется…")}</small>
			)}
			{(error || fault) && (
				<p role="alert" className="danger">
					{error || fault}
				</p>
			)}
		</section>
	);
}
