import { Type, type Static } from "typebox";
import { readSchema } from "@tome/kit/schema";
import { PluginSettingSchema } from "@tome/kit/policy";
import {
	maxShortcutBindings,
	parseShortcutPreferences,
	resolveShortcuts,
	shortcutActions,
	shortcutBindings,
	shortcutConflict,
	shortcutDefinition,
	readShortcutChoice,
	type ShortcutBinding,
	type ShortcutLayers,
	type ShortcutProblem,
	type ShortcutOverrides,
	type ShortcutAction,
} from "./shortcuts.js";

const combination = Type.String({ maxLength: 64 });
const binding = Type.Union([
	combination,
	Type.Array(combination, { minItems: 1, maxItems: maxShortcutBindings }),
	Type.Null(),
]);
export const ShortcutBindingsSchema = Type.Partial(
	Type.Object({
		palette: binding,
		newChat: binding,
		terminal: binding,
		shortcuts: binding,
		home: binding,
		settings: binding,
		focusMessage: binding,
		sendMessage: binding,
		followUp: binding,
		quote: binding,
		saveFile: binding,
	} satisfies Record<
		Exclude<ShortcutAction, Extract<(typeof shortcutActions)[number], { fixed: true }>["id"]>,
		typeof binding
	>),
	{ additionalProperties: false },
);
export const ShortcutFileSchema = Type.Object(
	{
		version: Type.Literal(1),
		bindings: ShortcutBindingsSchema,
	},
	{ additionalProperties: false },
);

/** Installation and policy files must be valid in full. */
export function readShortcutBindings(input: unknown): ShortcutOverrides {
	const values = readSchema(ShortcutBindingsSchema, input);
	const parsed = parseShortcutPreferences(values);
	if (Object.keys(parsed).length !== Object.keys(values).length) throw new Error("A shortcut is reserved or invalid.");
	return parsed;
}
export function readShortcutFile(input: unknown) {
	const file = readSchema(ShortcutFileSchema, input);
	return readShortcutBindings(file.bindings);
}
const importFile = Type.Object(
	{
		version: ShortcutFileSchema.properties.version,
		bindings: Type.Record(Type.String(), Type.Unknown()),
	},
	{ additionalProperties: false },
);

type ImportRow = {
	name: string;
	value: unknown;
	id?: ShortcutAction;
	binding?: ShortcutBinding;
	issue?: ShortcutProblem | { kind: "locked" };
};

export function previewShortcutImport(input: unknown, layers: ShortcutLayers, skip: ReadonlySet<string> = new Set()) {
	const file = readSchema(importFile, input);
	const changes: ShortcutOverrides = {};
	const rows: ImportRow[] = Object.entries(file.bindings).map(([name, value]) => {
		const id = shortcutActions.find((item) => item.id === name)?.id;
		if (!id) return { name, value, issue: { kind: "invalid" } };
		if (shortcutDefinition(id).fixed || layers.locks?.[id] !== undefined)
			return { name, value, id, issue: { kind: "locked" } };
		const choice = readShortcutChoice(id, value);
		if (choice.kind !== "valid") return { name, value, id, issue: choice };
		if (!skip.has(name)) changes[id] = choice.binding;
		return { name, value, id, binding: choice.binding };
	});
	let replace = rows.every((row) => !row.issue && !skip.has(row.name));
	// Skipping a row restores its previous binding. That can block a different row.
	for (;;) {
		const candidate = {
			...layers.installation,
			...layers.defaults,
			...(!replace && layers.personal),
			...changes,
			...layers.locks,
		};
		let conflict = false;
		for (const row of rows) {
			const id = row.id;
			if (!id || changes[id] === undefined) continue;
			for (const key of shortcutBindings(id, changes)) {
				const action = shortcutConflict(id, key, candidate, "mac") ?? shortcutConflict(id, key, candidate, "other");
				if (!action) continue;
				conflict = true;
				if (!replace) {
					row.issue = { kind: "conflict", action };
					delete changes[id];
				}
				break;
			}
		}
		if (!conflict) return { replace, rows, changes };
		replace = false;
	}
}

export function checkShortcutConflicts(overrides: ShortcutOverrides) {
	for (const platform of ["mac", "other"] as const) {
		const { fields } = resolveShortcuts({ personal: overrides }, platform);
		for (const [id, field] of Object.entries(fields)) {
			const conflict = field.conflict ?? field.blockedBy;
			if (conflict) throw new Error(`Shortcut ${id} conflicts with ${conflict} on ${platform}.`);
		}
	}
}

const source = Type.Enum(["default", "installation", "policy-default", "personal", "policy"]);
const pluginField = Type.Object({
	definition: PluginSettingSchema,
	value: Type.Union([Type.Boolean(), Type.Integer(), Type.String()]),
	source,
	locked: Type.Boolean(),
});
export type PluginSettingInfo = Static<typeof pluginField>;
export const ManagedPolicyInfoSchema = Type.Object({
	configured: Type.Boolean(),
	label: Type.Optional(Type.String()),
	status: Type.Enum(["current", "stale"]),
	error: Type.Optional(Type.String()),
	workspace: Type.Record(Type.String(), Type.Object({ source, locked: Type.Boolean() })),
	plugins: Type.Optional(Type.Record(Type.String(), Type.Record(Type.String(), pluginField))),
	shortcuts: Type.Object({
		installation: ShortcutBindingsSchema,
		defaults: ShortcutBindingsSchema,
		locks: ShortcutBindingsSchema,
	}),
});
export type ManagedPolicyInfo = Static<typeof ManagedPolicyInfoSchema>;
