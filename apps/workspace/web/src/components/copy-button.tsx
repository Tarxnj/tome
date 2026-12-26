import { useLabels } from "@/lib/language";
import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";
import { Button } from "./ui/primitives";

export function CopyButton({ text, label, compact }: { text: string; label: string; compact?: boolean }) {
	const t = useLabels();
	const [feedback, setFeedback] = useState<"Copy" | "Copied" | "Could not copy">("Copy");
	useEffect(() => {
		if (feedback === "Copy") return;
		const timer = setTimeout(() => setFeedback("Copy"), 2000);
		return () => clearTimeout(timer);
	}, [feedback]);
	return (
		<Button
			aria-label={label}
			variant="ghost"
			title={label}
			size={compact ? "icon" : "sm"}
			onClick={async () => {
				try {
					await navigator.clipboard.writeText(text);
					setFeedback("Copied");
				} catch {
					setFeedback("Could not copy");
				}
			}}
		>
			<HugeiconsIcon icon={feedback === "Copied" ? Tick02Icon : Copy01Icon} size={compact ? 15 : 13} />
			<span
				aria-live="polite"
				className={
					compact && feedback === "Copy"
						? "sr-only"
						: compact
							? "absolute -mt-14 rounded-md bg-foreground px-2 py-1 text-xs text-background"
							: undefined
				}
			>
				{t(feedback)}
			</span>
		</Button>
	);
}
