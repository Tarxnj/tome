import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { AgentMemoryDialog } from "./agent-memory";
import { Menu } from "@base-ui/react/menu";
import { useState } from "react";
import { Add01Icon, ArrowDown01Icon, Settings01Icon, Bookmark02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useWorkspaceScope } from "./workspace-scope";

import { ProfileChoices, menuRow as row } from "./profile-picker";
import { NewProfile } from "./new-profile";
import { AgentMark } from "./agent-mark";

export type TomeMenuProps = { navigate: (path: string) => void };
export const TomeMenu = workspaceControl("TomeMenu", StandardTomeMenu);

function StandardTomeMenu({ navigate }: TomeMenuProps) {
	const t = useLabels();

	const [creating, create] = useState(false);
	const { id, profiles, enabled, isolateWorkspaces } = useWorkspaceScope();
	const [memory, showMemory] = useState(false);
	const active = profiles.find((profile) => profile.id === id);
	if (!enabled) return <span className="px-1.5 font-medium">tome</span>;
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					type="button"
					aria-label={t("tome menu")}
					className="flex h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[15px] font-semibold tracking-tight hover:bg-accent data-[popup-open]:bg-accent"
				>
					{active && !active.builtIn && <AgentMark name={active.name} seed={active.avatarSeed} size={18} />}
					<span className="truncate">{active?.name ?? "tome"}</span>
					<HugeiconsIcon icon={ArrowDown01Icon} className="shrink-0 text-muted-foreground" size={14} />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner align="start" sideOffset={6} className="z-50">
						<Menu.Popup
							aria-label="tome"
							className="w-64 max-w-[calc(100vw-2rem)] max-h-[min(var(--available-height),26rem)] overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl outline-none"
						>
							{profiles.length > 1 && (
								<>
									<Menu.Group>
										<Menu.GroupLabel className="px-2.5 py-1.5 text-xs text-muted-foreground">
											{t("Switch profile")}
										</Menu.GroupLabel>
										<ProfileChoices open={() => navigate("/")} />
									</Menu.Group>
									<Menu.Separator className="my-1 border-t border-border" />
								</>
							)}
							<Menu.Item className={row} onClick={() => create(true)}>
								<HugeiconsIcon icon={Add01Icon} size={16} />
								{t("New profile")}
							</Menu.Item>
							{!isolateWorkspaces && (
								<Menu.Item className={row} onClick={() => showMemory(true)}>
									<HugeiconsIcon icon={Bookmark02Icon} size={16} />
									{t("Memory")}
								</Menu.Item>
							)}
							<Menu.Item className={row} onClick={() => navigate("/agent")}>
								<HugeiconsIcon icon={Settings01Icon} size={16} />
								{t("Agent settings")}
							</Menu.Item>
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{creating && <NewProfile close={() => create(false)} navigate={navigate} />}
			{memory && <AgentMemoryDialog key={id} agentId={id} close={() => showMemory(false)} />}
		</>
	);
}
