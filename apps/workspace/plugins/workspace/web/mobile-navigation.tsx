import { WorkspaceView } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import { Menu02Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { type IconSvgElement, HugeiconsIcon } from "@hugeicons/react";
import { createContext, type RefObject, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/class-names";
import { Modal } from "@/components/ui/primitives";

interface Destination {
	id: string;
	label: string;
	icon: IconSvgElement;
	active: boolean;
	onClick: () => void;
	badge?: number;
}

interface NavigationProps {
	items: Destination[];
	pinnedCount: number;
	target: HTMLDivElement | null;
	button: RefObject<HTMLButtonElement | null>;
	open: () => void;
	close: () => void;
	expanded: boolean;
}
export function OpenNavigation({ menu }: { menu: NavigationProps }) {
	const t = useLabels();

	const pending = menu.items.find((item) => item.badge)?.badge;
	return (
		<button
			type="button"
			className="relative grid size-11 shrink-0 place-items-center rounded-full hover:bg-muted md:hidden"
			ref={menu.button}
			aria-label={
				pending
					? pending === 1
						? t("Open navigation, 1 pending approval")
						: t("Open navigation, {count} pending approvals", { count: pending })
					: t("Open navigation")
			}
			aria-expanded={menu.expanded}
			onClick={menu.open}
		>
			<HugeiconsIcon icon={Menu02Icon} size={20} />
			{pending && (
				<span className="absolute top-1 right-1 rounded-full bg-warning px-1 text-[10px] font-semibold text-warning-foreground">
					{pending}
				</span>
			)}
		</button>
	);
}
export const NavigationMenu = createContext<NavigationProps | null>(null);
type MobileSession = { tab: string | null; select: (tab: "activity" | "files" | null) => void };

type MobileProps = NavigationProps & { session?: MobileSession };

export function MobileNavigation(props: MobileProps) {
	return props.expanded && props.target ? createPortal(<MobileTabs {...props} />, props.target) : null;
}

function MobileTabs({ items, pinnedCount, close, session }: MobileProps) {
	const t = useLabels();

	const [more, setMore] = useState(false);
	const shortcuts = items.slice(0, Math.min(3, pinnedCount));
	const approval = items.find((item) => item.badge);
	if (approval && !shortcuts.includes(approval)) shortcuts.splice(2, 1, approval);
	const primary = new Set(shortcuts.map((item) => item.id));
	const rest = items.filter((item) => !primary.has(item.id) || (session && ["activity", "files"].includes(item.id)));
	function shortcut(item: Destination): Destination {
		if (session && item.id === "chats")
			return {
				...item,
				label: t("Chat"),
				active: !session.tab,
				onClick: () => (session.tab ? session.select(null) : item.onClick()),
			};
		const id = item.id;
		if (session && (id === "activity" || id === "files"))
			return {
				...item,
				label: id === "files" ? t("Files") : t("Activity"),
				active: session.tab === id,
				onClick: () => session.select(id),
			};
		return id === "files" ? { ...item, label: t("Files") } : item;
	}
	const tabs: Destination[] = [
		...shortcuts.map(shortcut),
		{
			id: "more",
			label: t("More"),
			icon: MoreHorizontalIcon,
			active: more,
			onClick: () => setMore(true),
		},
	];
	return (
		<WorkspaceView slot="PhoneNavigation" value={{ items, close }}>
			<nav
				aria-label={t("Mobile navigation")}
				style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0,1fr))` }}
				className="grid border-y border-sidebar-border/60 py-1 md:hidden"
			>
				{tabs.map((item) => (
					<button
						type="button"
						key={item.id}
						aria-label={item.label}
						aria-current={item.active ? "page" : undefined}
						className={cn(
							"flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground",
							item.active && "text-foreground",
						)}
						onClick={() => {
							if (item.id !== "more") close();
							item.onClick();
						}}
					>
						<span className="relative">
							<HugeiconsIcon icon={item.icon} size={20} strokeWidth={item.active ? 2 : 1.5} />
							{Boolean(item.badge) && (
								<span className="absolute -right-3 -top-1 min-w-4 rounded-full bg-warning px-1 text-[10px] text-warning-foreground">
									{item.badge}
								</span>
							)}
						</span>
						<span className="w-full truncate px-1">{item.label}</span>
					</button>
				))}
				<Modal open={more} title={t("More")} onOpenChange={setMore}>
					<div className="grid grid-cols-2 gap-2">
						{rest.map((item) => (
							<button
								key={item.id}
								type="button"
								className="flex min-h-16 items-center gap-2 rounded-xl border border-border px-3 text-sm hover:bg-muted"
								onClick={() => {
									setMore(false);
									close();
									item.onClick();
								}}
							>
								<HugeiconsIcon icon={item.icon} size={18} />
								{item.label}
							</button>
						))}
					</div>
				</Modal>
			</nav>
		</WorkspaceView>
	);
}
