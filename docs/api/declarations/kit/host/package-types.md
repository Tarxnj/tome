# packages/kit/src/host/package-types.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/package-types.ts`](../../../../../packages/kit/src/host/package-types.ts).

## Symbol `PluginPackageReview`

Kind: value.

[Source declaration](../../../../../packages/kit/src/host/package-types.ts#L66).

```ts
declare const PluginPackageReview: Type.TObject<{
	stage: Type.TString;
	id: Type.TString;
	revision: Type.TString;
	moduleRevision: Type.TString;
	requiredPlugins: Type.TOptional<Type.TArray<Type.TObject<{
		name: Type.TString;
		minimumVersion: Type.TOptional<Type.TString>;
		id: Type.TString;
		source: Type.TUnion<[Type.TObject<{
			kind: Type.TLiteral<"npm">;
			name: Type.TString;
			version: Type.TString;
			plugin: Type.TOptional<Type.TString>;
			registry: Type.TOptional<Type.TString>;
		}>, Type.TObject<{
			kind: Type.TLiteral<"git">;
			repository: Type.TString;
			plugin: Type.TOptional<Type.TString>;
			commit: Type.TString;
		}>]>;
	}>>>;
	lockRevision: Type.TString;
	filesRevision: Type.TString;
	source: Type.TUnion<[Type.TObject<{
		kind: Type.TLiteral<"npm">;
		name: Type.TString;
		version: Type.TString;
		plugin: Type.TOptional<Type.TString>;
		registry: Type.TOptional<Type.TString>;
	}>, Type.TObject<{
		kind: Type.TLiteral<"git">;
		repository: Type.TString;
		plugin: Type.TOptional<Type.TString>;
		commit: Type.TString;
	}>]>;
	ref: Type.TOptional<Type.TObject<{
		kind: Type.TUnion<[Type.TLiteral<"branch">, Type.TLiteral<"tag">]>;
		name: Type.TString;
	}>>;
	name: Type.TString;
	version: Type.TString;
	entry: Type.TString;
	dependencies: Type.TArray<Type.TObject<{
		path: Type.TString;
		name: Type.TString;
		version: Type.TString;
		integrity: Type.TString;
		optional: Type.TBoolean;
	}>>;
	skippedScripts: Type.TArray<Type.TObject<{
		package: Type.TString;
		names: Type.TArray<Type.TString>;
	}>>;
}>;

export type PluginPackageReview = Static<typeof PluginPackageReview>;
```

## Symbol `PluginPackageSource`

Kind: value.

[Source declaration](../../../../../packages/kit/src/host/package-types.ts#L18).

```ts
declare const PluginPackageSource: Type.TUnion<[Type.TObject<{
	kind: Type.TLiteral<"npm">;
	name: Type.TString;
	version: Type.TString;
	plugin: Type.TOptional<Type.TString>;
	registry: Type.TOptional<Type.TString>;
}>, Type.TObject<{
	kind: Type.TLiteral<"git">;
	repository: Type.TString;
	plugin: Type.TOptional<Type.TString>;
	commit: Type.TString;
}>]>;

export type PluginPackageSource = Static<typeof PluginPackageSource>;
```

## Symbol `PluginPackageTarget`

Kind: value.

[Source declaration](../../../../../packages/kit/src/host/package-types.ts#L40).

```ts
declare const PluginPackageTarget: Type.TUnion<[Type.TUnion<[Type.TObject<{
	kind: Type.TLiteral<"npm">;
	name: Type.TString;
	version: Type.TString;
	plugin: Type.TOptional<Type.TString>;
	registry: Type.TOptional<Type.TString>;
}>, Type.TObject<{
	kind: Type.TLiteral<"git">;
	repository: Type.TString;
	plugin: Type.TOptional<Type.TString>;
	commit: Type.TString;
}>]>, Type.TObject<{
	kind: Type.TLiteral<"git">;
	repository: Type.TString;
	plugin: Type.TOptional<Type.TString>;
	branch: Type.TString;
}>, Type.TObject<{
	kind: Type.TLiteral<"git">;
	repository: Type.TString;
	plugin: Type.TOptional<Type.TString>;
	tag: Type.TString;
}>]>;

export type PluginPackageTarget = Static<typeof PluginPackageTarget>;
```
