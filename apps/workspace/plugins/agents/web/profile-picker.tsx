import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { Menu } from "@base-ui/react/menu";
import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useWorkspaceScope } from "./workspace-scope";
import { AgentMark } from "./agent-mark";

export const menuRow =
	"flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-accent";

export function ProfileChoices({ open }: { open?: () => void }) {
	const { id, profiles, select } = useWorkspaceScope();
	return profiles.map((p) => (
		<Menu.Item
			key={p.id}
			aria-label={p.name}
			aria-current={id === p.id || undefined}
			className={menuRow}
			onClick={() => {
				if (p.id === id) return;
				select(p.id);
				open?.();
			}}
		>
			<AgentMark name={p.name} seed={p.avatarSeed} size={18} />
			<span className="truncate">{p.name}</span>
			{id === p.id && <HugeiconsIcon aria-hidden="true" className="ml-auto" icon={Tick02Icon} size={15} />}
		</Menu.Item>
	));
}

export function ProfilePicker() {
	const { id, profiles, enabled, select } = useWorkspaceScope();
	const active = profiles.find((p) => p.id === id);
	if (!enabled || !active || profiles.length < 2) return null;
	return (
		<Picker
			active={active}
			profiles={profiles}
			select={(next) => {
				if (profiles.some((profile) => profile.id === next)) select(next);
			}}
		/>
	);
}

type Profiles = ReturnType<typeof useWorkspaceScope>["profiles"];
export type ProfilePickerProps = {
	active: Profiles[number];
	profiles: Profiles;
	select: (id: string) => void;
};
const Picker = workspaceControl("ProfilePicker", StandardProfilePicker);

function StandardProfilePicker({ active }: ProfilePickerProps) {
	const t = useLabels();
	return (
		<Menu.Root>
			<Menu.Trigger
				aria-label={t("Switch profile, current profile {name}", { name: active.name })}
				className="flex h-10 min-w-0 max-w-[42%] max-[380px]:px-1 cursor-pointer items-center gap-1.5 rounded-lg px-2 hover:bg-accent hover:text-foreground data-[popup-open]:bg-accent"
			>
				<AgentMark name={active.name} seed={active.avatarSeed} size={16} />
				<span className="truncate">{active.name}</span>
				<HugeiconsIcon icon={ArrowDown01Icon} size={13} />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={5} className="z-50">
					<Menu.Popup
						aria-label={t("Switch profile")}
						className="max-h-[min(var(--available-height),23rem)] w-52 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl"
					>
						<ProfileChoices />
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
