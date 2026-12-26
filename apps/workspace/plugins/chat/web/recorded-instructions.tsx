import { useLabels } from "@/lib/language";
import { RecordedInstructionsSchema } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";

function Snapshot({ channelId }: { channelId: string }) {
	const t = useLabels();

	const query = useQuery({
		queryKey: ["usage", channelId, "instructions"],
		queryFn: ({ signal }) =>
			requestData(RecordedInstructionsSchema, `/api/channels/${encodeURIComponent(channelId)}/instructions`, {
				signal,
			}),
		gcTime: 0,
		retry: false,
	});
	if (query.isError)
		return (
			<div className="mt-2 flex items-center justify-between gap-2" role="alert">
				{t("Instructions unavailable.")}
				<Button size="sm" variant="outline" onClick={() => void query.refetch()}>
					{t("Retry")}
				</Button>
			</div>
		);
	if (!query.data)
		return (
			<p role="status" className="mt-2">
				{t("Loading instructions…")}
			</p>
		);
	const { prompt, toolMenu } = query.data;
	return (
		<div className="mt-2 space-y-3 text-xs">
			<p className="text-muted-foreground">
				{t("From this chat’s saved context. Check for personal details and project text before sharing.")}
			</p>
			<div className="flex items-center justify-between gap-2">
				<span className="font-medium">{t("System instructions")}</span>
				{prompt && <CopyButton text={prompt} label={t("Copy instructions")} />}
			</div>
			<textarea
				aria-label={t("Recorded system instructions")}
				readOnly
				rows={prompt ? 10 : 1}
				value={prompt || t("No system instructions recorded.")}
				className="block max-h-[min(32dvh,20rem)] w-full resize-y overflow-auto rounded-lg bg-background/70 p-3 font-mono leading-5"
			/>
			<div className="font-medium">{t("Tool access")}</div>
			<p className="whitespace-pre-line leading-5 text-muted-foreground [overflow-wrap:anywhere]">
				{toolMenu || t("No tools recorded.")}
			</p>
		</div>
	);
}

export function RecordedInstructions({ channelId }: { channelId: string }) {
	const t = useLabels();

	const [open, setOpen] = useState(false);
	return (
		<details
			onToggle={(event) => setOpen(event.currentTarget.open)}
			className="mt-2 rounded-xl bg-secondary/60 px-4 py-3 text-sm"
		>
			<summary className="cursor-pointer font-medium">
				<span>{t("Agent instructions")}</span>
				<span className="float-right text-xs font-normal text-muted-foreground">{t("Private")}</span>
			</summary>
			{open && <Snapshot channelId={channelId} />}
		</details>
	);
}
