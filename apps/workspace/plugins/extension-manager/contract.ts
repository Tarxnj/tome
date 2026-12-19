import { type Static, Type } from "typebox";
import { readSchema } from "../../src/contracts/schema-validation.js";

const html = Type.String({ trim: true, minLength: 1, maxLength: 262144 });
const label = Type.String({ trim: true, minLength: 1, maxLength: 64 });
const id = Type.String({ pattern: "^[a-z][a-z0-9-]{0,63}$" });

const ToolViewDefinition = Type.Object({
	id,
	name: label,
	tool: Type.String({ minLength: 1 }),
	card: Type.Optional(html),
	pane: Type.Optional(html),
});
export type ToolView = Static<typeof ToolViewDefinition>;

export function readToolViews(input: unknown): ToolView[] {
	const entries = readSchema(Type.Array(ToolViewDefinition), input);
	const ids = new Set(["changes"]);
	for (const entry of entries) {
		if (!entry.card && !entry.pane) throw new Error("A tool view needs a card or pane.");
		if (ids.has(entry.id)) throw new Error(`Duplicate or reserved tool view “${entry.id}”.`);
		ids.add(entry.id);
	}
	return entries;
}

const View = Type.Enum(["panel", "widget", "settings"]);
export type UiView = Static<typeof View>;
export const OptionalAppSchema = Type.Object({
	name: Type.String(),
	title: Type.String(),
	active: Type.Boolean(),
	enabled: Type.Boolean(),
});
export type OptionalApp = Static<typeof OptionalAppSchema>;

const Definition = Type.Object({
	id,
	name: label,
	views: Type.Array(View, { minItems: 1, maxItems: 3, uniqueItems: true }),
	html,
});
export type UiExtension = Omit<Static<typeof Definition>, "views"> & { readonly views: readonly UiView[] };

export function readUiExtensions(input: unknown): UiExtension[] {
	const entries = readSchema(Type.Array(Definition), input);
	const ids = new Set<string>();
	for (const { id } of entries) {
		if (ids.has(id)) throw new Error(`Duplicate UI extension “${id}”.`);
		ids.add(id);
	}
	return entries;
}

const ViewSnapshot = Type.Object({
	revision: Type.String({ pattern: "^[a-f0-9]{64}$" }),
	bundles: Type.Array(Type.Object({ name: id, version: label })),
	ui: Type.Unknown(),
	tools: Type.Unknown(),
});

export function readExtensionViews(input: unknown) {
	const snapshot = readSchema(ViewSnapshot, input);
	return { ...snapshot, ui: readUiExtensions(snapshot.ui), tools: readToolViews(snapshot.tools) };
}

export function parseUiExtensionFile(source: string): UiExtension {
	const header = /^\s*<!--\s*tome\s+(\{[^\n]*\})\s*-->/.exec(source);
	if (!header?.[1]) throw new Error("Choose an HTML file with a valid extension header.");
	const manifest: unknown = JSON.parse(header[1]);
	if (!manifest || typeof manifest !== "object") throw new Error("Invalid extension header.");
	return readSchema(Definition, { ...manifest, html: source.slice(header[0].length) });
}

export const AppServiceSchema = Type.Object({
	name: Type.String(),
	version: Type.Optional(Type.String()),
	apiVersion: Type.Literal(1),
	source: Type.Enum(["builtin", "host"]),
	requires: Type.Immutable(Type.Array(Type.String())),
	reload: Type.Enum(["live", "restart"]),
	revision: Type.Number(),
	access: Type.Immutable(Type.Array(Type.String())),
});
export type AppService = Static<typeof AppServiceSchema>;

export { ModuleAction, ModuleRevision, ModuleChange } from "@tome/spine/protocol";

export const HostModuleSchema = Type.Object({
	id: Type.String(),
	name: Type.String(),
	enabled: Type.Boolean(),
	installed: Type.Boolean(),
	available: Type.Boolean(),
	update: Type.Boolean(),
	version: Type.Optional(Type.String()),
	sourceRevision: Type.Optional(Type.String()),
	buildError: Type.Optional(Type.String()),
	previous: Type.Optional(Type.Object({ hash: Type.String(), version: Type.Optional(Type.String()) })),
	lastChange: Type.Optional(Type.Number()),
});
export type HostModule = Static<typeof HostModuleSchema>;
