import { workspaceControl } from "@/extensions/workspace-context";
import { useLanguage } from "@/lib/language";
import { RepositoryMenu } from "../../git/web/repository-menu";
import {
	Activity01Icon,
	CommandLineIcon,
	ComputerIcon,
	Folder01Icon,
	Note01Icon,
	PencilEdit01Icon,
	Settings01Icon,
} from "@hugeicons/core-free-icons";
import { type IconSvgElement, HugeiconsIcon } from "@hugeicons/react";
import type { ModelCatalogue, ChannelDetail } from "@tome/shared";
import { isPairedDevice } from "@/lib/session-token";
import { formatCost, formatTokens, hasUsage, workLocationLabel } from "@/lib/display-format";
import { useLayout } from "./layout";
import type { WorkspaceTab } from "./panel-layout";
export type ThreadSidebarProps = {
	detail: ChannelDetail;
	catalogue: ModelCatalogue;
	select: (tab: WorkspaceTab) => void;
	navigate: (path: string) => void;
	changes: boolean;
	close: () => void;
};
export const ThreadSidebar = workspaceControl("ThreadSidebar", StandardThreadSidebar);

function StandardThreadSidebar({ catalogue, detail, select, navigate, changes, close }: ThreadSidebarProps) {
	const { t, locale } = useLanguage();

	const { disabled } = useLayout();
	const { channel, agent, usage } = detail;
	const project = agent.kind === "project" && !disabled.includes("projects");
	const computer = !disabled.includes("computer");

	const action = (label: string, icon: IconSvgElement, tab: WorkspaceTab) => (
		<button className="dock-row" type="button" onClick={() => select(tab)}>
			<HugeiconsIcon icon={icon} size={15} />
			{label}
		</button>
	);
	return (
		<aside aria-label={t("Thread sidebar")} className="thread-sidebar">
			<div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
				<div className="p-1.5">
					<div className="flex items-center justify-between gap-2 px-2.5 py-2 text-sm font-medium">
						<HugeiconsIcon icon={ComputerIcon} size={15} />
						<span className="flex-1 truncate">
							{workLocationLabel(t, isPairedDevice(), agent.projectMachine)}
						</span>
						<button
							className="-mr-2 grid size-8 cursor-pointer place-items-center rounded-full text-lg text-muted-foreground hover:bg-muted hover:text-foreground max-md:size-10"
							aria-label={t("Hide thread sidebar")}
							onClick={close}
							type="button"
						>
							×
						</button>
					</div>
					{project && (
						<button
							className="dock-row"
							type="button"
							onClick={() =>
								navigate(
									(disabled.includes("agents") ? "/projects/" : "/agent/") + encodeURIComponent(agent.id),
								)
							}
						>
							<HugeiconsIcon icon={Settings01Icon} size={15} />
							{t("Project settings")}
						</button>
					)}
					{computer && action(t("Browse files"), Folder01Icon, "files")}
					{computer && action(t("Open terminal"), CommandLineIcon, "terminal")}
					{changes && action(t("Review changes"), PencilEdit01Icon, "view:changes")}
				</div>
				<RepositoryMenu detail={detail} catalogue={catalogue} navigate={navigate} docked />
				<div className="border-t border-border p-1.5">
					{computer && action(t("Tool activity"), Activity01Icon, "activity")}
					{!disabled.includes("notes") &&
						channel.startedBy === "user" &&
						action(t("Open notes"), Note01Icon, "notes")}
					{hasUsage(usage) && (
						<div className="flex justify-between px-2.5 py-2 text-xs tabular-nums text-muted-foreground">
							<span>{formatTokens(usage.totalTokens, t)}</span>
							{usage.cost > 0 && <span>{formatCost(usage.cost, locale)}</span>}
						</div>
					)}
				</div>
			</div>
		</aside>
	);
}
