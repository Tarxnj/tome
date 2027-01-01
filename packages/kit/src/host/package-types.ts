import { type Static, Type } from "typebox";

const digest = Type.String({ pattern: "^[a-f0-9]{64}$" });
export const minimumVersion = /^[0-9]+\.[0-9]+\.[0-9]+$/;
export const exactVersion = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const version = Type.String({ pattern: exactVersion.source });
const packageName = Type.String({ pattern: "^(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$", maxLength: 214 });
const pluginName = Type.String({ pattern: "^[a-z][a-z0-9-]{0,63}$" });
const plugin = Type.Optional(pluginName);
const git = {
	kind: Type.Literal("git"),
	repository: Type.String({ minLength: 1, maxLength: 4096 }),
	plugin,
};
const refName = Type.String({ minLength: 1, maxLength: 255, pattern: "^(?!-)[^\\x00-\\x20\\x7f]+$" });

/** An exact package version or repository commit. Staging never evaluates its code. */
export const PluginPackageSource = Type.Union([
	Type.Object(
		{
			kind: Type.Literal("npm"),
			name: packageName,
			version,
			plugin,
			registry: Type.Optional(Type.String({ maxLength: 2048 })),
		},
		{ additionalProperties: false },
	),
	Type.Object(
		{
			...git,
			commit: Type.String({ pattern: "^[a-f0-9]{40}$" }),
		},
		{ additionalProperties: false },
	),
]);
export type PluginPackageSource = Static<typeof PluginPackageSource>;

/** A staging request. Branches and tags resolve to a commit before review. */
export const PluginPackageTarget = Type.Union([
	PluginPackageSource,
	Type.Object({ ...git, branch: refName }, { additionalProperties: false }),
	Type.Object({ ...git, tag: refName }, { additionalProperties: false }),
]);
export type PluginPackageTarget = Static<typeof PluginPackageTarget>;

const requirement = {
	name: pluginName,
	minimumVersion: Type.Optional(Type.String({ pattern: minimumVersion.source, maxLength: 64 })),
};
export const PackageRequirements = Type.Array(
	Type.Object(
		{
			...requirement,
			source: Type.Union([
				PluginPackageSource,
				Type.Object({ kind: Type.Literal("sibling"), plugin: pluginName }, { additionalProperties: false }),
			]),
		},
		{ additionalProperties: false },
	),
	{ maxItems: 32 },
);

/** The complete review bound to the source pin, dependency lock and executable bytes. */
export const PluginPackageReview = Type.Object(
	{
		stage: Type.String({ pattern: "^[a-f0-9-]{36}$" }),
		id: digest,
		revision: digest,
		moduleRevision: digest,
		requiredPlugins: Type.Optional(
			Type.Array(
				Type.Object({ ...requirement, id: digest, source: PluginPackageSource }, { additionalProperties: false }),
				{ maxItems: 32 },
			),
		),
		lockRevision: digest,
		filesRevision: digest,
		source: PluginPackageSource,
		ref: Type.Optional(
			Type.Object(
				{
					kind: Type.Union([Type.Literal("branch"), Type.Literal("tag")]),
					name: refName,
				},
				{ additionalProperties: false },
			),
		),
		name: packageName,
		version,
		entry: Type.String({ minLength: 1, maxLength: 1024 }),
		dependencies: Type.Array(
			Type.Object({
				path: Type.String(),
				name: packageName,
				version,
				integrity: Type.String(),
				optional: Type.Boolean(),
			}),
		),
		skippedScripts: Type.Array(Type.Object({ package: Type.String(), names: Type.Array(Type.String()) })),
	},
	{ additionalProperties: false },
);
export type PluginPackageReview = Static<typeof PluginPackageReview>;
