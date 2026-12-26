import { ChevronDown, MessageSquarePlus, Pencil, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Attachments, useAttachments } from "./attachments";
import {
	duration,
	fullDate,
	type List,
	Loading,
	Pager,
	useMutation,
	useQuery,
	useStore,
	type Work,
} from "./core";
import { locale, translator } from "./i18n";
import { t as workText } from "./workMessages";
import "./workTasks.css";

const t = translator({
	"Задачи в чеке": ["Sarcini pe factură", "Tasks in this charge"],
	"Добавить задачу": ["Adăugați o sarcină", "Add task"],
	"Название задачи": ["Denumirea sarcinii", "Task title"],
	"Сохранить задачу": ["Salvați sarcina", "Save task"],
	Переименовать: ["Redenumiți", "Rename"],
	"Отдельные задачи не меняют время и сумму чека.": [
		"Sarcinile individuale nu modifică timpul și suma facturii.",
		"Separate tasks do not change the time or amount of this charge.",
	],
	"По ссылке с доступом к деталям видны все задачи, комментарии и вложения чека.":
		[
			"Cu acces la detalii, destinatarii linkului văd sarcinile, toate comentariile și fișierele facturii.",
			"Anyone with a link that allows details can see the tasks, all comments and attachments for this charge.",
		],
	"Ко всему чеку": ["Pentru întreaga factură", "Entire charge"],
	Комментарии: ["Comentarii", "Comments"],
	"Добавить комментарий": ["Adăugați un comentariu", "Add comment"],
	"Новый комментарий": ["Comentariu nou", "New comment"],
	"Сохранить комментарий": ["Salvați comentariul", "Save comment"],
	"Из пакета": ["Din pachet", "From package"],
	"Нет отдельных задач": ["Nu există sarcini separate", "No separate tasks"],
});

interface Task {
	id: number;
	entry_id: number | null;
	title: string;
	work_date: string;
	minutes: number | null;
	version: number;
}

interface Comment {
	id: number;
	message: string;
	created: number;
}

type EditAction =
	{ type: "task"; item?: Task } | { type: "comment"; taskId: number | null };

function Editor({
	workId,
	action,
	close,
}: {
	workId: number;
	action: EditAction;
	close: (savedId?: number) => void;
}) {
	const { busy, error, run } = useMutation();
	const { refresh } = useStore();
	const [value, setValue] = useState(
		action.type === "task" ? (action.item?.title ?? "") : "",
	);
	const form = useRef<HTMLFormElement>(null);
	useEffect(() => {
		form.current?.querySelector<HTMLElement>("input, textarea")?.focus();
	}, []);
	const clean = value.trim();
	const unchanged = action.type === "task" && clean === action.item?.title;
	function submit() {
		if (!clean || unchanged) return;
		void run(async (save) => {
			const result =
				action.type === "comment"
					? await save<Comment>("add_work_comment", {
							work_id: workId,
							task_id: action.taskId,
							message: clean,
						})
					: await save<Task>("save_work_task", {
							work_id: workId,
							id: action.item?.id,
							version: action.item?.version,
							title: clean,
						});
			close(result.id);
			refresh();
		});
	}
	return (
		<form
			ref={form}
			className="work-task-editor"
			onSubmit={(event) => {
				event.preventDefault();
				submit();
			}}
		>
			{action.type === "comment" ? (
				<textarea
					aria-label={t("Новый комментарий")}
					placeholder={t("Новый комментарий")}
					value={value}
					onChange={(event) => setValue(event.target.value)}
					rows={3}
					maxLength={2000}
					required
					disabled={busy}
				/>
			) : (
				<>
					<input
						aria-label={t("Название задачи")}
						placeholder={t("Название задачи")}
						value={value}
						onChange={(event) => setValue(event.target.value)}
						maxLength={160}
						required
						disabled={busy}
					/>
					{!action.item && (
						<small>{t("Отдельные задачи не меняют время и сумму чека.")}</small>
					)}
				</>
			)}
			{error && (
				<p role="alert" className="error">
					{error}
				</p>
			)}
			<div className="work-task-actions">
				<button
					type="button"
					disabled={busy}
					className="link"
					onClick={() => close()}
				>
					{workText("Отмена")}
				</button>
				<button
					className="primary"
					type="submit"
					disabled={busy || !clean || unchanged}
				>
					{busy
						? workText("Сохранение…")
						: action.type === "comment"
							? t("Сохранить комментарий")
							: t("Сохранить задачу")}
				</button>
			</div>
		</form>
	);
}

