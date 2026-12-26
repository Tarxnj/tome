import { useLabels, type Label } from "@/lib/language";
import { Modal } from "./ui/primitives";

const SHORTCUT_GROUPS: ReadonlyArray<{
	title: Label;
	items: ReadonlyArray<{ keys: readonly string[]; description: Label }>;
}> = [
	{
		title: "Navigation",
		items: [
			{ keys: ["Ctrl", "K"], description: "Open command palette & global message search" },
			{ keys: ["Alt", "N"], description: "Start a new conversation" },
			{ keys: ["Ctrl", "`"], description: "Toggle the terminal in a conversation" },
			{ keys: ["?"], description: "Show keyboard shortcuts" },
			{ keys: ["Esc"], description: "Close open dialogs or popovers" },
		],
	},
	{
		title: "Messaging",
		items: [
			{ keys: ["Enter"], description: "Send message" },
			{ keys: ["Shift", "Enter"], description: "Insert a new line" },
			{ keys: ["/"], description: "Show commands and skills in the message input" },
		],
	},
	{
		title: "Approvals",
		items: [
			{ keys: ["1"], description: "Allow the first pending request in this chat once" },
			{ keys: ["4"], description: "Decline the first pending request in this chat" },
		],
	},
];

export function ShortcutsModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
	const t = useLabels();

	return (
		<Modal
			description={t("Quick keyboard shortcuts for navigating tome, searching history, and approving actions.")}
			onOpenChange={onOpenChange}
			open={open}
			title={t("Keyboard shortcuts")}
		>
			<ShortcutList />
		</Modal>
	);
}

export function ShortcutList() {
	const t = useLabels();
	return (
		<div className="space-y-5">
			{SHORTCUT_GROUPS.map((group) => (
				<div className="space-y-2" key={group.title}>
					<div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
						{t(group.title)}
					</div>
					<div className="divide-y divide-border rounded-xl border border-border bg-card">
						{group.items.map((item) => (
							<div
								className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs"
								key={item.description}
							>
								<span className="text-foreground">{t(item.description)}</span>
								<span className="flex shrink-0 items-center gap-1">
									{item.keys.map((key) => (
										<kbd
											className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-foreground"
											key={key}
										>
											{key}
										</kbd>
									))}
								</span>
							</div>
						))}
					</div>
				</div>
			))}
		</div>
	);
}
