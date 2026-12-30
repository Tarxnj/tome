import { unlinkProjectViews, updateProjectView, type ProjectView } from "./project-view";
import { LayoutPreferencesSchema, readSchema, type WorkspaceLayout } from "@tome/shared";
import { DashboardSquare01Icon } from "@hugeicons/core-free-icons";
import type { WorkspacePage } from "@/extensions/pages";
import { persistPreference, readPreference } from "@/lib/device-preferences";
import { useLabels } from "@/lib/language";
import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { useTheme } from "../../appearance/web/theme";
import { useUiExtensions } from "../../extension-manager/web/ui-extensions";

const defaults: WorkspaceLayout = {
	pinned: ["chats", "activity", "files"],
	widgets: [],
	panelSide: "right",
	width: 460,
};
const storageKey = "tome.layout";

function load() {
	try {
		return readSchema(LayoutPreferencesSchema, JSON.parse(readPreference(storageKey) ?? "null"));
	} catch {
		return { current: defaults, saved: [] };
	}
}

function ordered<T>(items: T[], keys: string[], id: (item: T) => string) {
	const rank = (item: T) => {
		const i = keys.indexOf(id(item));
		return i < 0 ? keys.length : i;
	};
	return items.sort((a, b) => rank(a) - rank(b));
}

export function promotePins(pinned: string[], first: readonly string[]) {
	return [...first, ...pinned.filter((key) => !first.includes(key))];
}
function usePreferences(
	administration: boolean,
	disabled: readonly string[],
	pages: readonly WorkspacePage[],
	projectId: string | null,
	view: ProjectView,
) {
	const t = useLabels();
	const { preview } = useTheme();
	const { entries, panels } = useUiExtensions();
	const [prefs, showPrefs] = useState(load);
	const [error, setError] = useState(false);
	useEffect(() => {
		function refresh(event: StorageEvent) {
			if (event.key === storageKey || event.key === null) showPrefs(load());
		}
		window.addEventListener("storage", refresh);
		return () => window.removeEventListener("storage", refresh);
	}, []);
	function setPrefs(change: (previous: typeof prefs) => typeof prefs) {
		const next = change(load());
		setError(!persistPreference(storageKey, JSON.stringify(next)));
		showPrefs(next);
	}
	const { current, saved } = prefs;
	const destinations = pages.map(({ id, label, icon, path }) => ({ id, label, icon, path }));
	const [firstPanel] = panels;
	if (firstPanel) {
		destinations.push({
			id: "panels",
			label: t("Panels"),
			icon: DashboardSquare01Icon,
			path: `/panels/${firstPanel.key}`,
		});
		for (const p of panels)
			destinations.push({ id: p.key, label: p.name, icon: DashboardSquare01Icon, path: `/panels/${p.key}` });
	}
	function save(name: string) {
		setPrefs((prev) => ({
			...prev,
			saved: [...prev.saved.filter((slot) => slot.name !== name), { name, layout: prev.current }],
		}));
	}
	function apply(layout = defaults) {
		setPrefs((prev) => ({ ...prev, current: layout }));
	}
	function remove(name: string) {
		try {
			unlinkProjectViews("layout", name);
			setPrefs((prev) => ({ ...prev, saved: prev.saved.filter((slot) => slot.name !== name) }));
		} catch {
			setError(true);
		}
	}
	function arrange(current: WorkspaceLayout, update: (patch: Partial<WorkspaceLayout>) => void) {
		const order = preview?.pinFirst ? promotePins(current.pinned, preview.pinFirst) : current.pinned;
		const pinned = ordered(
			destinations.filter((item) => order.includes(item.id)),
			order,
			(item) => item.id,
		);
		const more = destinations.filter((item) => !order.includes(item.id));
		const widgets = ordered(
			entries.filter((item) => item.enabled && item.views.includes("widget")),
			current.widgets,
			(item) => item.key,
		);
		return { current, pinned, more, widgets, update };
	}
	const device = arrange(current, (patch) => {
		setPrefs((prev) => ({ ...prev, current: { ...prev.current, ...patch } }));
	});
	const named = saved.find((slot) => slot.name === view.layout);
	const active =
		projectId && named
			? arrange({ ...named.layout, ...view.adjustments }, (patch) => {
					try {
						updateProjectView(projectId, (latest) => {
							if (latest.layout === named.name) latest.adjustments = { ...latest.adjustments, ...patch };
						});
						setError(false);
					} catch {
						setError(true);
					}
				})
			: device;
	return {
		administration,
		disabled,
		pages,
		saved,
		error,
		save,
		apply,
		remove,
		device,
		projectId,
		openingPanel: view.panel,
		...active,
	};
}
const Layout = createContext<ReturnType<typeof usePreferences> | null>(null);
export function LayoutProvider({
	administration,
	children,
	disabled,
	pages,
	projectId,
	view,
}: {
	projectId: string | null;
	view: ProjectView;
	children: ReactNode;
	administration: boolean;
	disabled: readonly string[];
	pages: readonly WorkspacePage[];
}) {
	return (
		<Layout.Provider value={usePreferences(administration, disabled, pages, projectId, view)}>
			{children}
		</Layout.Provider>
	);
}
export function useLayout() {
	const value = useContext(Layout);
	if (!value) throw new Error("Missing layout provider");
	return value;
}
