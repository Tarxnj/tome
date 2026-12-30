import { useLabels } from "@/lib/language";
import { isModalOpen } from "@/lib/use-viewport";
import { Popover } from "@base-ui/react/popover";
import { ArrowDown01Icon, GitBranchIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ChannelDetail, ModelCatalogue } from "@tome/shared";
import { lazy, Suspense } from "react";
import { useLayout } from "../../workspace/web/layout";

const RepositoryActions = lazy(() =>
	import("./repository-actions").then((module) => ({ default: module.RepositoryActions })),
);

export function RepositoryMenu({
	detail,
	catalogue,
	navigate,
	docked = false,
}: {
	detail: ChannelDetail;
	catalogue: ModelCatalogue;
	navigate: (path: string) => void;
	docked?: boolean;
}) {
	const t = useLabels();

	const { administration, disabled } = useLayout();
	const { agent, channel } = detail;
	if (
		agent.kind !== "project" ||
		agent.projectMachine !== "" ||
		!administration ||
		disabled.includes("projects") ||
		disabled.includes("git")
	)
		return null;
	const controls = (
		<Suspense
			fallback={
				<p className="p-3 text-sm text-muted-foreground" role="status">
					{t("Loading Git…")}
				</p>
			}
		>
			<RepositoryActions
				approvalMode={channel.approvalMode}
				catalogue={catalogue}
				id={agent.id}
				channel={channel.id}
				busy={channel.busy || channel.waitingApproval}
				navigate={navigate}
				docked={docked}
			/>
		</Suspense>
	);
	if (docked) return <div className="border-t border-border">{controls}</div>;
	return (
		<Popover.Root
			onOpenChange={(open, event) => {
				// Escape can arrive before focus moves from the menu into a newly opened dialog.
				if (!open && event.reason === "escape-key" && isModalOpen()) {
					event.cancel();
					event.allowPropagation();
				}
			}}
		>
			<Popover.Trigger
				type="button"
				aria-label={t("Git actions")}
				title={t("Git actions")}
				className="hidden @min-[36rem]/chat:inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 text-[13px] hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-secondary"
			>
				<HugeiconsIcon icon={GitBranchIcon} size={15} />
				Git
				<HugeiconsIcon icon={ArrowDown01Icon} size={12} className="text-muted-foreground" />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" sideOffset={6} collisionPadding={12} className="z-50">
					<Popover.Popup
						aria-label={t("Git actions")}
						className="w-60 max-h-[var(--available-height)] overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-none"
					>
						{controls}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
