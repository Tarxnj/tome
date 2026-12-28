# packages/spine/src/objects/sqlite.ts

[API index](../../../README.md)

Source: [`packages/spine/src/objects/sqlite.ts`](../../../../../packages/spine/src/objects/sqlite.ts).

## Symbol `SqliteObjectHandlers`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/objects/sqlite.ts#L6).

```ts
export interface SqliteObjectHandlers<C extends ObjectContract, Principal, Scope> {
	/** Resolve a current grant in the same transaction as the read or method. Throw to deny. */
	authorize(sql: SqliteExecutor, access: ObjectContext<C, Principal> & {
		action: "read" | MethodName<C>;
	}): Promise<Scope>;
	read(sql: SqliteExecutor, scope: Scope, signal: AbortSignal): Promise<Static<C["view"]>>;
	methods: {
		[M in MethodName<C>]: (sql: SqliteExecutor, scope: Scope, input: MethodInput<C, M>, signal: AbortSignal) => Promise<MethodResult<C, M>>;
	};
	/** Optional events for writes made elsewhere. Return a cleanup function. */
	subscribe?(key: Static<C["key"]>, refresh: () => void, scope: Scope): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `authorize` | [Source](../../../../../packages/spine/src/objects/sqlite.ts#L8) |
| `read` | [Source](../../../../../packages/spine/src/objects/sqlite.ts#L12) |
| `methods` | [Source](../../../../../packages/spine/src/objects/sqlite.ts#L13) |
| `subscribe` | [Source](../../../../../packages/spine/src/objects/sqlite.ts#L22) |

Referenced declarations: [`MethodInput`](contract.md#symbol-methodinput), [`MethodName`](contract.md#symbol-methodname), [`MethodResult`](contract.md#symbol-methodresult), [`ObjectContext`](service.md#symbol-objectcontext), [`ObjectContract`](contract.md#symbol-objectcontract), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `sqliteObject`

Kind: function.

[Source declaration](../../../../../packages/spine/src/objects/sqlite.ts#L26).

```ts
export declare function sqliteObject<C extends ObjectContract, Principal, Scope>(contract: C, db: SqliteDatabase, handlers: SqliteObjectHandlers<C, Principal, Scope>): ObjectService<Principal, C>;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectService`](service.md#symbol-objectservice), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteObjectHandlers`](sqlite.md#symbol-sqliteobjecthandlers).
