# packages/kit/src/sqlite/plugin-archive.ts

[API index](../../../README.md)

Source: [`packages/kit/src/sqlite/plugin-archive.ts`](../../../../../packages/kit/src/sqlite/plugin-archive.ts).

## Symbol `ArchiveTable`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L10).

```ts
export interface ArchiveTable {
	/** Trusted table declaration. Each table must include a scope column populated with pluginScope(). */
	readonly name: string;
	/** Declare all payload columns, excluding scope. Binary columns accept null or a blob. */
	readonly columns: Readonly<Record<string, TSchema | "bytes">>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L12) |
| `columns` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L14) |

## Symbol `PluginArchive`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L39).

```ts
export interface PluginArchive<P> {
	readonly plugin: string;
	bind(principal: P, scope: string): PluginData;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `plugin` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L40) |
| `bind` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L41) |

Referenced declarations: [`PluginData`](plugin-archive.md#symbol-plugindata).

## Symbol `PluginArchiveOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L16).

```ts
export interface PluginArchiveOptions<P> {
	readonly plugin: string;
	readonly version: number;
	readonly documents?: TSchema;
	/** Parent tables first. Deletion runs in reverse order. */
	readonly tables?: readonly ArchiveTable[];
	readonly maxBytes?: number;
	readonly maxRecords?: number;
	authorize(tx: SqliteExecutor, principal: P, scope: string, action: "export" | "restore" | "remove"): Promise<boolean>;
	/** Transform an older { documents, tables } payload before validating it against the current declarations. */
	migrate?(from: number, payload: unknown): unknown;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `plugin` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L17) |
| `version` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L18) |
| `documents` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L19) |
| `tables` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L21) |
| `maxBytes` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L22) |
| `maxRecords` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L23) |
| `authorize` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L24) |
| `migrate` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L31) |

Referenced declarations: [`ArchiveTable`](plugin-archive.md#symbol-archivetable), [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `PluginData`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L33).

```ts
export interface PluginData {
	export(): Promise<string>;
	/** The target must be empty unless expected matches a fresh export. Name a different source explicitly. */
	restore(input: string, options?: {
		expected?: string;
		from?: string;
	}): Promise<void>;
	remove(expected: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `export` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L34) |
| `restore` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L36) |
| `remove` | [Source](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L37) |

## Symbol `openPluginArchive`

Kind: function.

[Source declaration](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L119).

```ts
export declare function openPluginArchive<P>(db: ObservedSqliteDatabase, options: PluginArchiveOptions<P>): Promise<PluginArchive<P>>;
```

Referenced declarations: [`ObservedSqliteDatabase`](observation.md#symbol-observedsqlitedatabase), [`PluginArchive`](plugin-archive.md#symbol-pluginarchive), [`PluginArchiveOptions`](plugin-archive.md#symbol-pluginarchiveoptions).

## Symbol `pluginScope`

Kind: function.

[Source declaration](../../../../../packages/kit/src/sqlite/plugin-archive.ts#L44).

```ts
export declare function pluginScope(plugin: string, address: string): string;
```
