import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";

export function ReasoningSummary({ summary, active, live }: { summary: string; active?: boolean; live?: boolean }) {
	const [seconds, setSeconds] = useState(0);
	useEffect(() => {
		if (!active) return;
		const start = performance.now();
		setSeconds(0);
		const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
		return () => clearInterval(timer);
	}, [active]);

	const hasSummary = Boolean(summary.trim());
	const status = active && (
		<span className="inline-flex items-center gap-2 text-[13px] font-medium">
			<span className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" aria-hidden="true" />
			<span role="status" className="tool-line-running text-foreground">
				Thinking…
			</span>
			{seconds > 0 && (
				<span className="font-normal tabular-nums text-muted-foreground" aria-hidden="true">
					{seconds}s
				</span>
			)}
			{!hasSummary && seconds >= 5 && <span className="font-normal text-muted-foreground">Waiting for summary</span>}
		</span>
	);
	if (!hasSummary) return status;
	return (
		<details className="tool-line min-w-0 text-muted-foreground" open={live}>
			<summary className="flex w-fit max-w-full cursor-pointer list-none items-center gap-2 rounded-md py-1 text-[13px] select-none hover:text-foreground">
				{status || <span className="font-medium">Reasoning summary</span>}
				<HugeiconsIcon
					icon={ArrowRight01Icon}
					size={13}
					className="tool-line-chevron shrink-0 transition-transform motion-reduce:transition-none"
				/>
			</summary>
			<div className="mt-1 ml-1.5 border-l-2 border-primary/40 pl-3 text-sm leading-relaxed whitespace-pre-wrap text-foreground/80 [overflow-wrap:anywhere]">
				{summary}
			</div>
		</details>
	);
}
