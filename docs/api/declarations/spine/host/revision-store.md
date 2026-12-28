# packages/spine/src/host/revision-store.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/revision-store.ts`](../../../../../packages/spine/src/host/revision-store.ts).

## Symbol `BuildInputs`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/revision-store.ts#L33).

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

[Source declaration](../../../../../packages/spine/src/host/revision-store.ts#L43).

```ts
export type ModuleSelection = Static<typeof Selection>;
```

Referenced declarations: [`Selection`](revision-store.md#symbol-selection).

## Symbol `RevisionStore`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/revision-store.ts#L46).

```ts
export declare class RevisionStore {
	constructor(dataDir: string);
	read(id: string): {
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
		};
		history?: {
			number: number;
			at: number;
			action: "disable" | "enable" | "install" | "remove" | "rollback" | "update";
			outcome: "applied" | "failed";
			revision?: string;
			version?: string;
			reason?: string;
		}[];
	} | undefined;
	file(id: string, hash: string): string;
	verify(path: string, hash: string): void;
	/** Recognize a staged file and check its contents before the application loads code. */
	isStaged(path: string): boolean;
	stage(id: string, source: string): string;
	publish(id: string, selected: ModuleSelection, event: Omit<ModuleChange, "number" | "at">): void;
	clean(id: string, keep?: ModuleSelection): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/spine/src/host/revision-store.ts#L48) |
| `read` | [Source](../../../../../packages/spine/src/host/revision-store.ts#L52) |
| `file` | [Source](../../../../../packages/spine/src/host/revision-store.ts#L63) |
| `verify` | [Source](../../../../../packages/spine/src/host/revision-store.ts#L69) |
| `isStaged` | [Source](../../../../../packages/spine/src/host/revision-store.ts#L74) |
| `stage` | [Source](../../../../../packages/spine/src/host/revision-store.ts#L82) |
| `publish` | [Source](../../../../../packages/spine/src/host/revision-store.ts#L93) |
| `clean` | [Source](../../../../../packages/spine/src/host/revision-store.ts#L133) |

Referenced declarations: [`ModuleChange`](../transport/protocol.md#symbol-modulechange), [`ModuleSelection`](revision-store.md#symbol-moduleselection).

## Symbol `Selection`

Kind: value.

[Source declaration](../../../../../packages/spine/src/host/revision-store.ts#L35).

```ts
declare const Selection: Type.TObject<{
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
	}>>;
	history: Type.TOptional<Type.TArray<Type.TObject<{
		number: Type.TInteger;
		at: Type.TInteger;
		action: Type.TEnum<["install", "update", "enable", "disable", "rollback", "remove"]>;
		outcome: Type.TEnum<["applied", "failed"]>;
		revision: Type.TOptional<Type.TString>;
		version: Type.TOptional<Type.TString>;
		reason: Type.TOptional<Type.TString>;
	}>>>;
}>;
```

## Symbol `sha256Hex`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/revision-store.ts#L19).

```ts
export declare function sha256Hex(source: string): string;
```
