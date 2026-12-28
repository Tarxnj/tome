import { useEffect, useReducer } from "react";
import { trySchema } from "@tome/shared";
import { Type, type Static } from "typebox";
import { moduleName, layoutPrefix } from "./workspace-files";
import type { WorkspaceTarget } from "./workspace-registry";

const changed = new EventTarget();
const record = Type.Object(
	{
		source: Type.String({ minLength: 1, maxLength: 256 * 1024 }),
		enabled: Type.Boolean(),
		projectId: Type.Union([Type.Null(), Type.String({ minLength: 1 })]),
	},
	{ additionalProperties: false },
);
export type WorkspaceAddition = Static<typeof record> & { name: string };

const prefix = "tome.workspace.parts.";
export class WorkspaceChanged extends Error {}

// A review covers one filename on this device, including the scope and enabled state of its controls.
export function reviewWorkspace(name: string) {
	const layout = localStorage.getItem(layoutPrefix + name);
	const controls = localStorage.getItem(prefix + name);
	const alongside = Boolean(parse(controls));
	return {
		replacing: layout !== null || alongside,
		alongside,
		check() {
			if (layout !== localStorage.getItem(layoutPrefix + name) || controls !== localStorage.getItem(prefix + name))
				throw new WorkspaceChanged();
		},
	};
}
function read(name: string) {
	return parse(localStorage.getItem(prefix + name));
}

function parse(raw: string | null) {
	if (raw === null) return;
	try {
		return trySchema(record, JSON.parse(raw)).data;
	} catch {
		return undefined;
	}
}

function sameVersion(a: Static<typeof record>, b: Static<typeof record>) {
	return a.enabled === b.enabled && a.projectId === b.projectId && a.source === b.source;
}

function installed(previous: WorkspaceAddition[]) {
	try {
		const names = Object.keys(localStorage)
			.filter((key) => key.startsWith(prefix))
			.map((key) => key.slice(prefix.length))
			.filter((name) => moduleName.test(name))
			.sort();
		const byName = new Map(previous.map((item) => [item.name, item]));
		const next: WorkspaceAddition[] = [];
		for (const name of names) {
			const value = read(name);
			if (!value) continue;
			const old = byName.get(name);
			// Preserve the identity of unchanged modules, including their local React state.
			next.push(old && sameVersion(old, value) ? old : { name, ...value });
		}
		return next;
	} catch {
		return [];
	}
}

export function useInstalledAdditions() {
	const [entries, refresh] = useReducer(installed, [], installed);
	useEffect(() => {
		const update = (event: StorageEvent) => {
			if (event.key === null || event.key.startsWith(prefix)) refresh();
		};
		changed.addEventListener("change", refresh);
		window.addEventListener("storage", update);
		return () => {
			changed.removeEventListener("change", refresh);
			window.removeEventListener("storage", update);
		};
	}, []);
	return entries;
}

// A single write binds the reviewed code to its project and enabled state.
function save(name: string, value: Static<typeof record> | null) {
	const key = prefix + name;
	if (value === null) localStorage.removeItem(key);
	else localStorage.setItem(key, JSON.stringify(value));
	changed.dispatchEvent(new Event("change"));
}
export function installAddition(name: string, source: string, target: WorkspaceTarget) {
	const previous = read(name);
	if (target === "unchanged") {
		if (!previous) throw new WorkspaceChanged();
		save(name, { ...previous, source });
	} else
		save(name, {
			source,
			enabled: previous?.enabled ?? true,
			projectId: typeof target === "object" ? target.projectId : null,
		});
}
export function changeAddition(item: WorkspaceAddition, enabled: boolean | null) {
	const current = read(item.name);
	if (!current || !sameVersion(current, item)) throw new WorkspaceChanged();
	save(item.name, enabled === null ? null : { ...current, enabled });
}
