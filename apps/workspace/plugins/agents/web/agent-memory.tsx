import { useLabels } from "@/lib/language";
import { AgentMemorySchema } from "@tome/shared";
import type { AgentMemory } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { requestJson, requestData } from "@/lib/http-client";
import { Modal, Button, Textarea } from "@/components/ui/primitives";

export function AgentMemoryDialog({ agentId, close }: { agentId: string; close: () => void }) {
	const t = useLabels();

	const fieldId = useId();
	const path = `/api/agents/${encodeURIComponent(agentId)}/memory`;
	const { data, error } = useQuery({
		queryKey: ["agent-memory", agentId],
		queryFn: ({ signal }) => requestData(AgentMemorySchema, path, { signal, cache: "no-store" }),
		retry: false,
		gcTime: 0,
		staleTime: Infinity,
	});
	const [draft, setDraft] = useState<AgentMemory>();
	const [saving, save] = useState(false);
	const [failure, fail] = useState("");
	const value = draft?.text ?? data?.text ?? "";
	const conflict = draft && data && draft.revision !== data.revision;
	function edit(text: string) {
		const original = draft ?? data;
		if (original) setDraft({ text, revision: original.revision });
	}
	async function submit() {
		if (!draft || conflict || saving) return;
		save(true);
		fail("");
		try {
			await requestJson(path, { method: "PUT", body: JSON.stringify(draft) });
			close();
		} catch (err) {
			fail(err instanceof Error ? err.message : t("Could not save memory."));
			save(false);
		}
	}
	return (
		<Modal
			title={t("Memory")}
			description={t(
				"Save preferences for this agent’s personal chats. tome includes them in requests to your model. Leave out passwords and private keys.",
			)}
			open
			onOpenChange={(open) => {
				if (!open && !saving) close();
			}}
		>
			{error && !data ? (
				<p role="alert">{error.message}</p>
			) : !data ? (
				<p className="text-sm">{t("Loading memory…")}</p>
			) : (
				<div className="space-y-4">
					<label htmlFor={fieldId} className="block text-sm">
						{t("Saved preferences")}
						<Textarea
							id={fieldId}
							className="mt-2"
							value={value}
							rows={6}
							maxLength={2048}
							disabled={saving}
							onChange={(e) => edit(e.target.value)}
							placeholder={t("Use Canadian spelling and show prices in CAD.")}
						/>
					</label>
					<p className="text-xs text-muted-foreground">
						{t(
							"Clear and save to forget these preferences for future requests. Existing chats and backups keep their history.",
						)}
					</p>
					{(conflict || failure) && (
						<p role="alert" className="text-sm text-destructive">
							{conflict ? t("Memory changed on another device. Copy your draft, then reopen Memory.") : failure}
						</p>
					)}
					<div className="flex flex-wrap items-center gap-2">
						<Button className="mr-auto" variant="ghost" disabled={saving || !value} onClick={() => edit("")}>
							{t("Clear text")}
						</Button>
						<Button variant="outline" disabled={saving} onClick={close}>
							{t("Cancel")}
						</Button>
						<Button disabled={saving || conflict || value.trim() === data.text} onClick={() => void submit()}>
							{saving ? t("Saving…") : t("Save memory")}
						</Button>
					</div>
				</div>
			)}
		</Modal>
	);
}
