import { useLabels } from "@/lib/language";
import type { NoteGroup, NoteChange } from "@tome/shared";
import { CanvasIcon, File02Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Button, Input } from "@/components/ui/primitives";

export const documentPermissions = {
	"helpers-read": "tome and subagents can read",
	"helpers-edit": "tome and subagents can edit",
	read: "tome can read",
	edit: "tome can edit",
} as const;

export function DocumentTitle({
	initial = "",
	board = false,
	shared,
	disabled,
	cancel,
	submit,
}: {
	initial?: string;
	board?: boolean;
	shared?: boolean;
	disabled: boolean;
	cancel: () => void;
	submit: (title: string) => void;
}) {
	const t = useLabels();

	const [title, setTitle] = useState(initial);
	return (
		<form
			className="space-y-2"
			onSubmit={(e) => {
				e.preventDefault();
				if (!title.trim() || disabled) return;
				submit(title.trim());
			}}
		>
			<Input
				aria-label={board ? t("Board title") : t("Document title")}
				placeholder={board ? t("Board title") : t("Document title")}
				value={title}
				onChange={(e) => setTitle(e.target.value)}
				maxLength={96}
				required
			/>
			{!initial && (
				<p className="text-xs text-muted-foreground">
					{shared
						? board
							? t("Everyone who can see this group can see the board.")
							: t("Everyone who can see this group can see the document.")
						: t("Private to you until you share it.")}
				</p>
			)}
			<div className="flex gap-2 justify-end">
				<Button type="button" size="sm" variant="ghost" onClick={cancel}>
					{t("Cancel")}
				</Button>
				<Button type="submit" size="sm" disabled={disabled || !title.trim() || title.trim() === initial}>
					{initial ? t("Save title") : board ? t("Create board") : t("Create document")}
				</Button>
			</div>
		</form>
	);
}

export function DocumentList({
	group,
	guest,
	disabled,
	choose,
	change,
}: {
	group: NoteGroup | undefined;
	guest: boolean;
	disabled: boolean;
	choose: (id: string) => void;
	change: (input: NoteChange) => Promise<void>;
}) {
	const t = useLabels();

	const [creating, setCreating] = useState<"document" | "board">();
	const items = group?.documents ?? [];
	if (guest && !items.length) return null;
	return (
		<section aria-label={t("Documents and boards")} className="mb-3 space-y-2">
			<div className="flex flex-wrap items-center justify-between gap-1">
				<h3 className="text-xs font-medium text-muted-foreground">{t("Documents and boards")}</h3>
				{!guest && !creating && (
					<div className="ms-auto flex flex-wrap items-center gap-1">
						<Button size="sm" variant="ghost" disabled={disabled} onClick={() => setCreating("document")}>
							<HugeiconsIcon icon={PlusSignIcon} size={14} aria-hidden="true" />
							{t("New document")}
						</Button>
						<Button size="sm" variant="ghost" disabled={disabled} onClick={() => setCreating("board")}>
							<HugeiconsIcon icon={CanvasIcon} size={15} aria-hidden="true" />
							{t("New board")}
						</Button>
					</div>
				)}
			</div>
			{creating && (
				<DocumentTitle
					board={creating === "board"}
					disabled={disabled}
					shared={!!group && group.access !== "private"}
					cancel={() => setCreating(undefined)}
					submit={(title) =>
						void change({
							action: "new-document",
							...(creating === "board" && { kind: "board" }),
							title,
							...(group && { group: { id: group.id, revision: group.revision } }),
						})
					}
				/>
			)}
			{items.map((d) => (
				<button
					key={d.id}
					type="button"
					aria-label={t("Open {title}", { title: d.title })}
					className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-start text-sm hover:bg-accent"
					disabled={disabled}
					onClick={() => choose(d.id)}
				>
					<HugeiconsIcon
						icon={d.kind === "board" ? CanvasIcon : File02Icon}
						size={15}
						className="shrink-0 text-muted-foreground"
						aria-hidden="true"
					/>
					<span className="min-w-0 flex-1 truncate">{d.title}</span>
					{d.agent !== "none" && (
						<span className="max-w-[55%] text-end text-xs text-muted-foreground">
							{t(documentPermissions[d.agent])}
						</span>
					)}
				</button>
			))}
		</section>
	);
}
