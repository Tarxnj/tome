import { LayoutPreferencesSchema, trySchema } from "@tome/shared";
import { useMemo, useSyncExternalStore } from "react";
import { type Static, Type } from "typebox";
import { readPreference } from "@/lib/device-preferences";

const openingPanels = ["preview", "files", "activity", "notes"] as const;
export type OpeningPanel = (typeof openingPanels)[number];

export function availablePanels(disabled: readonly string[]) {
	return openingPanels.filter((panel) => {
		if (panel === "notes") return !disabled.includes("notes");
		if (disabled.includes("computer")) return false;
		return panel !== "preview" || !disabled.includes("preview");
	});
}

const preference = Type.Object(
	{
		workspace: Type.Optional(Type.String({ maxLength: 128 })),
		layout: Type.Optional(Type.String({ minLength: 1, maxLength: 48 })),
		adjustments: Type.Optional(Type.Partial(LayoutPreferencesSchema.properties.current)),
		panel: Type.Optional(Type.Enum(openingPanels)),
	},
	{ additionalProperties: false },
);
export type ProjectView = Static<typeof preference>;
const prefix = "tome.project.view.";
const changes = new EventTarget();

function parse(raw: string | null): ProjectView {
	try {
		return raw ? (trySchema(preference, JSON.parse(raw)).data ?? {}) : {};
	} catch {
		return {};
	}
}

export function useProjectView(id: string | null) {
	const key = id ? prefix + id : null;
	const raw = useSyncExternalStore(subscribe, () => (key ? readPreference(key) : null));
	return useMemo(() => parse(raw), [raw]);
}

function subscribe(notify: () => void) {
	changes.addEventListener("change", notify);
	window.addEventListener("storage", notify);
	return () => {
		changes.removeEventListener("change", notify);
		window.removeEventListener("storage", notify);
	};
}

function writeProjectView(id: string, view: ProjectView) {
	const key = prefix + id;
	if (Object.keys(view).length) localStorage.setItem(key, JSON.stringify(view));
	else localStorage.removeItem(key);
	changes.dispatchEvent(new Event("change"));
}

export type ProjectViewEdit = "reset" | ((current: ProjectView) => void);

export function updateProjectView(id: string, edit: ProjectViewEdit) {
	if (edit === "reset") return writeProjectView(id, {});
	const current = parse(localStorage.getItem(prefix + id));
	edit(current);
	writeProjectView(id, current);
}

export function assignWorkspace(id: string, workspace: string) {
	updateProjectView(id, (current) => {
		current.workspace = workspace;
	});
}

export function unlinkProjectViews(field: "workspace" | "layout", name: string) {
	for (const key of Object.keys(localStorage)) {
		if (!key.startsWith(prefix)) continue;
		const view = parse(localStorage.getItem(key));
		if (view[field] !== name) continue;
		if (field === "workspace") view.workspace = "";
		else {
			delete view.layout;
			delete view.adjustments;
		}
		writeProjectView(key.slice(prefix.length), view);
	}
}
