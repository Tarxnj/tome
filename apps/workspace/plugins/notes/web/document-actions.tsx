import type { ReactNode } from "react";
import { documentAgent, trySchema, type DocumentSummary, type NoteChange } from "@tome/shared";
import { useLabels } from "@/lib/language";
import { Button } from "@/components/ui/primitives";
import { DocumentTitle } from "./document-list";

type Owner = { id: string; revision: number; document: string };
export type DocumentMenu = "actions" | "rename" | undefined;

export function DocumentActions({
	owner,
	menu,
	open,
	disabled,
	title,
	change,
	version,
	board,
	children,
}: {
	owner: Owner;
	menu: DocumentMenu;
	open: (menu: DocumentMenu) => void;
	disabled: boolean;
	title: string;
	version: number | undefined;
	change: (input: NoteChange) => Promise<void>;
	board?: boolean;
	children?: ReactNode;
}) {
	const t = useLabels();
	if (!menu) return null;
	if (menu === "rename")
		return (
			<div className="pt-2">
				<DocumentTitle
					initial={title}
					board={!!board}
					disabled={disabled}
					cancel={() => open(undefined)}
					submit={(next) => {
						void change({ ...owner, action: "rename-document", title: next });
						open(undefined);
					}}
				/>
			</div>
		);
	return (
		<div className="flex flex-wrap items-center justify-end gap-1 pt-2">
			{children}
			<Button size="sm" variant="ghost" disabled={disabled} onClick={() => open("rename")}>
				{board ? t("Rename board") : t("Rename document")}
			</Button>
			<Button
				size="sm"
				variant="ghost"
				className="text-destructive"
				disabled={disabled}
				onClick={() => {
					if (version !== undefined && window.confirm(t("Delete “{title}” for everyone?", { title })))
						void change({ ...owner, action: "remove-document", version });
				}}
			>
				{board ? t("Delete board") : t("Delete document")}
			</Button>
		</div>
	);
}

export function AgentAccess({
	value,
	disabled,
	select,
	board,
}: {
	value: DocumentSummary["agent"] | undefined;
	disabled: boolean;
	select: (value: DocumentSummary["agent"]) => void;
	board?: boolean;
}) {
	const t = useLabels();
	return (
		<label className="flex items-center gap-1">
			tome
			<select
				aria-label={t("Agent access")}
				value={value}
				disabled={disabled}
				className="min-h-8 cursor-pointer rounded-md border border-border bg-background px-1.5 text-foreground"
				title={
					board
						? t(
								"People who can steer this chat can ask tome to use the board. Drawings may reach the model provider.",
							)
						: t(
								"People who can steer the agent may ask it to use this text. Content may be sent to its AI provider.",
							)
				}
				onChange={(e) => {
					const next = trySchema(documentAgent, e.target.value).data;
					if (next && next !== value) select(next);
				}}
			>
				<option value="none">{t("No access")}</option>
				<option value="read">{t("Can read")}</option>
				<option value="edit">{t("Can edit")}</option>
				<option value="helpers-read">{t("Read with subagents")}</option>
				<option value="helpers-edit">{t("Edit with subagents")}</option>
			</select>
		</label>
	);
}
