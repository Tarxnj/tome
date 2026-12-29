# packages/kit/src/policy/index.ts

[API index](../../../README.md)

Source: [`packages/kit/src/policy/index.ts`](../../../../../packages/kit/src/policy/index.ts).

## Symbol `Declaration`

Kind: type.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L22).

```ts
type Declaration<T> = {
	readonly [K in keyof T]: Readonly<T[K]>;
};
```

## Symbol `EffectiveSettings`

Kind: type.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L71).

```ts
export type EffectiveSettings<S extends TObject> = {
	readonly values: Static<S>;
	readonly fields: {
		readonly [K in keyof Static<S>]: SettingProvenance;
	};
};
```

Referenced declarations: [`SettingProvenance`](index.md#symbol-settingprovenance).

## Symbol `PluginSetting`

Kind: type.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L23).

```ts
export type PluginSetting = Declaration<Static<typeof PluginSettingSchema>>;
```

Referenced declarations: [`Declaration`](index.md#symbol-declaration), [`PluginSettingSchema`](index.md#symbol-pluginsettingschema).

## Symbol `PluginSettingSchema`

Kind: value.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L9).

```ts
declare const PluginSettingSchema: Type.TUnion<[TObject<{
	type: Type.TLiteral<"boolean">;
	label: Type.TString;
	default: Type.TBoolean;
}>, TObject<{
	type: Type.TLiteral<"integer">;
	label: Type.TString;
	minimum: Type.TInteger;
	maximum: Type.TInteger;
	default: Type.TInteger;
}>, TObject<{
	type: Type.TLiteral<"choice">;
	label: Type.TString;
	default: Type.TString;
	options: Type.TArray<Type.TString>;
}>]>;
```

## Symbol `PolicyDocument`

Kind: type.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L61).

```ts
export type PolicyDocument<S extends PolicySchemas> = {
	readonly version: 1;
	readonly label?: string;
	readonly scopes: {
		readonly [K in keyof S]?: PolicyScope<S[K]>;
	};
};
```

Referenced declarations: [`PolicySchemas`](index.md#symbol-policyschemas), [`PolicyScope`](index.md#symbol-policyscope).

## Symbol `PolicyLocked`

Kind: class.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L143).

```ts
export declare class PolicyLocked extends Error {
	readonly name = "PolicyLocked";
	readonly field: string;
	constructor(field: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/policy/index.ts#L144) |
| `field` | [Source](../../../../../packages/kit/src/policy/index.ts#L145) |
| `constructor` | [Source](../../../../../packages/kit/src/policy/index.ts#L146) |

## Symbol `PolicySchemas`

Kind: type.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L56).

```ts
export type PolicySchemas = Readonly<Record<string, TObject>>;
```

## Symbol `PolicyScope`

Kind: type.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L57).

```ts
export type PolicyScope<S extends TObject> = {
	readonly defaults?: Partial<Static<S>>;
	readonly locks?: Partial<Static<S>>;
};
```

## Symbol `SettingProvenance`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L67).

```ts
export interface SettingProvenance {
	readonly source: SettingSource;
	readonly locked: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `source` | [Source](../../../../../packages/kit/src/policy/index.ts#L68) |
| `locked` | [Source](../../../../../packages/kit/src/policy/index.ts#L69) |

Referenced declarations: [`SettingSource`](index.md#symbol-settingsource).

## Symbol `SettingSource`

Kind: type.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L66).

```ts
export type SettingSource = "default" | "installation" | "policy-default" | "personal" | "policy";
```

## Symbol `assertPolicyChange`

Kind: function.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L153).

```ts
export declare function assertPolicyChange<S extends TObject>(policy: PolicyScope<S> | undefined, patch: Partial<Static<S>>): void;
```

Referenced declarations: [`PolicyScope`](index.md#symbol-policyscope).

## Symbol `pluginSettingsSchema`

Kind: function.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L26).

```ts
export declare function pluginSettingsSchema(input: unknown): {
	fields: Record<string, {
		type: "boolean";
		label: string;
		default: boolean;
	} | {
		type: "integer";
		label: string;
		minimum: number;
		maximum: number;
		default: number;
	} | {
		type: "choice";
		label: string;
		default: string;
		options: string[];
	}>;
	schema: TObject<{
		[k: string]: Type.TBoolean | Type.TEnum<string[]> | Type.TInteger;
	}>;
	defaults: {
		[x: string]: string | number | boolean;
		[x: number]: string | number | boolean;
	};
};
```

## Symbol `policyReader`

Kind: function.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L77).

```ts
export declare function policyReader<const S extends PolicySchemas>(schemas: S): (input: unknown) => PolicyDocument<S>;
```

Referenced declarations: [`PolicyDocument`](index.md#symbol-policydocument), [`PolicySchemas`](index.md#symbol-policyschemas).

## Symbol `resolveSettings`

Kind: function.

[Source declaration](../../../../../packages/kit/src/policy/index.ts#L109).

```ts
export declare function resolveSettings<S extends TObject>(schema: S, policy: PolicyScope<S> | undefined, layers: {
	readonly defaults: Static<S>;
	readonly installation?: Partial<Static<S>>;
	readonly personal?: Partial<Static<S>>;
}): EffectiveSettings<S>;
```

Referenced declarations: [`EffectiveSettings`](index.md#symbol-effectivesettings), [`PolicyScope`](index.md#symbol-policyscope).
