import { TomeMark } from "@/components/tome-mark";
import { profileColorFor } from "@tome/shared";
import { cn } from "@/lib/class-names";

type AgentMarkState = "idle" | "working" | "waiting";
type AgentMarkStartedBy = "subagent";

export function AgentMark({
	seed,
	name,
	size = 32,
	state = "idle",
	startedBy,
	className,
}: {
	seed: string;
	name: string;
	size?: number;
	state?: AgentMarkState;
	startedBy?: AgentMarkStartedBy;
	className?: string;
}) {
	const palette = profileColorFor(seed || name);
	const color = `color-mix(in srgb, ${palette.color} 60%, var(--foreground))`;
	if (name === "tome" && state === "idle" && !startedBy)
		return (
			<span role="img" aria-label={name} className={className} style={{ color }}>
				<TomeMark size={size} />
			</span>
		);
	const symbol =
		state === "waiting"
			? "!"
			: state === "working"
				? "*"
				: startedBy === "subagent"
					? "+"
					: name.trim().slice(0, 1).toUpperCase();
	return (
		<span
			role="img"
			aria-label={name}
			data-state={state}
			data-started-by={startedBy}
			className={cn(
				"inline-flex shrink-0 items-center justify-center font-mono font-semibold tracking-tighter",
				state === "working" && "motion-safe:animate-pulse",
				className,
			)}
			style={{
				height: size,
				width: size,
				fontSize: size * 0.54,
				color: state === "waiting" ? "var(--warning)" : color,
			}}
		>
			[{symbol}]
		</span>
	);
}
