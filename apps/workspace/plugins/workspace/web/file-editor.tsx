import { ResponseError } from "@tome/kit/client";
import { shortcutDefinition } from "@tome/shared";
import { useShortcuts } from "@/lib/use-shortcuts";
import { useLabels } from "@/lib/language";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/workspace-api";
import { Button, Modal } from "@/components/ui/primitives";

interface FileEdit {
	machine: string | undefined;
	version: string;
	original: string;
	text: string;
}

export function FileEditor({
	onSaved,
	agentId,
	channelId,
	path,
	machine,
	version,
	content,
}: {
	onSaved: () => void;
	agentId: string;
	channelId: string;
	path: string;
	machine: string | undefined;
	version: string | undefined;
	content: string;
}) {
	const t = useLabels();
	const shortcuts = useShortcuts();

	const [draft, setDraft] = useState<FileEdit | null>(null);
	const cache = useQueryClient();
	const save = useMutation({
		retry: false,
		networkMode: "always",
		mutationFn: ({ version, original, text }: FileEdit) => {
			const crlf = original.includes("\r\n") && !/(^|[^\r])\n/.test(original);
			return api.saveWorkspaceFile(agentId, path, channelId, version, crlf ? text.replace(/\r?\n/g, "\r\n") : text);
		},
		onSuccess: async () => {
			onSaved();
			await Promise.all(
				["workspace-file", "workspace-files", "repository"].map((key) =>
					cache.invalidateQueries({
						queryKey: [key, agentId],
					}),
				),
			);
			setDraft(null);
		},
	});
	const unconfirmed =
		draft?.machine && save.error && (!(save.error instanceof ResponseError) || save.error.status >= 500);
	const dirty = draft && draft.text !== draft.original;
	function close() {
		if (!save.isPending && (!dirty || window.confirm(t("Discard your unsaved changes?")))) setDraft(null);
	}
	return (
		<>
			{version && (
				<Button
					className="max-md:min-h-11"
					size="sm"
					variant="ghost"
					onClick={() => {
						save.reset();
						setDraft({ version, original: content, text: content, machine });
					}}
				>
					{t("Edit file")}
				</Button>
			)}
			<Modal
				maxWidth="max-w-4xl"
				title={t("Edit file")}
				description={draft?.machine ? `${draft.machine} · ${path}` : path}
				open={Boolean(draft)}
				onOpenChange={(open) => {
					if (!open) close();
				}}
			>
				{draft && (
					<>
						<textarea
							aria-label={t("File text")}
							spellCheck={false}
							className="block h-[50vh] w-full resize-y rounded-lg border border-border bg-background p-3 font-mono text-sm leading-relaxed [tab-size:2] outline-ring"
							wrap="off"
							readOnly={save.isPending}
							value={draft.text}
							onChange={(e) => setDraft({ ...draft, text: e.target.value })}
							onKeyDown={(e) => {
								if (shortcuts.matches("saveFile", e.nativeEvent)) {
									e.preventDefault();
									if (dirty && !save.isPending) save.mutate(draft);
								}
							}}
						/>
						{save.error && (
							<p role="alert" className="mt-2 text-sm text-destructive">
								{unconfirmed
									? t("Could not confirm the remote save. Check the file before retrying.")
									: save.error.message}
							</p>
						)}
						<div className="mt-3 flex items-center justify-end gap-2">
							<span className="me-auto text-xs text-muted-foreground">
								UTF-8 · {draft.text.split("\n").length} {t("lines")}
							</span>
							<Button variant="ghost" onClick={close}>
								{t("Cancel")}
							</Button>
							<Button
								aria-keyshortcuts={shortcuts.aria("saveFile")}
								disabled={!dirty || save.isPending}
								onClick={() => save.mutate(draft)}
							>
								{t(shortcutDefinition("saveFile").label)}
							</Button>
						</div>
					</>
				)}
			</Modal>
		</>
	);
}
