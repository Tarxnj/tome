import { useLabels } from "@/lib/language";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { TranscriptMessage } from "@tome/shared";
import { type ReactNode, useState } from "react";
import { showResult } from "../../tools/web/tool-steps";
import { elapsed } from "./reasoning-summary";

function TurnActivity({
	duration,
	count,
	compact,
	children,
}: {
	duration: number;
	count: number;
	compact: boolean;
	children: ReactNode;
}) {
	const t = useLabels();

	const [expanded, setExpanded] = useState(!compact);
	return (
		<div className="space-y-1">
			{expanded && <div className="space-y-2.5">{children}</div>}
			<button
				type="button"
				aria-expanded={expanded}
				title={t("Time from the first tool request to the saved reply, including waits")}
				onClick={() => setExpanded(!expanded)}
				className="flex min-h-8 w-full cursor-pointer items-center gap-1.5 text-start text-[13px] text-muted-foreground hover:text-foreground max-md:min-h-10"
			>
				<span>
					{t("Worked for {time}", {
						time: duration < 1000 ? t("less than a second") : elapsed(Math.floor(duration / 1000), t),
					})}{" "}
					· {count === 1 ? t("1 step") : t("{count} steps", { count })}
				</span>
				<HugeiconsIcon icon={ArrowRight01Icon} size={13} className={expanded ? "rotate-90" : "rtl:-scale-x-100"} />
				<span className="ms-1 h-px flex-1 bg-border" />
			</button>
		</div>
	);
}

// Fold only consecutive, successful tool messages followed by a saved answer.
// An actionable item, an error or a new user turn always stays in the transcript.
export function renderHistory(
	messages: readonly TranscriptMessage[],
	start: number,
	compact: boolean,
	render: (message: TranscriptMessage, index: number) => ReactNode,
) {
	const rows: ReactNode[] = [];
	let steps: ReactNode[] = [];
	let count = 0;
	let first: TranscriptMessage | undefined;
	for (let index = start; index < messages.length; index++) {
		const message = messages[index];
		if (!message) continue;
		const assistant = message.role === "assistant" && !message.isCompaction && !message.errorMessage;
		const calls = message.toolCalls;
		const row = render(message, index);
		if (
			assistant &&
			!message.content &&
			calls?.length &&
			calls.every((call) => call.status === "done" && !call.isError && !showResult(call))
		) {
			first ??= message;
			steps.push(row);
			count += calls.length;
			continue;
		}
		if (first) {
			const duration = Date.parse(message.createdAt) - Date.parse(first.createdAt);
			if ((compact || steps.length > 1) && assistant && message.content && !calls?.length && duration >= 0) {
				rows.push(
					<TurnActivity key={first.id} duration={duration} count={count} compact={compact}>
						{steps}
					</TurnActivity>,
				);
			} else rows.push(...steps);
			steps = [];
			count = 0;
			first = undefined;
		}
		rows.push(row);
	}
	return rows.concat(steps);
}
