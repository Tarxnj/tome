# packages/browser/src/index.ts

[API index](../../README.md)

Source: [`packages/browser/src/index.ts`](../../../../packages/browser/src/index.ts).

## Symbol `BrowserRuntime`

Kind: type.

[Source declaration](../../../../packages/browser/src/index.ts#L18).

```ts
export type BrowserRuntime<T extends ToolRegistration = ToolRegistration> = {
	readonly runtime: AgentRuntime<T>;
	readonly engine: SqliteDurableEngine;
	readonly store: SqliteConversationStore;
	close(): Promise<void>;
};
```

Referenced declarations: [`AgentRuntime`](../agent/runtime/agent-runtime.md#symbol-agentruntime), [`SqliteConversationStore`](../agent/store/sqlite/conversation-store.md#symbol-sqliteconversationstore), [`SqliteDurableEngine`](../engine-sqlite/sqlite-engine.md#symbol-sqlitedurableengine), [`ToolRegistration`](../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `BrowserRuntimeOptions`

Kind: type.

[Source declaration](../../../../packages/browser/src/index.ts#L10).

```ts
export type BrowserRuntimeOptions<T extends ToolRegistration = ToolRegistration> = BrowserSqliteOptions & {
	readonly sqlite: Sqlite3Static;
	/** Storage is explicit. OPFS and IndexedDB never share or silently migrate a name. */
	readonly storage?: "opfs" | "indexeddb";
	readonly runtime: Omit<CreateRuntimeOptions<T>, "store" | "engine" | "ownsStore" | "ownsEngine">;
	readonly engine?: Omit<SqliteEngineOptions, "ownsDb" | "readOnly"> & {
		readonly readOnly?: false;
	};
};
```

Referenced declarations: [`BrowserSqliteOptions`](sqlite-connection.md#symbol-browsersqliteoptions), [`CreateRuntimeOptions`](../agent/runtime/agent-runtime.md#symbol-createruntimeoptions), [`SqliteEngineOptions`](../engine-sqlite/engine-api.md#symbol-sqliteengineoptions), [`ToolRegistration`](../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `openBrowserRuntime`

Kind: function.

[Source declaration](../../../../packages/browser/src/index.ts#L41).

```ts
export declare function openBrowserRuntime<T extends ToolRegistration = ToolRegistration>(options: BrowserRuntimeOptions<T>): Promise<BrowserRuntime<T>>;
```

Referenced declarations: [`BrowserRuntime`](index.md#symbol-browserruntime), [`BrowserRuntimeOptions`](index.md#symbol-browserruntimeoptions), [`ToolRegistration`](../agent/tools/tool-execution.md#symbol-toolregistration).
