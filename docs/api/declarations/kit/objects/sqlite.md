# packages/kit/src/objects/sqlite.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/sqlite.ts`](../../../../../packages/kit/src/objects/sqlite.ts).

## Symbol `SqliteObjectHandlers`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/sqlite.ts#L31).

```ts
export interface SqliteObjectHandlers<C extends ObjectContract, Principal, Scope> {
	/** Resolve a current grant in the same transaction as the read or method. Throw to deny. */
	authorize(sql: SqliteExecutor, access: ObjectContext<C, Principal> & {
		action: "read" | MethodName<C>;
		member?: ObjectMember;
	}): Promise<Scope>;
	/** Derive permissions from the authorized transaction scope. */
	permissions?: Omit<ObjectRules<C>, "events"> & {
		grants(scope: Scope): ReadonlySet<string> | readonly string[];
	};
	members?(sql: SqliteExecutor, scope: Scope): ObjectReaders<C>;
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
| `authorize` | [Source](../../../../../packages/kit/src/objects/sqlite.ts#L33) |
| `permissions` | [Source](../../../../../packages/kit/src/objects/sqlite.ts#L38) |
| `members` | [Source](../../../../../packages/kit/src/objects/sqlite.ts#L39) |
| `read` | [Source](../../../../../packages/kit/src/objects/sqlite.ts#L40) |
| `methods` | [Source](../../../../../packages/kit/src/objects/sqlite.ts#L41) |
| `subscribe` | [Source](../../../../../packages/kit/src/objects/sqlite.ts#L50) |

Referenced declarations: [`MethodInput`](contract.md#symbol-methodinput), [`MethodName`](contract.md#symbol-methodname), [`MethodResult`](contract.md#symbol-methodresult), [`ObjectContext`](service.md#symbol-objectcontext), [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectMember`](contract.md#symbol-objectmember), [`ObjectReaders`](service.md#symbol-objectreaders), [`ObjectRules`](permissions.md#symbol-objectrules), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `sqliteObject`

Kind: function.

[Source declaration](../../../../../packages/kit/src/objects/sqlite.ts#L54).

```ts
export declare function sqliteObject<C extends ObjectContract, Principal, Scope>(contract: C, db: SqliteDatabase, handlers: SqliteObjectHandlers<C, Principal, Scope>): ObjectService<Principal, C>;
```

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectService`](service.md#symbol-objectservice), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteObjectHandlers`](sqlite.md#symbol-sqliteobjecthandlers).
