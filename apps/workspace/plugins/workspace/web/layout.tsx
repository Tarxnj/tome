import { LayoutPreferencesSchema, readSchema, type WorkspaceLayout } from "@tome/shared";
import { DashboardSquare01Icon } from "@hugeicons/core-free-icons";
import { pageExtensions } from "@/extensions/pages";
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
		return readSchema(LayoutPreferencesSchema, JSON.parse(localStorage.getItem(storageKey) ?? "null"));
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
function usePreferences(disabled: readonly string[]) {
	const { preview } = useTheme();
	const { entries, panels } = useUiExtensions();
	const [prefs, setPrefs] = useState(load);
	const [error, setError] = useState(false);
	useEffect(() => {
		try {
			localStorage.setItem(storageKey, JSON.stringify(prefs));
			setError(false);
		} catch {
			setError(true);
		}
	}, [prefs]);
	const { current, saved } = prefs;
	const pages = pageExtensions.filter((page) => !disabled.includes(page.app));
	const destinations = pages.map(({ id, label, icon, path }) => ({ id, label, icon, path }));
	const [firstPanel] = panels;
	if (firstPanel) {
		destinations.push({
			id: "panels",
			label: "Panels",
			icon: DashboardSquare01Icon,
			path: `/panels/${firstPanel.key}`,
		});
		for (const p of panels)
			destinations.push({ id: p.key, label: p.name, icon: DashboardSquare01Icon, path: `/panels/${p.key}` });
	}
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
	function update(patch: Partial<WorkspaceLayout>) {
		setPrefs((prev) => ({ ...prev, current: { ...prev.current, ...patch } }));
	}
	function save(name: string) {
		setPrefs((prev) => ({
			...prev,
			saved: [...prev.saved.filter((slot) => slot.name !== name), { name, layout: prev.current }],
		}));
	}
	function remove(name: string) {
		setPrefs((prev) => ({ ...prev, saved: prev.saved.filter((slot) => slot.name !== name) }));
	}
	return {
		disabled,
		pages,
		current,
		saved,
		pinned,
		more,
		widgets,
		error,
		save,
		remove,
		update,
		reset: () => update(defaults),
	};
}
const Layout = createContext<ReturnType<typeof usePreferences> | null>(null);
export function LayoutProvider({ children, disabled = [] }: { children: ReactNode; disabled?: readonly string[] }) {
	return <Layout.Provider value={usePreferences(disabled)}>{children}</Layout.Provider>;
}
export function useLayout() {
	const value = useContext(Layout);
	if (!value) throw new Error("Missing layout provider");
	return value;
}
