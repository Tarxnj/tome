# packages/spine/src/auth/tickets.ts

[API index](../../../README.md)

Source: [`packages/spine/src/auth/tickets.ts`](../../../../../packages/spine/src/auth/tickets.ts).

## Symbol `InvitationRequest`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/auth/tickets.ts#L101).

```ts
export interface InvitationRequest {
	/** A host-owned table with id, invite_hash, session_hash and expires columns. */
	readonly table: string;
	readonly id: string;
	readonly token: string;
	readonly lifetimeMs: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `table` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L103) |
| `id` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L104) |
| `token` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L105) |
| `lifetimeMs` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L106) |

## Symbol `PairingCodes`

Kind: class.

[Source declaration](../../../../../packages/spine/src/auth/tickets.ts#L30).

```ts
export declare class PairingCodes {
	constructor(db: SqliteDatabase, options: PairingOptions);
	initialize(): Promise<void>;
	issue(): Promise<{
		code: string;
		expires: number;
	}>;
	pending(): Promise<number | undefined>;
	cancel(expires: number): Promise<void>;
	redeem(code: string, register: (tx: SqliteExecutor, sessionHash: string) => Promise<void>): Promise<string | undefined>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L37) |
| `initialize` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L47) |
| `issue` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L50) |
| `pending` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L67) |
| `cancel` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L75) |
| `redeem` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L78) |

Referenced declarations: [`PairingOptions`](tickets.md#symbol-pairingoptions), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `PairingOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/auth/tickets.ts#L23).

```ts
export interface PairingOptions {
	readonly table: string;
	readonly lifetimeMs?: number;
	readonly attempts?: number;
	readonly now?: () => number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `table` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L24) |
| `lifetimeMs` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L25) |
| `attempts` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L26) |
| `now` | [Source](../../../../../packages/spine/src/auth/tickets.ts#L27) |

## Symbol `issueInvitation`

Kind: function.

[Source declaration](../../../../../packages/spine/src/auth/tickets.ts#L97).

```ts
export declare function issueInvitation(lifetimeMs: number, now?: number): {
	token: string;
	hash: string;
	expires: number;
};
```

## Symbol `pairingSchema`

Kind: function.

[Source declaration](../../../../../packages/spine/src/auth/tickets.ts#L20).

```ts
export declare function pairingSchema(name: string): string;
```

## Symbol `redeemInvitation`

Kind: function.

[Source declaration](../../../../../packages/spine/src/auth/tickets.ts#L109).

```ts
export declare function redeemInvitation<T>(db: SqliteDatabase, request: InvitationRequest, authorize: (tx: SqliteExecutor) => Promise<T>): Promise<{
	value: Awaited<T>;
	session: string;
	expires: number;
} | undefined>;
```

Referenced declarations: [`InvitationRequest`](tickets.md#symbol-invitationrequest), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).
