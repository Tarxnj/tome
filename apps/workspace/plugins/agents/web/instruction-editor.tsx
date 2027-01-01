import { useId, useRef, useState } from "react";
import { InstructionFilesSchema, readSchema, type Agent } from "@tome/shared";
import { Textarea } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";

type Scope = NonNullable<Agent["instructionFiles"]>;

export function InstructionEditor({
	project,
	parents,
	files,
	scope,
	text,
	change,
	setScope,
}: {
	project: boolean;
	parents: boolean;
	files: boolean;
	scope: Scope;
	text: string;
	change: (text: string) => void;
	setScope: (value: Scope) => void;
}) {
	const t = useLabels();
	const id = useId();
	const input = useRef<HTMLTextAreaElement>(null);
	const [error, setError] = useState(false);
	async function append(file: File) {
		try {
			if (file.size > 8192) throw new Error();
			const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()).trim();
			const field = input.current;
			if (!field) return;
			const next = [field.value, content].filter(Boolean).join("\n\n");
			if (!content || content.includes("\0") || next.length > 12_000) throw new Error();
			change(next);
			setError(false);
			field.focus();
		} catch {
			setError(true);
		}
	}
	return (
		<div className="space-y-1.5">
			<div className="flex flex-wrap justify-between gap-2 text-xs font-medium">
				<label htmlFor={id}>{project ? t("Project instructions") : t("System instructions")}</label>
				<label className="relative cursor-pointer rounded text-muted-foreground hover:text-foreground focus-within:ring-2 focus-within:ring-ring">
					{t("Add from file")}
					<input
						type="file"
						className="sr-only"
						accept=".md,.txt,text/plain,text/markdown"
						onChange={(e) => {
							const file = e.target.files?.[0];
							e.target.value = "";
							if (file) void append(file);
						}}
					/>
				</label>
			</div>
			<Textarea
				id={id}
				ref={input}
				rows={4}
				maxLength={12000}
				value={text}
				onChange={(e) => change(e.target.value)}
			/>
			{error && (
				<p role="alert" className="text-xs text-destructive">
					{t("Use UTF-8 text up to 8 KiB and keep the total within 12,000 characters.")}
				</p>
			)}
			{files && (
				<>
					<label className="flex flex-wrap gap-2 items-center justify-between text-xs font-medium">
						{t("Instruction files")}
						<select
							className="min-h-9 max-w-full cursor-pointer rounded-lg border border-border bg-background px-2 focus-visible:outline-ring"
							value={scope}
							onChange={(event) => setScope(readSchema(InstructionFilesSchema, event.target.value))}
						>
							<option value="off">{t("Off")}</option>
							<option value="root">{t("Workspace root only")}</option>
							<option value="workspace">{t("Workspace and subfolders")}</option>
							{(parents || scope === "parents") && (
								<option value="parents">{t("Include parent projects")}</option>
							)}
						</select>
					</label>
					{scope === "parents" && (
						<p className="text-xs text-muted-foreground">
							{t("In private chats, also read AGENTS.md from linked parent projects that contain this folder.")}
						</p>
					)}
				</>
			)}
		</div>
	);
}
