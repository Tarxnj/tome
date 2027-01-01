# packages/kit/src/host/revision-store.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/revision-store.ts`](../../../../../packages/kit/src/host/revision-store.ts).

## Symbol `BuildInputs`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/revision-store.ts#L50).

```ts
export type BuildInputs = Static<typeof BuildInputs>;

declare const BuildInputs: Type.TObject<{
	hash: Type.TString;
	context: Type.TOptional<Type.TString>;
	directFiles: Type.TOptional<Type.TBoolean>;
	files: Type.TArray<Type.TObject<{
		path: Type.TString;
		hash: Type.TString;
	}>>;
}>;
```

## Symbol `ModuleSelection`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/revision-store.ts#L73).

```ts
export type ModuleSelection = Static<typeof Selection>;
```

Referenced declarations: [`Selection`](revision-store.md#symbol-selection).

## Symbol `RevisionStore`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/revision-store.ts#L76).

```ts
export declare class RevisionStore {
	constructor(dataDir: string);
	read(id: string): {
		release?: {
			version: string;
			requires: {
				id: string;
				name: string;
				minimumVersion?: string;
			}[];
		};
		build?: {
			hash: string;
			context?: string;
			directFiles?: boolean;
			files: {
				path: string;
				hash: string;
			}[];
		};
		hash?: string;
		version?: string;
		enabled: boolean;
		previous?: {
			hash: string;
			version?: string;
			release?: {
				version: string;
				requires: {
					id: string;
					name: string;
					minimumVersion?: string;
				}[];
			};
		};
		history?: {
			number: number;
			at: number;
			action: "disable" | "enable" | "install" | "remove" | "rollback" | "update";
			outcome: "applied" | "failed";
			revision?: string;
			version?: string;
			failure?: "activation" | "save" | "source" | "stale" | "validation";
			reason?: string;
		}[];
	} | undefined;
	file(id: string, hash: string): string;
	verify(path: string, hash: string): void;
	/** Verify a staged file and identify the revision without exposing its path. */
	stagedRevision(path: string): LoadedModule | undefined;
	isStaged(path: string): boolean;
	stage(id: string, source: string): string;
	/** Retain the active selection when recording a rejected change. A reporting failure never masks the original error. */
	recordFailure(id: string, selected: ModuleSelection, action: ModuleAction, failure: ModuleFailure, attempt?: Pick<ModuleSelection, "hash" | "version">): void;
	publish(id: string, selected: ModuleSelection, event: Omit<ModuleChange, "number" | "at">): void;
	clean(id: string, keep?: ModuleSelection): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L78) |
| `read` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L82) |
| `file` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L93) |
| `verify` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L99) |
| `stagedRevision` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L104) |
| `isStaged` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L112) |
| `stage` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L116) |
| `recordFailure` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L127) |
| `publish` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L149) |
| `clean` | [Source](../../../../../packages/kit/src/host/revision-store.ts#L189) |

Referenced declarations: [`LoadedModule`](../transport/protocol.md#symbol-loadedmodule), [`ModuleAction`](../transport/protocol.md#symbol-moduleaction), [`ModuleChange`](../transport/protocol.md#symbol-modulechange), [`ModuleFailure`](../transport/protocol.md#symbol-modulefailure), [`ModuleSelection`](revision-store.md#symbol-moduleselection).

## Symbol `Selection`

Kind: value.

[Source declaration](../../../../../packages/kit/src/host/revision-store.ts#L62).

```ts
declare const Selection: Type.TObject<{
	release: Type.TOptional<Type.TObject<{
		version: Type.TString;
		requires: Type.TArray<Type.TObject<{
			id: Type.TString;
			name: Type.TString;
			minimumVersion: Type.TOptional<Type.TString>;
		}>>;
	}>>;
	build: Type.TOptional<Type.TObject<{
		hash: Type.TString;
		context: Type.TOptional<Type.TString>;
		directFiles: Type.TOptional<Type.TBoolean>;
		files: Type.TArray<Type.TObject<{
			path: Type.TString;
			hash: Type.TString;
		}>>;
	}>>;
	hash: Type.TOptional<Type.TString>;
	version: Type.TOptional<Type.TString>;
	enabled: Type.TBoolean;
	previous: Type.TOptional<Type.TObject<{
		hash: Type.TString;
		version: Type.TOptional<Type.TString>;
		release: Type.TOptional<Type.TObject<{
			version: Type.TString;
			requires: Type.TArray<Type.TObject<{
				id: Type.TString;
				name: Type.TString;
				minimumVersion: Type.TOptional<Type.TString>;
			}>>;
		}>>;
	}>>;
	history: Type.TOptional<Type.TArray<Type.TObject<{
		number: Type.TInteger;
		at: Type.TInteger;
		action: Type.TEnum<["install", "update", "enable", "disable", "rollback", "remove"]>;
		outcome: Type.TEnum<["applied", "failed"]>;
		revision: Type.TOptional<Type.TString>;
		version: Type.TOptional<Type.TString>;
		failure: Type.TOptional<Type.TEnum<["source", "stale", "validation", "activation", "save"]>>;
		reason: Type.TOptional<Type.TString>;
	}>>>;
}>;
```

## Symbol `sha256Hex`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/revision-store.ts#L36).

```ts
export declare function sha256Hex(source: string): string;
```
