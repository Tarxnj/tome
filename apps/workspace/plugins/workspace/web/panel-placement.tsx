import type { WorkspaceLayout } from "@tome/shared";
import { useLabels } from "@/lib/language";

type Position = NonNullable<WorkspaceLayout["panelSide"]>;

export function stackedPanels(side: WorkspaceLayout["panelSide"]) {
	return side === "top" || side === "bottom";
}

export function PanelPlacement({
	side = "right",
	place,
	compact = false,
}: {
	side: WorkspaceLayout["panelSide"];
	place: (side: Position) => void;
	compact?: boolean;
}) {
	const t = useLabels();
	const choices = [
		["left", t("Panel on left"), t("Left")],
		["right", t("Panel on right"), t("Right")],
		["top", t("Panel above chat"), t("Above")],
		["bottom", t("Panel below chat"), t("Below")],
	] as const;
	return (
		<div
			className={
				compact
					? "flex justify-between border-b border-border pb-1.5 mb-1"
					: "grid grid-cols-2 gap-3 sm:grid-cols-4"
			}
		>
			{choices.map(([position, label, caption]) => {
				const stacked = stackedPanels(position);
				return (
					<button
						key={position}
						aria-label={label}
						title={label}
						type="button"
						aria-pressed={side === position}
						onClick={() => place(position)}
						className={
							"group flex min-w-0 flex-col items-center gap-1.5 rounded-lg focus-visible:outline-ring " +
							(compact
								? "size-8 justify-center text-muted-foreground hover:bg-muted aria-pressed:bg-secondary aria-pressed:text-foreground"
								: "border border-border p-2.5 text-sm font-medium hover:bg-muted/60 aria-pressed:border-primary aria-pressed:bg-primary/5")
						}
					>
						<span
							dir="ltr"
							aria-hidden="true"
							className={
								"flex " +
								(stacked ? "flex-col " : "") +
								(compact
									? "h-3.5 w-[18px] rounded-[3px] border border-current"
									: "h-20 w-full gap-1 rounded-lg border border-border/80 bg-background p-1")
							}
						>
							<span className={compact ? "flex-1" : "flex min-h-0 flex-1 flex-col justify-between p-1"}>
								{!compact && (
									<>
										<span className="h-1.5 w-2/3 self-end rounded bg-muted-foreground/30" />
										<span className="h-1 w-4/5 rounded bg-muted-foreground/25" />
										<span className="h-2.5 rounded border border-border" />
									</>
								)}
							</span>
							<span
								className={
									(stacked ? "h-[34%] " : "w-[34%] ") +
									(position === "left" || position === "top" ? "order-first " : "") +
									(compact ? "bg-current" : "rounded bg-muted-foreground/15 group-aria-pressed:bg-primary/25")
								}
							/>
						</span>
						{!compact && <span className="max-w-full break-words">{caption}</span>}
					</button>
				);
			})}
		</div>
	);
}
