import { type Static, Type } from "typebox";
import { PluginPackageSource, PluginPackageTarget, PluginPackageReview } from "@tome/kit/plugins";
import { readSchema } from "@tome/kit/schema";
import { ModuleAction, ModuleRevision, ModuleRequest, ModuleFailure } from "@tome/kit/protocol";

const sourceText = Type.String({ trim: true, minLength: 1, maxLength: 262144 });
const label = Type.String({ trim: true, minLength: 1, maxLength: 64 });
const id = Type.String({ pattern: "^[a-z][a-z0-9-]{0,63}$" });

const ToolViewDefinition = Type.Object({
	id,
	name: label,
	tool: Type.String({ minLength: 1 }),
	card: Type.Optional(sourceText),
	pane: Type.Optional(sourceText),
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
	html: sourceText,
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

const WorkspaceView = Type.Object(
	{
		name: id,
		apiVersion: Type.Literal(1),
		source: sourceText,
		projectId: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 128 })),
	},
	{ additionalProperties: false },
);
export type WorkspaceView = Static<typeof WorkspaceView>;

// Only structural diagnostics cross the page boundary. Never accept exception text, stacks or page content.
const report = { name: id, revision: ModuleRevision };
const coordinate = Type.Optional(Type.Integer({ minimum: 1, maximum: 1_000_000 }));
export const WorkspaceReportSchema = Type.Union([
	Type.Object({ ...report, state: Type.Literal("loaded") }, { additionalProperties: false }),
	Type.Object(
		{
			...report,
			state: Type.Literal("failed"),
			phase: Type.Enum(["load", "contract", "messages", "translations", "render"]),
			kind: Type.Enum(["Error", "SyntaxError", "ReferenceError", "RangeError", "TypeError"]),
			line: coordinate,
			column: coordinate,
		},
		{ additionalProperties: false },
	),
]);
export type WorkspaceReport = Static<typeof WorkspaceReportSchema>;

export function readWorkspaceViews(input: unknown) {
	const views = readSchema(Type.Array(WorkspaceView), input);
	if (new Set(views.map((view) => view.name)).size !== views.length) throw new Error("Duplicate workspace plugin.");
	return views;
}

const ViewSnapshot = Type.Object({
	revision: Type.String({ pattern: "^[a-f0-9]{64}$" }),
	bundles: Type.Array(Type.Object({ name: id, version: label })),
	ui: Type.Unknown(),
	tools: Type.Unknown(),
	workspaces: Type.Optional(Type.Unknown()),
});

export function readExtensionViews(input: unknown) {
	const { workspaces, ...snapshot } = readSchema(ViewSnapshot, input);
	return {
		...snapshot,
		ui: readUiExtensions(snapshot.ui),
		tools: readToolViews(snapshot.tools),
		...(workspaces !== undefined && { workspaces: readWorkspaceViews(workspaces) }),
	};
}

