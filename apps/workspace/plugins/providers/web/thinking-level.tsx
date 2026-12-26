import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { Menu } from "@base-ui/react/menu";
import type { ThinkingLevel } from "@tome/shared";
import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

const choices = {
	off: ["Off", "No extra reasoning"],
	minimal: ["Minimal", "Quick replies"],
	low: ["Low", "Simple tasks"],
	medium: ["Medium", "Everyday work"],
	high: ["High", "Complex tasks"],
	xhigh: ["Extra high", "Deeper analysis"],
	max: ["Maximum", "Most time for hard problems"],
} as const satisfies Record<ThinkingLevel, readonly [string, string]>;

function EffortIcon({ level }: { level: ThinkingLevel }) {
	const bars = Object.keys(choices).indexOf(level);
	return (
		<svg className="shrink-0" width="17" height="16" viewBox="0 0 17 16" fill="currentColor" aria-hidden="true">
			{[0, 1, 2, 3, 4, 5].map((i) => (
				<rect key={i} x={3 * i} y={11 - 2 * i} width="2" height={4 + i * 2} rx="1" opacity={i < bars ? 1 : 0.22} />
			))}
		</svg>
	);
}

export type ThinkingLevelMenuProps = {
	level: ThinkingLevel;
	levels: readonly ThinkingLevel[];
	choose: (level: ThinkingLevel) => void;
};
export const ThinkingLevelMenu = workspaceControl("ThinkingLevelMenu", StandardThinkingLevelMenu);

function StandardThinkingLevelMenu({ level, levels, choose }: ThinkingLevelMenuProps) {
	const t = useLabels();

	return (
		<Menu.Root>
			<Menu.Trigger
				type="button"
				aria-label={t("Thinking level, {label}", { label: t(choices[level][0]) })}
				title={t("Thinking level · {label}", { label: t(choices[level][0]) })}
				className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 max-sm:h-10 rounded-lg px-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-accent"
			>
				<span className="whitespace-nowrap">{t(choices[level][0])}</span>
				<HugeiconsIcon icon={ArrowDown01Icon} size={13} />
			</Menu.Trigger>
			<Menu.Portal role="region" aria-label={t("Response settings")}>
				<Menu.Positioner side="top" align="end" collisionPadding={16} sideOffset={8} className="z-50">
					<Menu.Popup
						aria-label={t("Thinking level")}
						className="max-h-[var(--available-height)] w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl outline-none"
					>
						<div className="px-3 pt-2 pb-2.5 text-xs font-medium text-muted-foreground">
							{t("Thinking level")}
						</div>
						<Menu.RadioGroup value={level} onValueChange={(value: ThinkingLevel) => choose(value)}>
							{levels.map((value) => (
								<Menu.RadioItem
									closeOnClick
									key={value}
									value={value}
									label={t(choices[value][0])}
									aria-label={t(choices[value][0])}
									aria-description={t(choices[value][1])}
									className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 outline-none data-[highlighted]:bg-accent data-[checked]:text-primary"
								>
									<EffortIcon level={value} />
									<span className="flex-1 text-sm font-medium">
										{t(choices[value][0])}
										<span className="block text-xs font-normal text-muted-foreground">
											{t(choices[value][1])}
										</span>
									</span>
									<Menu.RadioItemIndicator>
										<HugeiconsIcon icon={Tick02Icon} size={16} />
									</Menu.RadioItemIndicator>
								</Menu.RadioItem>
							))}
						</Menu.RadioGroup>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
