# packages/kit/src/auth/session-links.ts

[API index](../../../README.md)

Source: [`packages/kit/src/auth/session-links.ts`](../../../../../packages/kit/src/auth/session-links.ts).

## Symbol `SessionLinkInfo`

Kind: type.

[Source declaration](../../../../../packages/kit/src/auth/session-links.ts#L27).

```ts
export type SessionLinkInfo = {
	id: string;
	session: string;
	address: string;
	peer: string;
	state: "offered" | "joining" | "linked" | "ending";
	expires: number | null;
};
```

## Symbol `SessionLinkOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/auth/session-links.ts#L35).

```ts
export interface SessionLinkOptions {
	readonly table: string;
	readonly now?: () => number;
	/** Authenticate both directions and reject reuse of an address by a different enrollment. */
	send(peer: SessionPeer, request: SessionLinkRequest): Promise<unknown>;
	/** Check the local credential and its expiration, without consulting the network. */
	active(tx: SqliteExecutor, session: string): Promise<boolean>;
	/** Permanently end a local session using the supplied transaction. Session IDs must never be reused. */
	remove(tx: SqliteExecutor, session: string): Promise<void>;
	/** Close live connections. An unreachable peer disconnects clients without deleting their credentials. */
	disconnect(session: string): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `table` | [Source](../../../../../packages/kit/src/auth/session-links.ts#L36) |
| `now` | [Source](../../../../../packages/kit/src/auth/session-links.ts#L37) |
| `send` | [Source](../../../../../packages/kit/src/auth/session-links.ts#L39) |
| `active` | [Source](../../../../../packages/kit/src/auth/session-links.ts#L41) |
| `remove` | [Source](../../../../../packages/kit/src/auth/session-links.ts#L43) |
| `disconnect` | [Source](../../../../../packages/kit/src/auth/session-links.ts#L45) |

Referenced declarations: [`SessionLinkRequest`](session-links.md#symbol-sessionlinkrequest), [`SessionPeer`](session-links.md#symbol-sessionpeer), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `SessionLinkRequest`

Kind: type.

[Source declaration](../../../../../packages/kit/src/auth/session-links.ts#L25).

```ts
export type SessionLinkRequest = Static<typeof requestSchema>;
```

Referenced declarations: [`requestSchema`](session-links.md#symbol-requestschema).

## Symbol `SessionOffer`

Kind: type.

[Source declaration](../../../../../packages/kit/src/auth/session-links.ts#L26).

```ts
export type SessionOffer = Static<typeof offerSchema>;
```

Referenced declarations: [`offerSchema`](session-links.md#symbol-offerschema).

## Symbol `SessionPeer`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/auth/session-links.ts#L21).

```ts
export interface SessionPeer {
	readonly id: string;
	readonly address: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/auth/session-links.ts#L22) |
| `address` | [Source](../../../../../packages/kit/src/auth/session-links.ts#L23) |

## Symbol `linkedSessions`

Kind: function.

[Source declaration](../../../../../packages/kit/src/auth/session-links.ts#L53).

```ts
export declare function linkedSessions(db: SqliteDatabase, options: SessionLinkOptions): Promise<{
	list: () => Promise<SessionLinkInfo[]>;
	offer: (session: string, peer: SessionPeer, label: string) => Promise<SessionOffer>;
	available: (peer: SessionPeer) => Promise<{
		id: string;
		label: string;
		expires: number;
	}[]>;
	withdraw: (id: string) => Promise<boolean>;
	accept: (session: string, peer: SessionPeer, id: string) => Promise<void>;
	receive: (caller: string, message: unknown) => Promise<{
		offers: {
			id: string;
			label: string;
			expires: number;
		}[];
		state?: never;
	} | {
		offers?: never;
		state: string;
	}>;
	verify: (session: string) => Promise<boolean>;
	revoke: (session: string) => Promise<{
		pending: number;
	}>;
	reconcile: () => Promise<{
		pending: number;
	}>;
}>;
```

Referenced declarations: [`SessionLinkInfo`](session-links.md#symbol-sessionlinkinfo), [`SessionLinkOptions`](session-links.md#symbol-sessionlinkoptions), [`SessionOffer`](session-links.md#symbol-sessionoffer), [`SessionPeer`](session-links.md#symbol-sessionpeer), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase).

## Symbol `offerSchema`

Kind: value.

[Source declaration](../../../../../packages/kit/src/auth/session-links.ts#L9).

```ts
declare const offerSchema: Type.TObject<{
	id: Type.TString;
	label: Type.TString;
	expires: Type.TInteger;
}>;
```

## Symbol `requestSchema`

Kind: value.

[Source declaration](../../../../../packages/kit/src/auth/session-links.ts#L14).

```ts
declare const requestSchema: Type.TUnion<[Type.TObject<{
	op: Type.TLiteral<"offers">;
}>, Type.TObject<{
	op: Type.TEnum<["check", "end"]>;
	id: Type.TString;
	binding: Type.TString;
}>]>;
```
