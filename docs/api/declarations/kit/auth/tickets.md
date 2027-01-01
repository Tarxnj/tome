# packages/kit/src/auth/tickets.ts

[API index](../../../README.md)

Source: [`packages/kit/src/auth/tickets.ts`](../../../../../packages/kit/src/auth/tickets.ts).

## Symbol `InvitationLinkRecord`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/auth/tickets.ts#L139).

```ts
export interface InvitationLinkRecord {
	readonly id: string;
	readonly expires: number;
	readonly maxUses: number;
	readonly uses: number;
	readonly revoked: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L140) |
| `expires` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L141) |
| `maxUses` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L142) |
| `uses` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L143) |
| `revoked` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L144) |

## Symbol `InvitationRequest`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/auth/tickets.ts#L107).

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
| `table` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L109) |
| `id` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L110) |
| `token` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L111) |
| `lifetimeMs` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L112) |

## Symbol `PairingCodes`

Kind: class.

[Source declaration](../../../../../packages/kit/src/auth/tickets.ts#L36).

```ts
export declare class PairingCodes {
	constructor(db: SqliteDatabase, options: PairingOptions);
	initialize(): Promise<void>;
	issue(format?: "digits" | "token"): Promise<{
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
| `constructor` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L43) |
| `initialize` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L53) |
| `issue` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L56) |
| `pending` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L73) |
| `cancel` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L81) |
| `redeem` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L84) |

Referenced declarations: [`PairingOptions`](tickets.md#symbol-pairingoptions), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `PairingOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/auth/tickets.ts#L29).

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
| `table` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L30) |
| `lifetimeMs` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L31) |
| `attempts` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L32) |
| `now` | [Source](../../../../../packages/kit/src/auth/tickets.ts#L33) |

## Symbol `invitationLinks`

Kind: function.

[Source declaration](../../../../../packages/kit/src/auth/tickets.ts#L148).

```ts
export declare function invitationLinks(name: string): {
	schema: string;
	issue(tx: SqliteExecutor, options: {
		readonly id: string;
		readonly lifetimeMs: number;
		readonly maxUses?: number;
	}, now?: number): Promise<{
		id: string;
		token: string;
		expires: number;
		maxUses: number;
	}>;
	redeem<T>(db: SqliteDatabase, request: {
		readonly id: string;
		readonly token: string;
		readonly sessionLifetimeMs: number;
	}, register: (tx: SqliteExecutor, session: {
		readonly hash: string;
		readonly expires: number;
		readonly use: number;
	}) => Promise<T>, clock?: () => number): Promise<{
		value: Awaited<T>;
		session: string;
		expires: number;
	} | undefined>;
	revoke(tx: SqliteExecutor, id: string): Promise<void>;
	get(tx: SqliteExecutor, id: string): Promise<InvitationLinkRecord | undefined>;
};
```

Referenced declarations: [`InvitationLinkRecord`](tickets.md#symbol-invitationlinkrecord), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `issueInvitation`

Kind: function.

[Source declaration](../../../../../packages/kit/src/auth/tickets.ts#L103).

```ts
export declare function issueInvitation(lifetimeMs: number, now?: number): {
	token: string;
	hash: string;
	expires: number;
};
```

## Symbol `pairingSchema`

Kind: function.

[Source declaration](../../../../../packages/kit/src/auth/tickets.ts#L26).

```ts
export declare function pairingSchema(name: string): string;
```

## Symbol `redeemInvitation`

Kind: function.

[Source declaration](../../../../../packages/kit/src/auth/tickets.ts#L115).

```ts
export declare function redeemInvitation<T>(db: SqliteDatabase, request: InvitationRequest, authorize: (tx: SqliteExecutor) => Promise<T>): Promise<{
	value: Awaited<T>;
	session: string;
	expires: number;
} | undefined>;
```

Referenced declarations: [`InvitationRequest`](tickets.md#symbol-invitationrequest), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).
