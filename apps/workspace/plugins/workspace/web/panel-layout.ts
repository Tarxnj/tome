export type ComputerTab = "screen" | "terminal" | "files" | "activity";

export type ViewTab = `view:${string}`;
export type WorkspaceTab = ComputerTab | ViewTab | "preview" | "settings" | "sharing" | "notes" | "subagents" | "steps";

export function isComputerTab(tab: WorkspaceTab): tab is ComputerTab {
	return tab === "screen" || tab === "terminal" || tab === "files" || tab === "activity";
}

export type PanelGroup =
	| WorkspaceTab
	| {
			across: boolean;
			percent: number;
			first: PanelGroup;
			second: PanelGroup;
	  };

export function panels(group: PanelGroup): WorkspaceTab[] {
	return typeof group === "string" ? [group] : [...panels(group.first), ...panels(group.second)];
}

export function findPanelGroup(group: PanelGroup, tabs: readonly WorkspaceTab[]): PanelGroup | null {
	const current = panels(group);
	if (current.length === tabs.length) return current.every((tab, i) => tab === tabs[i]) ? group : null;
	if (typeof group === "string" || current.length < tabs.length) return null;
	return findPanelGroup(group.first, tabs) ?? findPanelGroup(group.second, tabs);
}

// Drop unavailable views and collapse their dividers without disturbing other panels.
export function mapPanels(
	group: PanelGroup | null,
	select: (tab: WorkspaceTab) => PanelGroup | null,
): PanelGroup | null {
	if (group === null) return null;
	if (typeof group === "string") return select(group);
	const first = mapPanels(group.first, select);
	const second = mapPanels(group.second, select);
	if (first === null || second === null) return first ?? second;
	return { ...group, first, second };
}

export function restoreSplit(raw: string | null, available: WorkspaceTab[]) {
	if (!raw) return null;
	const allowed = new Map(available.map((tab) => [String(tab), tab]));
	function read(node: unknown): PanelGroup | null {
		if (typeof node === "string") {
			const tab = allowed.get(node);
			allowed.delete(node);
			return tab ?? null;
		}
		if (
			!node ||
			typeof node !== "object" ||
			!("across" in node) ||
			!("percent" in node) ||
			!("first" in node) ||
			!("second" in node)
		)
			return null;
		const { across, percent } = node;
		if (typeof across !== "boolean" || typeof percent !== "number" || percent < 25 || percent > 75) return null;
		const first = read(node.first);
		const second = read(node.second);
		return first && second ? { across, percent, first, second } : (first ?? second);
	}
	try {
		const saved: unknown = JSON.parse(raw);
		if (
			!saved ||
			typeof saved !== "object" ||
			!("split" in saved) ||
			!("across" in saved) ||
			typeof saved.across !== "boolean"
		)
			return null;
		const split = read(saved.split);
		return split ? { split, across: saved.across } : null;
	} catch {
		return null;
	}
}

export type DockEdge = "above" | "below" | "left" | "right";

export function dockPanel(root: PanelGroup, source: PanelGroup, target: WorkspaceTab, edge: DockEdge): PanelGroup {
	const moving = panels(source);
	if (moving.includes(target) || !panels(root).includes(target)) return root;
	function detach(node: PanelGroup): PanelGroup | null {
		if (node === source) return null;
		if (typeof node === "string") return node;
		const first = detach(node.first);
		const second = detach(node.second);
		if (first === node.first && second === node.second) return node;
		return first && second ? { ...node, first, second } : (first ?? second);
	}
	const rest = detach(root);
	if (!rest || rest === root) return root;
	const before = edge === "left" || edge === "above";
	return (
		mapPanels(rest, (tab) =>
			tab !== target
				? tab
				: {
						across: edge === "left" || edge === "right",
						percent: 50,
						first: before ? source : target,
						second: before ? target : source,
					},
		) ?? root
	);
}
