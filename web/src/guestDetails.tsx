import {
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Download,
	FileText,
	LoaderCircle,
	LockKeyhole,
	Image as Photo,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { t as shared } from "./baseMessages";
import {
	Dialog,
	duration,
	fullDate,
	type List,
	Pager,
	textError,
} from "./core";
import { GrantExpired, guestFile, guestPost } from "./guestApi";
import { locale, translator } from "./i18n";
import { type DisputeInfo, PortalDispute } from "./portalTask";
import "./guestDetails.css";

const t = translator({
	"Задача № {id}": ["Sarcina nr. {id}", "Task #{id}"],
	"Чек № {id}": ["Factura nr. {id}", "Charge #{id}"],
	"Только просмотр": ["Doar vizualizare", "View only"],
	"Задачи в чеке": ["Sarcini pe factură", "Tasks in this charge"],
	"Ко всему чеку": ["Pentru întreaga factură", "Entire charge"],
	"Нет комментариев и вложений": [
		"Nu există comentarii sau fișiere",
		"No comments or attachments",
	],
	Комментарии: ["Comentarii", "Comments"],
	Вложения: ["Fișiere", "Attachments"],
	Фотографии: ["Fotografii", "Photos"],
	"Открыть фото {name}": ["Deschideți fotografia {name}", "Open photo {name}"],
	"Скачать {name}": ["Descărcați {name}", "Download {name}"],
	"Следующее фото": ["Fotografia următoare", "Next photo"],
	"Предыдущее фото": ["Fotografia anterioară", "Previous photo"],
	"Не удалось открыть фото": [
		"Fotografia nu a putut fi deschisă",
		"Could not open photo",
	],
	КБ: ["KB", "KB"],
});

interface Access {
	token: string;
	workId: number;
	denied: () => void;
}
interface Attachment {
	id: number;
	task_id: number | null;
	name: string;
	mime: string;
	size: number;
}
interface Task {
	id: number;
	title: string;
	work_date: string;
	minutes: number | null;
}
interface Details extends DisputeInfo {
	title: string;
	work_date: string;
	minutes: number;
	note: string;
	tasks: List<Task>;
	attachments: Attachment[];
}
interface Comment {
	id: number;
	created: number;
	message: string;
}

function RequestState({ error, retry }: { error?: string; retry: () => void }) {
	return error ? (
		<div role="alert" className="guest-request">
			{error}
			<button type="button" className="link" onClick={retry}>
				{shared("Повторить")}
			</button>
		</div>
	) : (
		<div role="status" className="guest-request">
			<LoaderCircle size={16} className="spin" />
			{shared("Загрузка…")}
		</div>
	);
}

function useGuestPage<T>(
	{ token, workId, denied }: Access,
	taskId?: number | null,
) {
	const [offset, page] = useState(0);
	const [attempt, again] = useState(0);
	const [data, set] = useState<{
		offset: number;
		attempt: number;
		result?: T;
		error?: string;
	}>();
	useEffect(() => {
		const controller = new AbortController();
		const signal = controller.signal;
		guestPost<T>(
			token,
			taskId === undefined ? "work" : "comments",
			{ work_id: workId, task_id: taskId, offset, limit: 10 },
			signal,
		)
			.then((result) => {
				if (!signal.aborted) set({ result, offset, attempt });
			})
			.catch((e) => {
				if (signal.aborted) return;
				if (e instanceof GrantExpired) denied();
				else set({ error: textError(e), offset, attempt });
			});
		return () => controller.abort();
	}, [token, workId, taskId, offset, attempt, denied]);
	const current =
		data?.offset === offset && data.attempt === attempt ? data : undefined;
	return {
		page,
		result: current?.result,
		error: current?.error,
		retry: () => again((v) => v + 1),
	};
}

function Comments({
	access,
	taskId,
	empty,
}: {
	access: Access;
	taskId: number | null;
	empty: boolean;
}) {
	const { result, page, error, retry } = useGuestPage<List<Comment>>(
		access,
		taskId,
	);
	if (!result) return <RequestState error={error} retry={retry} />;
	if (!result.items.length)
		return empty ? (
			<p className="hint">{t("Нет комментариев и вложений")}</p>
		) : null;
	return (
		<section className="guest-comments">
			<h4>
				{t("Комментарии")} · {result.total}
			</h4>
			{result.items.map((row) => {
				const created = new Date(row.created * 1000);
				return (
					<div key={row.id} className="guest-comment">
						<time className="hint" dateTime={created.toISOString()}>
							{created.toLocaleString(locale, {
								dateStyle: "medium",
								timeStyle: "short",
							})}
						</time>
						<p>{row.message}</p>
					</div>
				);
			})}
			<Pager data={result} onPage={page} />
		</section>
	);
}

function isPhoto(file: Attachment) {
	return ["image/png", "image/jpeg", "image/webp"].includes(file.mime);
}

interface Gallery {
	photos: Attachment[];
	index: number;
}

function Viewer({
	access,
	initial,
	close,
}: {
	access: Access;
	initial: Gallery;
	close: () => void;
}) {
	const { token, workId, denied } = access;
	const { photos } = initial;
	const [index, select] = useState(initial.index);
	const file = photos[index];
	const [image, show] = useState<string>();
	const [error, fail] = useState("");
	const [attempt, again] = useState(0);
	function move(step: number) {
		show(undefined);
		fail("");
		select((i) => (i + step + photos.length) % photos.length);
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: retry the same photo after a failed read.
	useEffect(() => {
		const controller = new AbortController();
		const signal = controller.signal;
		const reader = new FileReader();
		reader.onload = () => {
			if (!signal.aborted) show(String(reader.result));
		};
		reader.onerror = () => fail(t("Не удалось открыть фото"));
		guestFile(token, workId, file.id, signal)
			.then((blob) => {
				if (signal.aborted) return;
				if (blob.type !== file.mime)
					throw new Error(t("Не удалось открыть фото"));
				reader.readAsDataURL(blob);
			})
			.catch((e) => {
				if (signal.aborted) return;
				if (e instanceof GrantExpired) denied();
				else fail(textError(e));
			});
		return () => {
			controller.abort();
			reader.abort();
		};
	}, [file, attempt, denied, token, workId]);
	return (
		<Dialog title={t("Фотографии")} close={close}>
			<figure className="guest-gallery">
				{image && !error ? (
					<img
						src={image}
						alt={file.name}
						onError={() => fail(t("Не удалось открыть фото"))}
					/>
				) : (
					<RequestState
						error={error}
						retry={() => {
							show(undefined);
							fail("");
							again((v) => v + 1);
						}}
					/>
				)}
				<figcaption>
					{photos.length > 1 && (
						<button
							className="icon"
							type="button"
							aria-label={t("Предыдущее фото")}
							onClick={() => move(-1)}
						>
							<ChevronLeft />
						</button>
					)}
					<span aria-live="polite">
						{file.name}
						<small>
							{index + 1} {shared("из")} {photos.length}
						</small>
					</span>
					{photos.length > 1 && (
						<button
							className="icon"
							type="button"
							aria-label={t("Следующее фото")}
							onClick={() => move(1)}
						>
							<ChevronRight />
						</button>
					)}
				</figcaption>
			</figure>
		</Dialog>
	);
}

function Materials({
	access,
	taskId,
	attachments,
	view,
	note,
}: {
	access: Access;
	taskId: number | null;
	attachments: Attachment[];
	view: (g: Gallery) => void;
	note?: string;
}) {
	const files = attachments.filter((f) => f.task_id === taskId);
	const photos = files.filter(isPhoto);
	const [busy, setBusy] = useState<number>();
	const [failure, fail] = useState<{ file: Attachment; message: string }>();
	const download = useRef<AbortController | null>(null);
	useEffect(() => () => download.current?.abort(), []);
	async function save(file: Attachment) {
		if (download.current) return;
		const controller = new AbortController();
		download.current = controller;
		fail(undefined);
		setBusy(file.id);
		try {
			const data = await guestFile(
				access.token,
				access.workId,
				file.id,
				controller.signal,
			);
			if (controller.signal.aborted) return;
			const a = document.createElement("a");
			a.href = URL.createObjectURL(
				new Blob([data], { type: "application/octet-stream" }),
			);
			a.download = file.name;
			a.click();
			setTimeout(() => URL.revokeObjectURL(a.href), 30000);
		} catch (e) {
			if (controller.signal.aborted) return;
			if (e instanceof GrantExpired) access.denied();
			else fail({ file, message: textError(e) });
		} finally {
			download.current = null;
			if (!controller.signal.aborted) setBusy(undefined);
		}
	}
	return (
		<div className="guest-materials">
			{note && <p className="note">{note}</p>}
			<Comments
				access={access}
				taskId={taskId}
				empty={!files.length && !note}
			/>
			{files.length > 0 && (
				<section>
					<h4>
						{t("Вложения")} · {files.length}
					</h4>
					{files.map((file) => (
						<div className="guest-file" key={file.id}>
							{isPhoto(file) ? (
								<button
									className="guest-preview"
									type="button"
									aria-label={t("Открыть фото {name}", { name: file.name })}
									onClick={() => view({ photos, index: photos.indexOf(file) })}
								>
									<Photo size={19} />
									{file.name}
								</button>
							) : (
								<span>
									<FileText size={19} />
									{file.name}
								</span>
							)}
							<small>
								{Math.ceil(file.size / 1024)} {t("КБ")}
							</small>
							<button
								className="icon"
								type="button"
								disabled={busy !== undefined}
								aria-label={t("Скачать {name}", { name: file.name })}
								onClick={() => save(file)}
							>
								{busy === file.id ? (
									<LoaderCircle className="spin" />
								) : (
									<Download />
								)}
							</button>
						</div>
					))}
					{failure && (
						<RequestState
							error={failure.message}
							retry={() => save(failure.file)}
						/>
					)}
				</section>
			)}
		</div>
	);
}

export function GuestDetails({
	close,
	...access
}: Access & { close: () => void }) {
	const { page, result, error, retry } = useGuestPage<Details>(access);
	const [expanded, toggle] = useState<number>();
	const [gallery, view] = useState<Gallery>();
	return (
		<>
			<Dialog
				title={
					result?.state === "active"
						? t("Задача № {id}", { id: access.workId })
						: t("Чек № {id}", { id: access.workId })
				}
				close={close}
			>
				<div className="guest-details details">
					{!result ? (
						<RequestState error={error} retry={retry} />
					) : (
						<>
							<div className="guest-overview">
								<h3>{result.title}</h3>
								<div className="hint">
									{fullDate(result.work_date)}
									{result.minutes > 0 && ` · ${duration(result.minutes)}`}
								</div>
								<small>
									<LockKeyhole size={14} />
									{t("Только просмотр")}
								</small>
							</div>
							<PortalDispute {...access} info={result} refresh={retry} />
							{result.tasks.total > 0 && (
								<section>
									<h3>
										{t("Задачи в чеке")} · {result.tasks.total}
									</h3>
									{result.tasks.items.map((task) => {
										const open = expanded === task.id;
										return (
											<div className="guest-task" key={task.id}>
												<button
													type="button"
													className="guest-task-toggle"
													aria-expanded={open}
													aria-label={task.title}
													onClick={() => toggle(open ? undefined : task.id)}
												>
													<span>
														{task.title}
														<small>
															{fullDate(task.work_date)}
															{task.minutes !== null &&
																` · ${duration(task.minutes)}`}
														</small>
													</span>
													<ChevronDown size={18} />
												</button>
												{open && (
													<Materials
														access={access}
														taskId={task.id}
														attachments={result.attachments}
														view={view}
													/>
												)}
											</div>
										);
									})}
									<Pager
										data={result.tasks}
										onPage={(offset) => {
											toggle(undefined);
											page(offset);
										}}
									/>
								</section>
							)}
							<section>
								<h3>{t("Ко всему чеку")}</h3>
								<Materials
									access={access}
									taskId={null}
									attachments={result.attachments}
									note={result.note}
									view={view}
								/>
							</section>
						</>
					)}
				</div>
			</Dialog>
			{gallery && (
				<Viewer
					access={access}
					initial={gallery}
					close={() => view(undefined)}
				/>
			)}
		</>
	);
}
