import { Type, type Static, type TObject, type TProperties } from "typebox";
import { jsonEqual } from "../json.ts";
import { readJsonSchema } from "../transport/schema.ts";

const strict = { additionalProperties: false };
const label = Type.String({ minLength: 1, maxLength: 96, trim: true, pattern: "^[^\\p{Cc}\\p{Cf}]+$" });
const integer = Type.Integer({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER });
/** A public field that a host can display and validate without running plugin code in the client. */
export const PluginSettingSchema = Type.Union([
	Type.Object({ type: Type.Literal("boolean"), label, default: Type.Boolean() }, strict),
	Type.Object({ type: Type.Literal("integer"), label, minimum: integer, maximum: integer, default: integer }, strict),
	Type.Object(
		{
			type: Type.Literal("choice"),
			label,
			default: label,
			options: Type.Array(label, { minItems: 1, maxItems: 64, uniqueItems: true }),
		},
		strict,
	),
]);
type Declaration<T> = { readonly [K in keyof T]: Readonly<T[K]> };
export type PluginSetting = Declaration<Static<typeof PluginSettingSchema>>;

/** Validate a plugin's declaration and derive one strict schema for policy, stored preferences and effective values. */
export function pluginSettingsSchema(input: unknown) {
	const fields = readJsonSchema(
		Type.Record(Type.String({ pattern: "^[a-z][a-zA-Z0-9_-]{0,63}$" }), PluginSettingSchema, {
			...strict,
			minProperties: 1,
			maxProperties: 64,
		}),
		input,
	);
	const properties = Object.fromEntries(
		Object.entries(fields).map(([name, field]) => {
			if (Object.hasOwn(Object.prototype, name)) throw new Error("Reserved plugin setting name.");
			const schema =
				field.type === "boolean"
					? Type.Boolean()
					: field.type === "integer"
						? Type.Integer({ minimum: field.minimum, maximum: field.maximum })
						: Type.Enum(field.options);
			return [name, schema] as const;
		}),
	);
	const schema = Type.Object(properties, strict);
	const defaults = readJsonSchema(
		schema,
		Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.default])),
	);
	return { fields, schema, defaults };
}

/** A plugin owns the schema for one scope of administrator-managed settings. */
export type PolicySchemas = Readonly<Record<string, TObject>>;
export type PolicyScope<S extends TObject> = {
	readonly defaults?: Partial<Static<S>>;
	readonly locks?: Partial<Static<S>>;
};
export type PolicyDocument<S extends PolicySchemas> = {
	readonly version: 1;
	readonly label?: string;
	readonly scopes: { readonly [K in keyof S]?: PolicyScope<S[K]> };
};
export type SettingSource = "default" | "installation" | "policy-default" | "personal" | "policy";
export interface SettingProvenance {
	readonly source: SettingSource;
	readonly locked: boolean;
}
export type EffectiveSettings<S extends TObject> = {
	readonly values: Static<S>;
	readonly fields: { readonly [K in keyof Static<S>]: SettingProvenance };
};

/** Parse a complete policy atomically. Unknown scopes and fields are errors. */
export function policyReader<const S extends PolicySchemas>(schemas: S) {
	const scopes: TProperties = Object.create(null);
	for (const [name, schema] of Object.entries(schemas)) {
		const partial: TProperties = Object.create(null);
		for (const [field, prop] of Object.entries(schema.properties)) {
			const rest = { ...prop };
			Reflect.deleteProperty(rest, "default");
			partial[field] = Type.Optional(rest);
		}
		const fields = Type.Object(partial, { additionalProperties: false });
		scopes[name] = Type.Optional(
			Type.Object(
				{
					defaults: Type.Optional(fields),
					locks: Type.Optional(fields),
				},
				{ additionalProperties: false },
			),
		);
	}
	const document = Type.Object(
		{
			version: Type.Literal(1),
			label: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 80 })),
			scopes: Type.Object(scopes, { additionalProperties: false }),
		},
		{ additionalProperties: false },
	);
	return (input: unknown): PolicyDocument<S> => readJsonSchema(document, input) as PolicyDocument<S>;
}

/** Resolve each declared field. Administrator locks always win, including false and null. */
export function resolveSettings<S extends TObject>(
	schema: S,
	policy: PolicyScope<S> | undefined,
	layers: {
		readonly defaults: Static<S>;
		readonly installation?: Partial<Static<S>>;
		readonly personal?: Partial<Static<S>>;
	},
): EffectiveSettings<S> {
	const values: Record<string, unknown> = Object.create(null);
	const fields: Record<string, SettingProvenance> = Object.create(null);
	const ordered = [
		["default", layers.defaults],
		["installation", layers.installation],
		["policy-default", policy?.defaults],
		["personal", layers.personal],
		["policy", policy?.locks],
	] as const;
	for (const key of Object.keys(schema.properties)) {
		let source: SettingSource = "default";
		for (const [name, layer] of ordered) {
			if (!layer || !Object.hasOwn(layer, key) || Reflect.get(layer, key) === undefined) continue;
			values[key] = Reflect.get(layer, key);
			source = name;
		}
		fields[key] = { source, locked: source === "policy" };
	}
	return {
		values: readJsonSchema(schema, values),
		fields: fields as EffectiveSettings<S>["fields"],
	};
}

/** A caller attempted to change a setting owned by an administrator. */
export class PolicyLocked extends Error {
	override readonly name = "PolicyLocked";
	readonly field: string;
	constructor(field: string) {
		super(`The administrator manages ${field}.`);
		this.field = field;
	}
}

/** Enforce a policy at the host mutation boundary, before persisting any part of a patch. */
export function assertPolicyChange<S extends TObject>(policy: PolicyScope<S> | undefined, patch: Partial<Static<S>>) {
	for (const [key, value] of Object.entries(patch)) {
		if (policy?.locks && Object.hasOwn(policy.locks, key) && !jsonEqual(Reflect.get(policy.locks, key), value))
			throw new PolicyLocked(key);
	}
}