export function parseUiExtensionFile(source: string): UiExtension {
	const header = /^\s*<!--\s*tome\s+(\{[^\n]*\})\s*-->/.exec(source);
	if (!header?.[1]) throw new Error("Choose an HTML file with a valid extension header.");
	const manifest: unknown = JSON.parse(header[1]);
	if (!manifest || typeof manifest !== "object" || "workspace" in manifest)
		throw new Error("Invalid extension header.");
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

export { ModuleAction, ModuleRevision, ModuleChange } from "@tome/kit/protocol";

export const HostModuleChangeSchema = ModuleRequest;
export type HostModuleChange = Static<typeof HostModuleChangeSchema>;

const stage = PluginPackageReview.properties.stage;
const lastChange = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const PluginInstallRequest = Type.Union([
	Type.Object({ action: Type.Literal("stage"), source: PluginPackageTarget }, { additionalProperties: false }),
	Type.Object(
		{
			action: Type.Literal("install"),
			stage,
			revision: ModuleRevision,
			lastChange,
			group: Type.Optional(ModuleRevision),
		},
		{ additionalProperties: false },
	),
	Type.Object({ action: Type.Literal("discard"), stage }, { additionalProperties: false }),
]);
const reviewedPlugin = { review: PluginPackageReview, code: Type.String() };
export const StagedPlugin = Type.Object({
	...reviewedPlugin,
	lastChange,
	group: Type.Optional(ModuleRevision),
	required: Type.Optional(Type.Array(Type.Object(reviewedPlugin))),
});
export type StagedPlugin = Static<typeof StagedPlugin>;

export const HostModuleSchema = Type.Object({
	authored: Type.Optional(id),
	revision: Type.Optional(ModuleRevision),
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
	lastChange: HostModuleChangeSchema.properties.lastChange,
});
export type HostModule = Static<typeof HostModuleSchema>;

const activeRevision = Type.Union([ModuleRevision, Type.Null()]);
const workerId = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const HostModuleStatusSchema = Type.Object({
	id: ModuleRevision,
	selected: activeRevision,
	active: activeRevision,
	lastChange,
	decision: Type.Union([
		Type.Object({ state: Type.Literal("settled") }),
		Type.Object({ state: Type.Literal("pending"), revision: Type.Optional(ModuleRevision) }),
		Type.Object({
			state: Type.Literal("rejected"),
			revision: Type.Optional(ModuleRevision),
			failure: Type.Optional(ModuleFailure),
		}),
	]),
	workers: Type.Array(
		Type.Union([
			Type.Object(
				{ id: workerId, state: Type.Enum(["retired", "starting", "unreported"]) },
				{ additionalProperties: false },
			),
			Type.Object({ id: workerId, state: Type.Literal("running"), active: ModuleRevision }),
			Type.Object({ id: workerId, state: Type.Literal("inactive"), active: Type.Null() }),
			Type.Object({ id: workerId, state: Type.Enum(["pending", "rejected"]), active: activeRevision }),
		]),
	),
});
export type HostModuleStatus = Static<typeof HostModuleStatusSchema>;

// Use the same label in Settings and in a pending change without revealing folder paths.
export function hostModuleLabel({ id, name }: HostModule, offers: readonly HostModule[]) {
	const other = offers.filter((item) => item.name === name && item.id !== id);
	if (!other.length) return name;
	const prefix = id.slice(0, 8);
	return `${name} · ${other.some((item) => item.id.startsWith(prefix)) ? id : prefix}`;
}

export const managementTools = ["inspect_tome", "manage_plugin", "manage_archive"] as const;
export function isManagementTool(name: string) {
	return managementTools.some((tool) => tool === name);
}

export const PluginRequestSchema = Type.Object(
	{
		action: Type.Enum(["validate", "create", "install", "update", "enable", "disable", "rollback", "remove"]),
		plugin: Type.Union([Type.String({ minLength: 1, maxLength: 128 }), PluginPackageSource]),
		source: Type.Optional(Type.String({ minLength: 1, maxLength: 65536 })),
		workspace: Type.Optional(
			Type.Object(
				{
					source: Type.String({ minLength: 1, maxLength: 65536 }),
					projectId: WorkspaceView.properties.projectId,
				},
				{ additionalProperties: false },
			),
		),
		whenIdle: Type.Optional(Type.Boolean()),
	},
	{ additionalProperties: false },
);
export type PluginRequest = Static<typeof PluginRequestSchema>;

export const DeviceWorkDecisionSchema = Type.Union([
	Type.Object({ action: Type.Enum(["grant", "revoke"]) }, { additionalProperties: false }),
	Type.Object({ action: Type.Literal("cancel"), id: Type.String() }, { additionalProperties: false }),
]);
export type DeviceWorkDecision = Static<typeof DeviceWorkDecisionSchema>;

const change = {
	id: Type.String(),
	plugin: Type.String(),
	moduleId: Type.Optional(ModuleRevision),
	required: Type.Optional(Type.Array(Type.Object({ name: Type.String(), version: Type.String() }))),
	action: ModuleAction,
	revision: Type.Optional(ModuleRevision),
};
export const PluginProgressSchema = Type.Union([
	Type.Object({ ...change, state: Type.Enum(["queued", "applying", "applied", "cancelled"]) }),
	Type.Object({
		...change,
		state: Type.Literal("failed"),
		reason: Type.Enum(["changed", "rejected"]),
		detail: Type.Optional(Type.String()),
	}),
]);
export type PluginProgress = Static<typeof PluginProgressSchema>;
export const DeviceWorkStatusSchema = Type.Object({
	available: Type.Boolean(),
	granted: Type.Boolean(),
	changes: Type.Array(PluginProgressSchema),
});
export type DeviceWorkStatus = Static<typeof DeviceWorkStatusSchema>;
