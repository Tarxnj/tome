import { useLabels } from "@/lib/language";
import type { UseQueryResult } from "@tanstack/react-query";
import { ResponseError } from "@tome/spine/client";
import { Button } from "./ui/primitives";

type PageRequestProps = {
	subject: "agent" | "conversation";
	query: Pick<UseQueryResult, "error" | "isPaused" | "refetch">;
	home: () => void;
};

export function PageRequest({ subject, query, home }: PageRequestProps) {
	const t = useLabels();

	const { error, isPaused } = query;
	const missing = error instanceof ResponseError && error.status === 404;
	const title = isPaused
		? t("Waiting for connection")
		: missing
			? subject === "agent"
				? t("Agent not found")
				: t("Conversation not found")
			: error
				? t(subject === "agent" ? "Could not load agent" : "Could not load conversation")
				: t(subject === "agent" ? "Loading agent…" : "Loading conversation…");
	const hint = isPaused
		? t(
				subject === "agent"
					? "This agent will open when you’re back online."
					: "This conversation will open when you’re back online.",
			)
		: missing
			? t(subject === "agent" ? "This agent may have been removed." : "This conversation may have been removed.")
			: error?.message;
	return (
		<div className="flex h-full flex-col items-center justify-center gap-4 px-6 py-10 text-center">
			<div role={error && !isPaused ? "alert" : "status"} className="max-w-sm space-y-1">
				<p className="text-base font-medium text-foreground">{title}</p>
				{hint && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{hint}</p>}
			</div>
			{(isPaused || error) && (
				<div className="flex items-center gap-2">
					{error && !missing && !isPaused && (
						<Button onClick={() => void query.refetch()} variant="outline">
							{t("Retry")}
						</Button>
					)}
					<Button onClick={home} variant="ghost">
						{t("Back to home")}
					</Button>
				</div>
			)}
		</div>
	);
}
