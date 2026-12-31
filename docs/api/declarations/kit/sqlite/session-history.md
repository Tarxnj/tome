# packages/kit/src/sqlite/session-history.ts

[API index](../../../README.md)

Source: [`packages/kit/src/sqlite/session-history.ts`](../../../../../packages/kit/src/sqlite/session-history.ts).

## Symbol `SessionHistory`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L63).

```ts
export interface SessionHistory<T> {
	read(): Promise<SessionHistoryState<T>>;
	get(id: SessionHistoryCommitId): Promise<SessionHistoryCommit<T> | undefined>;
	/** Refuse an independently changed or conflicted head. An identical edit ID is safe to retry. */
	append(edit: SessionHistoryEdit<T>): Promise<SessionHistoryCommit<T>>;
	/** Record edits made offline against a known revision, even if the head advanced in the meantime. */
	branch(edit: SessionHistoryEdit<T>): Promise<SessionHistoryCommit<T>>;
	inventory(): Promise<SessionHistoryInventory>;
	/** Return only the edits absent from the peer's inventory. */
	changes(inventory: unknown): Promise<SessionHistoryChanges<T>>;
	/** Reject ancestry gaps atomically. Return the number of new revisions, including zero for a retry. */
	applyChanges(changes: unknown): Promise<number>;
	/** A resolution records every expected head as a parent and retains every alternative. */
	resolve(resolution: SessionHistoryResolution<T>): Promise<SessionHistoryCommit<T>>;
	bundle(): Promise<SessionHistoryBundle<T>>;
	/** Authenticate and bind the remote caller before exposing this method. */
	exchange(bundle: unknown, signal?: AbortSignal): Promise<SessionHistoryBundle<T>>;
	/** Call again on reconnect. No local transaction remains open during transport. */
	synchronize(peer: (bundle: SessionHistoryBundle<T>, signal?: AbortSignal) => Promise<unknown>, signal?: AbortSignal): Promise<SessionHistoryState<T>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L64) |
| `get` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L65) |
| `append` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L67) |
| `branch` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L69) |
| `inventory` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L70) |
| `changes` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L72) |
| `applyChanges` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L74) |
| `resolve` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L76) |
| `bundle` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L77) |
| `exchange` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L79) |
| `synchronize` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L81) |

Referenced declarations: [`SessionHistoryBundle`](session-history.md#symbol-sessionhistorybundle), [`SessionHistoryChanges`](session-history.md#symbol-sessionhistorychanges), [`SessionHistoryCommit`](session-history.md#symbol-sessionhistorycommit), [`SessionHistoryCommitId`](session-history.md#symbol-sessionhistorycommitid), [`SessionHistoryEdit`](session-history.md#symbol-sessionhistoryedit), [`SessionHistoryInventory`](session-history.md#symbol-sessionhistoryinventory), [`SessionHistoryResolution`](session-history.md#symbol-sessionhistoryresolution), [`SessionHistoryState`](session-history.md#symbol-sessionhistorystate).

## Symbol `SessionHistoryBundle`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L23).

```ts
export type SessionHistoryBundle<T> = {
	readonly version: 1;
	readonly session: string;
	readonly commits: readonly SessionHistoryCommit<T>[];
};
```

Referenced declarations: [`SessionHistoryCommit`](session-history.md#symbol-sessionhistorycommit).

## Symbol `SessionHistoryChanges`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L35).

```ts
export type SessionHistoryChanges<T> = {
	readonly version: 2;
	readonly session: string;
	readonly commits: readonly SessionHistoryCommit<T>[];
};
```

Referenced declarations: [`SessionHistoryCommit`](session-history.md#symbol-sessionhistorycommit).

## Symbol `SessionHistoryCollision`

Kind: class.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L97).

```ts
export declare class SessionHistoryCollision extends Error {
	readonly id: SessionHistoryCommitId;
	constructor(id: SessionHistoryCommitId);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L98) |
| `constructor` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L99) |

