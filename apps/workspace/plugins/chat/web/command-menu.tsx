import { workspaceControl } from "@/extensions/workspace-context";
import { useLabels } from "@/lib/language";
import type { Mention } from "./use-mentions";
import type { ExtensionSuggestion, Skill } from "@tome/shared";
import { useLayoutEffect } from "react";
import type { ChatCommand } from "./chat-commands";

import { formatBytes } from "@/lib/display-format";

type CommandMenuItem = ChatCommand | Skill | Mention;

export type CommandMenuProps = {
	id: string;
	label: string;
	items: CommandMenuItem[];
	selected: number;
	onSelect: (index: number) => void;
	onChoose: (item: CommandMenuItem) => void;
};
export const CommandMenu = workspaceControl("CommandMenu", StandardCommandMenu);

function itemKey(item: CommandMenuItem) {
	if ("path" in item) return item.path;
	if (!("name" in item)) return ("run" in item ? "action" : "skill") + item.slug;
	if (item.kind === "Extension") return `${item.kind} ${item.source} ${item.id}`;
	return `${item.kind} ${item.id ?? item.name}`;
}

function sourceDetail(item: ExtensionSuggestion, items: CommandMenuItem[]) {
	const duplicate = items.some(
		(other) =>
			"name" in other &&
			other.kind === "Extension" &&
			other.source === item.source &&
			other.name === item.name &&
			other.id !== item.id,
	);
	return duplicate ? `${item.source} · ${item.id}` : item.source;
}

function StandardCommandMenu({ id, label, items, selected, onSelect, onChoose }: CommandMenuProps) {
	const t = useLabels();
	function caption(item: CommandMenuItem) {
		if ("path" in item) return item.kind === "directory" ? t("Folder") : formatBytes(item.sizeBytes);
		if (!("name" in item)) return "run" in item ? item.title : item.summary || item.title;
		if (item.kind === "Insertion") return t("Insert in draft");
		if (item.kind === "Extension") return item.includesImage ? t("Text and image") : t("Text context");
		return item.kind === "Chat" && item.id ? t("Chat · recent messages") : item.kind;
	}

	const selectedId = `${id}-${selected}`;
	useLayoutEffect(() => {
		document.getElementById(selectedId)?.scrollIntoView({ block: "nearest" });
	}, [selectedId]);
	return (
		<div className="command-menu absolute bottom-full left-2 right-2 z-30 mb-2 rounded-xl border border-border bg-popover p-1.5 shadow-lg">
			<div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">{label}</div>
			{items.length === 0 && (
				<p className="px-2.5 py-2 text-xs text-muted-foreground">{t("No matching commands or skills")}</p>
			)}
			<div
				role="listbox"
				id={id}
				aria-label={label}
				className="max-h-[min(30dvh,12.5rem)] overflow-y-auto overscroll-contain"
			>
				{items.map((item, index) => (
					<button
						role="option"
						id={`${id}-${index}`}
						key={itemKey(item)}
						aria-selected={index === selected}
						disabled={"run" in item && item.disabled}
						data-reference={"name" in item ? "" : undefined}
						className="grid w-full min-h-10 items-center grid-cols-[minmax(0,36%)_1fr] @min-[28rem]:grid-cols-[9rem_1fr] data-reference:grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-lg px-2.5 py-2 text-start text-xs cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 aria-selected:bg-foreground/10 aria-selected:inset-ring-1 aria-selected:inset-ring-foreground/20"
						onMouseDown={(event) => event.preventDefault()}
						onClick={() => onChoose(item)}
						onMouseMove={() => onSelect(index)}
						tabIndex={-1}
						type="button"
					>
						<span className="truncate font-medium text-foreground">
							{"name" in item ? item.name : `/${item.slug}`}
							{"source" in item && item.kind === "Extension" && (
								<span className="line-clamp-2 whitespace-normal wrap-anywhere font-normal text-muted-foreground">
									{sourceDetail(item, items)}
								</span>
							)}
							{"detail" in item && item.detail && (
								<span className="line-clamp-2 whitespace-normal wrap-anywhere font-normal text-muted-foreground">
									{item.detail}
								</span>
							)}
						</span>
						<span className="truncate text-muted-foreground">{caption(item)}</span>
					</button>
				))}
			</div>
		</div>
	);
}
