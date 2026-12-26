import { useLabels } from "@/lib/language";
import { ChatHandoffSchema } from "@tome/shared";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { A2aPeerConfig, RemoteTaskRequest } from "@tome/shared";
import { api } from "@/lib/workspace-api";
import { requestData } from "@/lib/http-client";
import { Button } from "@/components/ui/primitives";

export function CopyChat({
	peer,
	send,
	busy,
	back,
}: {
	peer: A2aPeerConfig;
	send: (input: RemoteTaskRequest) => Promise<void>;
	busy: boolean;
	back: () => void;
}) {
	const t = useLabels();

	const [id, setId] = useState("");
	const agents = peer.skills.filter((s) => !s.id.startsWith("skill:"));
	const [agentId, setAgent] = useState(agents.length === 1 && agents[0] ? agents[0].id : "");
	const chats = useQuery({ queryKey: ["handoff-chats"], queryFn: api.listChannels, gcTime: 0 });
	const review = useQuery({
		queryKey: ["handoff", id],
		enabled: !!id,
		retry: false,
		gcTime: 0,
		refetchOnWindowFocus: false,
		queryFn: ({ signal }) =>
			requestData(ChatHandoffSchema, `/api/channels/${encodeURIComponent(id)}/handoff`, { signal }),
	});
	const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
	return (
		<section className="space-y-3">
			<h3 className="font-medium">
				{t("Copy an idle chat to")} {peer.name}
			</h3>
			<select
				aria-label={t("Source chat")}
				className={field}
				disabled={busy}
				value={id}
				onChange={(e) => setId(e.target.value)}
			>
				<option value="">{t("Choose a chat")}</option>
				{chats.data
					?.filter((c) => c.startedBy === "user")
					.map((c) => (
						<option key={c.id} disabled={c.busy || c.waitingApproval} value={c.id}>
							{c.summary || c.opening || c.name}
						</option>
					))}
			</select>
			{agents.length > 1 && (
				<select
					className={field}
					aria-label={t("Receiving agent")}
					disabled={busy}
					value={agentId}
					onChange={(e) => setAgent(e.target.value)}
				>
					<option value="">{t("Choose an agent")}</option>
					{agents.map((agent) => (
						<option key={agent.id} value={agent.id}>
							{agent.name}
						</option>
					))}
				</select>
			)}
			<p className="text-xs text-muted-foreground">
				{t(
					"Requires tome on the receiving host. Review the text from the latest 500 records. Check it for private information. Files stay here. The copy waits for you to send a new message.",
				)}
			</p>
			{review.data && (
				<section
					aria-label={t("Chat text to copy")}
					className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-sm"
				>
					{review.data.text}
				</section>
			)}
			{(review.error || chats.error) && <p role="alert">{(review.error || chats.error)?.message}</p>}
			<div className="flex flex-wrap justify-between gap-2">
				<Button variant="ghost" disabled={busy} onClick={back}>
					{t("Back")}
				</Button>
				<Button
					disabled={busy || !review.data || review.isFetching || review.isError || (agents.length > 1 && !agentId)}
					onClick={() => {
						if (review.data)
							void send({
								action: "copy",
								channelId: id,
								digest: review.data.digest,
								...(agentId ? { agentId } : {}),
							});
					}}
				>
					{t("Send reviewed text")}
				</Button>
			</div>
		</section>
	);
}
