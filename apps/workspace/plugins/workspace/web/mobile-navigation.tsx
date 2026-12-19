import { Home01Icon, MoreHorizontalIcon, Settings01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { createContext, useState } from "react";
import { cn } from "@/lib/class-names";
import { Modal } from "@/components/ui/primitives";

interface Destination {
	id: string;
	label: string;
	icon: typeof Home01Icon;
	active: boolean;
	onClick: () => void;
	badge?: number;
}

interface NavigationProps {
	items: Destination[];
	pinnedCount: number;
	home: boolean;
	openHome: () => void;
	openSettings: () => void;
	openSearch: () => void;
}
export const SessionMenu = createContext<NavigationProps | null>(null);
type MobileSession = { tab: string | null; select: (tab: "activity" | "files" | null) => void };

export function MobileNavigation({
	items,
	pinnedCount,
	home,
	openHome,
	openSettings,
	openSearch,
	session,
}: NavigationProps & { session?: MobileSession }) {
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
				label: "Chat",
				active: !session.tab,
				onClick: () => (session.tab ? session.select(null) : item.onClick()),
			};
		const id = item.id;
		if (session && (id === "activity" || id === "files"))
			return {
				...item,
				label: id === "files" ? "Files" : "Activity",
				active: session.tab === id,
				onClick: () => session.select(id),
			};
		return id === "files" ? { ...item, label: "Files" } : item;
	}
	const tabs: Destination[] = [
		{ id: "home", label: "Home", icon: Home01Icon, active: home, onClick: openHome },
		...shortcuts.map(shortcut),
		{
			id: "more",
			label: "More",
			icon: MoreHorizontalIcon,
			active: more || (!home && !shortcuts.some((item) => shortcut(item).active)),
			onClick: () => setMore(true),
		},
	];
	return (
		<nav
			aria-label="Mobile navigation"
			style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0,1fr))` }}
			className="order-last grid shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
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
					onClick={item.onClick}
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
			<Modal open={more} title="More" onOpenChange={setMore}>
				<div className="grid grid-cols-2 gap-2">
					{[
						...rest,
						{ id: "search", label: "Search", icon: Search01Icon, onClick: openSearch },
						{ id: "settings", label: "Settings", icon: Settings01Icon, onClick: openSettings },
					].map((item) => (
						<button
							key={item.id}
							type="button"
							className="flex min-h-16 items-center gap-2 rounded-xl border border-border px-3 text-sm hover:bg-muted"
							onClick={() => {
								setMore(false);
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
	);
}
