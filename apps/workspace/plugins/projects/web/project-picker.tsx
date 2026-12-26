import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { Menu } from "@base-ui/react/menu";
import type { Agent } from "@tome/shared";
import { Add01Icon, ArrowDown01Icon, Folder01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { NewProject } from "./new-project";

const item =
	"flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-accent";

export type ProjectPickerProps = {
	agents: Agent[];
	defaultAgentId: string;
	projects: Agent[];
	project?: Agent;
	unavailable: boolean;
	disabled: boolean;
	select: (project?: Agent) => void;
};
export const ProjectPicker = workspaceControl("ProjectPicker", StandardProjectPicker);

function StandardProjectPicker({
	agents,
	defaultAgentId,
	projects,
	project,
	unavailable,
	disabled,
	select,
}: ProjectPickerProps) {
	const t = useLabels();

	const other = agents.filter(
		(a) => a.kind === "project" && !a.hidden && !a.paused && !projects.some((p) => p.id === a.id),
	);
	const [creating, create] = useState(false);
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					disabled={disabled}
					type="button"
					className="flex h-10 min-w-0 max-w-[55%] max-[380px]:max-w-full max-[380px]:gap-1 max-[380px]:px-1 items-center gap-1.5 rounded-lg px-2 hover:bg-accent hover:text-foreground data-[popup-open]:bg-accent"
				>
					<HugeiconsIcon className="shrink-0" icon={Folder01Icon} size={15} />
					<span title={project?.name} className="truncate">
						{unavailable ? t("Project unavailable") : (project?.name ?? t("Choose project"))}
					</span>
					<HugeiconsIcon className="shrink-0" icon={ArrowDown01Icon} size={13} />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
						<Menu.Popup
							aria-label={t("Choose project")}
							className="max-h-[min(22rem,var(--available-height))] w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl outline-none"
						>
							<Menu.Item className={item} onClick={() => create(true)}>
								<HugeiconsIcon icon={Add01Icon} size={16} /> {t("New project")}
							</Menu.Item>
							{(projects.length > 0 || project || unavailable) && (
								<>
									<Menu.Separator className="my-1 border-t border-border" />
									<Menu.Item className={item} onClick={() => select()}>
										{t("No project")}
										{!project && !unavailable && (
											<HugeiconsIcon className="ml-auto" icon={Tick02Icon} size={15} />
										)}
									</Menu.Item>
									{projects.map((p) => (
										<Menu.Item key={p.id} className={item} onClick={() => select(p)}>
											<span className="min-w-0 flex-1 truncate">{p.name}</span>
											{p.projectMachine && (
												<span className="truncate text-xs text-muted-foreground">{p.projectMachine}</span>
											)}
											{p.id === project?.id && (
												<HugeiconsIcon className="shrink-0" icon={Tick02Icon} size={15} />
											)}
										</Menu.Item>
									))}
								</>
							)}
							{other.length > 0 && (
								<Menu.Group>
									<Menu.GroupLabel className="px-2.5 py-1.5 text-xs text-muted-foreground">
										{t("Other projects · shared files")}
									</Menu.GroupLabel>
									{other.map((p) => (
										<Menu.Item key={p.id} className={item} onClick={() => select(p)}>
											<span className="truncate">{p.name}</span>
											{project?.id === p.id && (
												<HugeiconsIcon className="ml-auto" icon={Tick02Icon} size={15} />
											)}
										</Menu.Item>
									))}
								</Menu.Group>
							)}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{creating && (
				<NewProject
					agents={agents}
					defaultAgentId={defaultAgentId}
					onClose={() => create(false)}
					onCreate={select}
				/>
			)}
		</>
	);
}