Referenced declarations: [`SessionHistoryCommitId`](session-history.md#symbol-sessionhistorycommitid).

## Symbol `SessionHistoryCommit`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L11).

```ts
export type SessionHistoryCommit<T> = {
	readonly id: SessionHistoryCommitId;
	readonly parents: readonly SessionHistoryCommitId[];
	readonly writer: string;
	readonly at: number;
	/** Application-defined history data, never an executable command. */
	readonly value: T;
};
```

Referenced declarations: [`SessionHistoryCommitId`](session-history.md#symbol-sessionhistorycommitid).

## Symbol `SessionHistoryCommitId`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L10).

```ts
export type SessionHistoryCommitId = string & {
	readonly [commitId]: true;
};
```

Referenced declarations: [`commitId`](session-history.md#symbol-commitid).

## Symbol `SessionHistoryConflict`

Kind: class.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L88).

```ts
export declare class SessionHistoryConflict extends Error {
	readonly heads: readonly SessionHistoryCommitId[];
	constructor(heads: readonly SessionHistoryCommitId[]);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `heads` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L89) |
| `constructor` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L90) |

Referenced declarations: [`SessionHistoryCommitId`](session-history.md#symbol-sessionhistorycommitid).

## Symbol `SessionHistoryEdit`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L40).

```ts
export type SessionHistoryEdit<T> = {
	readonly expected: SessionHistoryCommitId | null;
	readonly value: T;
	readonly id?: string;
};
```

Referenced declarations: [`SessionHistoryCommitId`](session-history.md#symbol-sessionhistorycommitid).

## Symbol `SessionHistoryInventory`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L29).

```ts
export type SessionHistoryInventory = {
	readonly version: 1;
	readonly session: string;
	readonly ids: readonly SessionHistoryCommitId[];
};
```

Referenced declarations: [`SessionHistoryCommitId`](session-history.md#symbol-sessionhistorycommitid).

## Symbol `SessionHistoryOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L49).

```ts
export interface SessionHistoryOptions<S extends TSchema> {
	/** One private, stable namespace per account and session. */
	readonly session: string;
	/** An application-chosen label for this copy. It does not grant access. */
	readonly replica: string;
	readonly value: S;
	/** Validate a snapshot before it enters this history. Throw on any application-level error. */
	validate?(snapshot: Static<S>, parents: readonly SessionHistoryCommitId[]): void | Promise<void>;
	/** Check the current local grant in the same transaction as the operation. Throw or return false to deny. */
	authorize(sql: SqliteExecutor, action: "read" | "append" | "resolve" | "exchange"): Promise<boolean>;
	/** Full-snapshot exchange is bounded. Defaults to 10,000 commits and 32 MiB per complete history. */
	readonly maxCommits?: number;
	readonly maxBytes?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `session` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L51) |
| `replica` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L53) |
| `value` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L54) |
| `validate` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L56) |
| `authorize` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L58) |
| `maxCommits` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L60) |
| `maxBytes` | [Source](../../../../../packages/kit/src/sqlite/session-history.ts#L61) |

Referenced declarations: [`SessionHistoryCommitId`](session-history.md#symbol-sessionhistorycommitid), [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `SessionHistoryResolution`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L45).

```ts
export type SessionHistoryResolution<T> = {
	readonly expected: readonly SessionHistoryCommitId[];
	readonly id?: string;
} & ({
	readonly keep: SessionHistoryCommitId;
	readonly value?: never;
} | {
	readonly value: T;
	readonly keep?: never;
});
```

Referenced declarations: [`SessionHistoryCommitId`](session-history.md#symbol-sessionhistorycommitid).

## Symbol `SessionHistoryState`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L19).

```ts
export type SessionHistoryState<T> = {
	readonly kind: "empty";
} | {
	readonly kind: "ready";
	readonly head: SessionHistoryCommit<T>;
} | {
	readonly kind: "conflict";
	readonly heads: readonly SessionHistoryCommit<T>[];
};
```

Referenced declarations: [`SessionHistoryCommit`](session-history.md#symbol-sessionhistorycommit).

## Symbol `commitId`

Kind: value.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L8).

```ts
declare const commitId: unique symbol;
```

## Symbol `initializeSessionHistory`

Kind: function.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L164).

```ts
export declare function initializeSessionHistory(sql: SqliteExecutor): Promise<void>;
```

Referenced declarations: [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `openSessionHistory`

Kind: function.

[Source declaration](../../../../../packages/kit/src/sqlite/session-history.ts#L174).

```ts
export declare function openSessionHistory<S extends TSchema>(db: Pick<SqliteDatabase, "transaction" | "readTransaction" | "readOnly">, options: SessionHistoryOptions<S>): Promise<SessionHistory<Static<S>>>;
```

Referenced declarations: [`SessionHistory`](session-history.md#symbol-sessionhistory), [`SessionHistoryOptions`](session-history.md#symbol-sessionhistoryoptions), [`SqliteDatabase`](database.md#symbol-sqlitedatabase).
