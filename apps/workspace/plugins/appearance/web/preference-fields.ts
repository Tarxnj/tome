import {
	AgentIdSchema,
	type InterfacePreferences,
	type PreferenceChanges,
	InterfacePreferencesSchema,
	ProjectDisplaySchema,
	parseShortcutPreferences,
	shortcutActions,
	shortcutDefinition,
	trySchema,
} from "@tome/shared";
import {
	languagePreference,
	projectViewPrefix,
	readPreference,
	receivePreference,
	shortcutPrefix,
} from "@/lib/device-preferences";

const storedFields = {
	"tome.theme": "theme",
	"tome.wallpaper": "wallpaper",
	"tome.palette": "palette",
	"tome.chatSize": "textSize",
	"tome.chatWidth": "readingWidth",
	"tome.chatActivity": "chatActivity",
	"tome.motion": "motion",
	"tome.chatFont": "font",
	"tome.bubbles": "bubbles",
	"tome.chatVisibility": "chatVisibility",
	"tome.chatBlur": "chatBlur",
	"tome.replySound": "sound",
	[languagePreference]: "language",
	"tome.layout": "layout",
} as const satisfies Record<string, keyof InterfacePreferences>;
const fields = new Map(Object.entries(storedFields));
const shortcutKeys = shortcutActions
	.filter(({ id }) => !shortcutDefinition(id).fixed)
	.map(({ id }) => shortcutPrefix + id);
function isProject(key: string) {
	return key.startsWith(projectViewPrefix) && trySchema(AgentIdSchema, key.slice(projectViewPrefix.length)).success;
}
export function sharedKey(key: string) {
	return fields.has(key) || shortcutKeys.includes(key) || isProject(key);
}

function projectKeys() {
	try {
		return Object.keys(localStorage).filter(isProject);
	} catch {
		return [];
	}
}
function decoded(value: string | null): unknown {
	try {
		return value === null ? undefined : JSON.parse(value);
	} catch {
		return undefined;
	}
}
function projectSettings(key: string, raw = readPreference(key)) {
	const settings = decoded(raw);
	if (!settings || typeof settings !== "object") return {};
	const { workspace, ...display } = Object.fromEntries(Object.entries(settings));
	return {
		workspace: typeof workspace === "string" ? workspace : undefined,
		display: trySchema(ProjectDisplaySchema, display).data,
	};
}

export function sharedEdit(key: string, previous: string | null) {
	if (!isProject(key)) return sharedKey(key);
	// Changing only the workspace installed on this device must not replace a newer shared layout.
	return (
		JSON.stringify(projectSettings(key, previous).display ?? {}) !==
		JSON.stringify(projectSettings(key).display ?? {})
	);
}

export function changedPreferences(keys: ReadonlySet<string>): PreferenceChanges {
	const changes: PreferenceChanges = {};
	for (const key of keys) {
		const field = fields.get(key);
		if (field) {
			const raw = readPreference(key);
			let value: unknown = raw;
			if (field === "language" && !raw) value = "system";
			if (field === "layout" || field === "palette") value = raw === null ? null : decoded(raw);
			if (field === "chatBlur" || field === "chatVisibility") value = Number(raw);
			const checked = trySchema(InterfacePreferencesSchema, { [field]: value });
			if (checked.success) Object.assign(changes, checked.data);
		} else if (isProject(key)) {
			const { display } = projectSettings(key);
			const id = key.slice(projectViewPrefix.length);
			changes.projects = { ...changes.projects, [id]: display && Object.keys(display).length ? display : null };
		} else if (shortcutKeys.includes(key) && !changes.shortcuts) {
			changes.shortcuts = parseShortcutPreferences(
				Object.fromEntries(
					shortcutKeys.map((key) => [key.slice(shortcutPrefix.length), decoded(readPreference(key))]),
				),
			);
		}
	}
	return changes;
}

export function initialPreferences() {
	const keys = [...fields.keys(), ...shortcutKeys, ...projectKeys()].filter((key) => readPreference(key) !== null);
	const initial = changedPreferences(new Set(keys));
	if (initial.wallpaper === "Photo") delete initial.wallpaper;
	return initial;
}

export function applyPreferences(settings: InterfacePreferences) {
	for (const [key, field] of fields) {
		const value = settings[field];
		if (value === undefined || value === null || (field === "language" && value === "system"))
			receivePreference(key, null);
		else receivePreference(key, typeof value === "string" ? value : JSON.stringify(value));
	}
	for (const key of shortcutKeys) {
		const value = settings.shortcuts?.[key.slice(shortcutPrefix.length)];
		receivePreference(key, value === undefined ? null : JSON.stringify(value));
	}
	const ids = new Set([
		...Object.keys(settings.projects ?? {}),
		...projectKeys().map((key) => key.slice(projectViewPrefix.length)),
	]);
	for (const id of ids) {
		const key = projectViewPrefix + id;
		const { workspace } = projectSettings(key);
		const display = settings.projects && Object.hasOwn(settings.projects, id) ? settings.projects[id] : undefined;
		receivePreference(key, workspace !== undefined || display ? JSON.stringify({ ...display, workspace }) : null);
	}
}
