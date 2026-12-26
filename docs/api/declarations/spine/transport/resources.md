# packages/spine/src/transport/resources.ts

[API index](../../../README.md)

Source: [`packages/spine/src/transport/resources.ts`](../../../../../packages/spine/src/transport/resources.ts).

## Symbol `InvalidChange`

Kind: class.

[Source declaration](../../../../../packages/spine/src/transport/resources.ts#L19).

```ts
export declare class InvalidChange extends Error {
}
```

## Symbol `Resource`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/resources.ts#L14).

```ts
export interface Resource<C extends ResourceContract> {
	read(): Promise<Static<C["view"]>>;
	change(input: Static<C["change"]>): Promise<Static<C["result"]>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/spine/src/transport/resources.ts#L15) |
| `change` | [Source](../../../../../packages/spine/src/transport/resources.ts#L16) |

Referenced declarations: [`ResourceContract`](resources.md#symbol-resourcecontract).

## Symbol `ResourceContract`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/resources.ts#L8).

```ts
export interface ResourceContract {
	readonly view: TSchema;
	readonly change: TSchema;
	readonly result: TSchema;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `view` | [Source](../../../../../packages/spine/src/transport/resources.ts#L9) |
| `change` | [Source](../../../../../packages/spine/src/transport/resources.ts#L10) |
| `result` | [Source](../../../../../packages/spine/src/transport/resources.ts#L11) |

## Symbol `ResourceHandlers`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/resources.ts#L33).

```ts
export interface ResourceHandlers<C extends ResourceContract, Scope> {
	/** Resolve the current caller and grant in the same transaction as the operation. Throw to deny. */
	authorize(sql: SqliteExecutor, action: "read" | "change"): Promise<Scope>;
	read(sql: SqliteExecutor, scope: Scope): Promise<Static<C["view"]>>;
	change(sql: SqliteExecutor, scope: Scope, input: Static<C["change"]>): Promise<Static<C["result"]>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `authorize` | [Source](../../../../../packages/spine/src/transport/resources.ts#L35) |
| `read` | [Source](../../../../../packages/spine/src/transport/resources.ts#L36) |
| `change` | [Source](../../../../../packages/spine/src/transport/resources.ts#L37) |

Referenced declarations: [`ResourceContract`](resources.md#symbol-resourcecontract), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `remoteResource`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/resources.ts#L64).

```ts
export declare function remoteResource<C extends ResourceContract>(contract: C, client: Pick<ReturnType<typeof createClient>, "requestJson">, path: string): Resource<C>;
```

Referenced declarations: [`Resource`](resources.md#symbol-resource), [`ResourceContract`](resources.md#symbol-resourcecontract), [`createClient`](../client/index.md#symbol-createclient).

## Symbol `sqliteResource`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/resources.ts#L41).

```ts
export declare function sqliteResource<C extends ResourceContract, Scope>(contract: C, db: SqliteDatabase, handlers: ResourceHandlers<C, Scope>): Resource<C>;
```

Referenced declarations: [`Resource`](resources.md#symbol-resource), [`ResourceContract`](resources.md#symbol-resourcecontract), [`ResourceHandlers`](resources.md#symbol-resourcehandlers), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase).