function Discussion({
	work,
	taskId,
	files,
}: {
	work: Work;
	taskId: number | null;
	files: ReturnType<typeof useAttachments>;
}) {
	const { can } = useStore();
	const editable = can("works.write") && work.state !== "void";
	const [offset, page] = useState(0);
	const [adding, setAdding] = useState(false);
	const action = useRef<HTMLButtonElement>(null);
	const { result, error } = useQuery<List<Comment>>("list_work_comments", {
		work_id: work.id,
		task_id: taskId,
		limit: 5,
		offset,
	});
	const note = taskId === null ? work.note : "";
	return (
		<>
			<div className="work-task-heading">
				<h3>{taskId === null ? t("Ко всему чеку") : t("Комментарии")}</h3>
				{editable && (
					<button
						ref={action}
						type="button"
						className="link"
						aria-expanded={adding}
						onClick={() => setAdding(!adding)}
					>
						<MessageSquarePlus size={16} />
						{t("Добавить комментарий")}
					</button>
				)}
			</div>
			{note && <p className="note">{note}</p>}
			{editable && adding && (
				<Editor
					workId={work.id}
					action={{ type: "comment", taskId }}
					close={(savedId) => {
						if (savedId) page(0);
						setAdding(false);
						action.current?.focus();
					}}
				/>
			)}
			{!result ? (
				<Loading error={error} />
			) : (
				<>
					{result.items.map((item) => (
						<div className="work-comment" key={item.id}>
							<small>
								{new Date(item.created * 1000).toLocaleString(locale, {
									dateStyle: "medium",
									timeStyle: "short",
								})}
							</small>
							<p>{item.message}</p>
						</div>
					))}
					<Pager data={result} onPage={page} />
				</>
			)}
			{can("attachments.read") && (
				<Attachments work={work} files={files} taskId={taskId} />
			)}
		</>
	);
}

function TaskRow({
	item,
	work,
	files,
	expanded,
	toggle,
}: {
	item: Task;
	work: Work;
	files: ReturnType<typeof useAttachments>;
	expanded: boolean;
	toggle: () => void;
}) {
	const { can } = useStore();
	// Keep the version from the start of the edit, even after a background refresh.
	const [renaming, rename] = useState<Task>();
	const manual = item.entry_id === null;
	const editable = manual && work.state !== "void" && can("works.write");
	const opener = useRef<HTMLButtonElement>(null);
	return (
		<section className="work-task">
			<button
				ref={opener}
				type="button"
				className="work-task-toggle"
				aria-expanded={expanded}
				onClick={toggle}
			>
				<span>
					<strong>{item.title}</strong>
					{!manual && (
						<small>
							{t("Из пакета")} · {fullDate(item.work_date)} ·{" "}
							{duration(item.minutes ?? 0)}
						</small>
					)}
				</span>
				<ChevronDown size={17} />
			</button>
			{expanded && (
				<div className="work-task-body">
					{editable &&
						(renaming ? (
							<Editor
								workId={work.id}
								action={{ type: "task", item: renaming }}
								close={() => {
									rename(undefined);
									opener.current?.focus();
								}}
							/>
						) : (
							<button
								type="button"
								className="link"
								onClick={() => rename(item)}
							>
								<Pencil size={15} />
								{t("Переименовать")}
							</button>
						))}
					<Discussion work={work} files={files} taskId={item.id} />
				</div>
			)}
		</section>
	);
}

export function WorkTasks({ work }: { work: Work }) {
	const { can } = useStore();
	const [offset, page] = useState(0);
	const [opened, expand] = useState<number>();
	const [adding, create] = useState(false);
	const action = useRef<HTMLButtonElement>(null);
	const editable = can("works.write") && work.state !== "void";
	const { result, error } = useQuery<List<Task>>("list_work_tasks", {
		work_id: work.id,
		limit: 10,
		offset,
	});
	const files = useAttachments(work.id);
	return (
		<div className="work-tasks">
			<div className="work-task-heading">
				<h3>
					{t("Задачи в чеке")}
					{result && <small> · {result.total}</small>}
				</h3>
				{editable && (
					<button
						type="button"
						className="link"
						aria-expanded={adding}
						ref={action}
						onClick={() => create(!adding)}
					>
						<Plus size={16} />
						{t("Добавить задачу")}
					</button>
				)}
			</div>
			<p className="hint">
				{t(
					"По ссылке с доступом к деталям видны все задачи, комментарии и вложения чека.",
				)}
			</p>
			{editable && adding && (
				<Editor
					workId={work.id}
					action={{ type: "task" }}
					close={(savedId) => {
						if (savedId) {
							page(0);
							expand(savedId);
						}
						create(false);
						action.current?.focus();
					}}
				/>
			)}
			{!result ? (
				<Loading error={error} />
			) : (
				<>
					{!editable && !result.items.length && (
						<small>{t("Нет отдельных задач")}</small>
					)}
					{result.items.map((item) => (
						<TaskRow
							key={item.id}
							work={work}
							item={item}
							files={files}
							expanded={opened === item.id}
							toggle={() => expand(opened === item.id ? undefined : item.id)}
						/>
					))}
					<Pager
						data={result}
						onPage={(next) => {
							expand(undefined);
							page(next);
						}}
					/>
				</>
			)}
			<section className="work-general">
				<Discussion work={work} taskId={null} files={files} />
			</section>
		</div>
	);
}
