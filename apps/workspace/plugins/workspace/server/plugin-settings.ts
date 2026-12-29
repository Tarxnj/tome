import { isDeepStrictEqual } from "node:util";
import { HttpError, parseSchema } from "@tome/kit/http";
import { assertPolicyChange, pluginSettingsSchema, resolveSettings, type PolicyDocument } from "@tome/kit/policy";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { trySchema } from "@tome/kit/schema";
import type { ManagedPolicyInfo, PluginSettingInfo } from "@tome/shared";
import { Type } from "typebox";
import type { AppExtension } from "../../../src/extensions/app-registry.js";

type Declaration = ReturnType<typeof pluginSettingsSchema>;
export type SettingsPlugin = Pick<AppExtension, "name" | "managedSettings">;
export type PluginSchemas = Record<`plugin:${string}`, Declaration["schema"]>;
type Personal = Partial<Declaration["defaults"]>;
type Preference = { plugin: string; field: string; value: string };
type Scopes = () => PolicyDocument<PluginSchemas>["scopes"];

/** A host freezes its field declarations at startup. Only the policy and personal choices change while running. */
export class PluginPreferences {
	readonly schemas: PluginSchemas = Object.create(null);
	readonly #plugins = new Map<string, Declaration>();
	readonly #scopes: Scopes;

	constructor(plugins: readonly SettingsPlugin[], scopes: Scopes) {
		this.#scopes = scopes;
		for (const plugin of plugins) {
			if (plugin.managedSettings === undefined) continue;
			const declaration = pluginSettingsSchema(plugin.managedSettings);
			this.#plugins.set(plugin.name, declaration);
			this.schemas[`plugin:${plugin.name}`] = declaration.schema;
		}
	}

	get available() {
		return this.#plugins.size > 0;
	}

	checkReplacement(plugin: SettingsPlugin) {
		const replacement =
			plugin.managedSettings === undefined ? undefined : pluginSettingsSchema(plugin.managedSettings);
		if (!isDeepStrictEqual(this.#plugins.get(plugin.name)?.fields, replacement?.fields))
			throw new Error("Changing managed plugin settings requires a host restart.");
	}

	#declaration(name: string) {
		const plugin = this.#plugins.get(name);
		if (!plugin) throw new HttpError(404, "Unknown plugin settings.");
		return plugin;
	}

	async #personal(tx: SqliteExecutor, name?: string) {
		const rows =
			name === undefined
				? await tx.all<Preference>("SELECT plugin,field,value FROM tome_app_plugin_preferences")
				: await tx.all<Preference>(
						"SELECT plugin,field,value FROM tome_app_plugin_preferences WHERE plugin=?",
						name,
					);
		const personal = new Map<string, Personal>();
		for (const { plugin, field, value } of rows) {
			const fields = this.#plugins.get(plugin)?.schema.properties;
			const schema = fields && Object.hasOwn(fields, field) && fields[field];
			if (!schema) continue;
			const choice = trySchema(schema, JSON.parse(value));
			// A newer plugin can drop a field or tighten its bounds without losing the user's earlier choice.
			if (!choice.success) continue;
			const values = personal.get(plugin) ?? {};
			values[field] = choice.data;
			personal.set(plugin, values);
		}
		return personal;
	}

	async read(tx: SqliteExecutor, name: string) {
		const { schema, defaults } = this.#declaration(name);
		const personal = (await this.#personal(tx, name)).get(name) ?? {};
		return resolveSettings(schema, this.#scopes()[`plugin:${name}`], { defaults, personal }).values;
	}

	async info(tx: SqliteExecutor): Promise<NonNullable<ManagedPolicyInfo["plugins"]>> {
		const choices = await this.#personal(tx);
		const scopes = this.#scopes();
		const result: NonNullable<ManagedPolicyInfo["plugins"]> = Object.create(null);
		for (const [name, { schema, defaults, fields }] of this.#plugins) {
			const resolved = resolveSettings(schema, scopes[`plugin:${name}`], {
				defaults,
				personal: choices.get(name) ?? {},
			});
			const settings: Record<string, PluginSettingInfo> = Object.create(null);
			for (const [field, definition] of Object.entries(fields)) {
				const value = resolved.values[field];
				const source = resolved.fields[field];
				if (value === undefined || !source) throw new Error("Incomplete plugin settings.");
				settings[field] = { definition: structuredClone(definition), value, ...source };
			}
			result[name] = settings;
		}
		return result;
	}

	async update(tx: SqliteExecutor, name: string, input: unknown) {
		const { schema } = this.#declaration(name);
		const fields = Object.fromEntries(
			Object.entries(schema.properties).map(([key, property]) => [
				key,
				Type.Optional(Type.Union([property, Type.Null()])),
			]),
		);
		const changes = Type.Object(fields, { additionalProperties: false, minProperties: 1 });
		const patch = parseSchema(changes, input);
		const scope = this.#scopes()[`plugin:${name}`];
		assertPolicyChange<typeof changes>(scope, patch);
		for (const [field, value] of Object.entries(patch)) {
			if (scope?.locks && Object.hasOwn(scope.locks, field)) continue;
			if (value === null)
				await tx.run("DELETE FROM tome_app_plugin_preferences WHERE plugin=? AND field=?", name, field);
			else
				await tx.run(
					`INSERT INTO tome_app_plugin_preferences(plugin,field,value) VALUES(?,?,?)
					ON CONFLICT(plugin,field) DO UPDATE SET value=excluded.value`,
					name,
					field,
					JSON.stringify(value),
				);
		}
	}
}
