import { lazy, Suspense } from "react";
import {
	Activity01Icon,
	CommandLineIcon,
	ComputerIcon,
	Folder01Icon,
	Note01Icon,
	PencilEdit01Icon,
	Settings01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ModelCatalogue, ChannelDetail } from "@tome/shared";
import { isPairedDevice } from "@/lib/session-token";
import { useLayout } from "./layout";
import type { WorkspaceTab } from "./panel-layout";
const RepositoryActions = lazy(() =>
	import("../../git/web/repository-actions").then((module) => ({ default: module.RepositoryActions })),
);

export function ThreadSidebar({
	catalogue,
	detail,
	select,
	navigate,
	changes,
	close,
}: {
	detail: ChannelDetail;
	catalogue: ModelCatalogue;
	select: (tab: WorkspaceTab) => void;
	navigate: (path: string) => void;
	changes: boolean;
	close: () => void;
}) {
	const { disabled } = useLayout();
	const { channel, agent, usage } = detail;
	const project = agent.kind === "project" && !disabled.includes("projects");
	const computer = !disabled.includes("computer");
	const local = project && agent.projectMachine === "" && !isPairedDevice();
	const action = (label: string, icon: typeof Folder01Icon, tab: WorkspaceTab) => (
		<button className="dock-row" type="button" onClick={() => select(tab)}>
			<HugeiconsIcon icon={icon} size={15} />
			{label}
		</button>
	);
	return (
		<aside aria-label="Thread sidebar" className="thread-sidebar">
			<div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
				<div className="p-1.5">
					<div className="flex items-center justify-between gap-2 px-2.5 py-2 text-sm font-medium">
						<HugeiconsIcon icon={ComputerIcon} size={15} />
						<span className="flex-1 truncate">{agent.projectMachine || "This computer"}</span>
						<button
							className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
							aria-label="Hide thread sidebar"
							onClick={close}
							type="button"
						>
							×
						</button>
					</div>
					{project && (
						<button className="dock-row" type="button" onClick={() => navigate(`/projects/${agent.id}`)}>
							<HugeiconsIcon icon={Settings01Icon} size={15} />
							Project settings
						</button>
					)}
					{computer && action("Browse files", Folder01Icon, "files")}
					{computer && action("Open terminal", CommandLineIcon, "terminal")}
					{changes && action("Review changes", PencilEdit01Icon, "view:changes")}
				</div>
				{local && !disabled.includes("git") && (
					<Suspense fallback={null}>
						<RepositoryActions
							approvalMode={channel.approvalMode}
							catalogue={catalogue}
							id={agent.id}
							channel={channel.id}
							busy={channel.busy || channel.waitingApproval}
							navigate={navigate}
						/>
					</Suspense>
				)}
				<div className="border-t border-border p-1.5">
					{computer && action("Tool activity", Activity01Icon, "activity")}
					{!disabled.includes("notes") &&
						channel.startedBy === "user" &&
						action("Open notes", Note01Icon, "notes")}
					{usage.totalTokens > 0 && (
						<div className="flex justify-between px-2.5 py-2 text-xs tabular-nums text-muted-foreground">
							<span>{usage.totalTokens.toLocaleString()} tokens</span>
							{usage.cost > 0 && <span>${usage.cost.toFixed(4)}</span>}
						</div>
					)}
				</div>
			</div>
		</aside>
	);
}
