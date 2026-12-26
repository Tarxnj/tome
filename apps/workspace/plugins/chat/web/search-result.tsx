import { useLabels } from "@/lib/language";
import { useQuery } from "@tanstack/react-query";
import type { Agent } from "@tome/shared";
import { Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/extensions/workspace-context";
import { api } from "@/lib/workspace-api";

export function SearchResult({
	channelId,
	entryId,
	agent,
	compactSpacing,
	onLatest,
	onQuote,
}: {
	channelId: string;
	entryId: number;
	agent: Agent;
	compactSpacing: boolean;
	onLatest: () => void;
	onQuote?: (text: string) => void;
}) {
	const t = useLabels();

	const { Transcript } = useWorkspace();
	const history = useQuery({
		queryKey: ["history-match", channelId, entryId],
		queryFn: () => api.getEarlierMessages(channelId, entryId),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	// The history cursor is inclusive. If the entry disappeared, the preceding
	// message is still in the response. Never present it as a match.
	const page = history.data;
	const last = page?.messages.at(-1);
	const found = last && (last.id === `entry-${entryId}` || last.forkEntryId === entryId);
	return (
		<div className="flex flex-1 flex-col min-h-0">
			<div className="thread-width flex items-center justify-between gap-2 py-1 text-sm">
				<span role="status" className="text-muted-foreground">
					{found
						? t("Search result")
						: history.isError
							? t("Couldn’t load this message.")
							: history.isPending
								? t("Finding message…")
								: t("Message no longer available.")}
				</span>
				{history.isError && (
					<Button size="sm" variant="outline" onClick={() => void history.refetch()}>
						{t("Retry")}
					</Button>
				)}
				<Button size="sm" variant="ghost" onClick={onLatest}>
					{t("Jump to latest")}
				</Button>
			</div>
			{found && page && (
				<Transcript
					highlightLast
					messages={page.messages}
					agent={agent}
					compactSpacing={compactSpacing}
					pendingCount={0}
					streaming={{ active: false, runId: null, text: "", thinking: "", toolCalls: [] }}
					{...(onQuote && { onQuote })}
				/>
			)}
		</div>
	);
}
