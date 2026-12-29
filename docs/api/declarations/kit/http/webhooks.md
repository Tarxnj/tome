# packages/kit/src/http/webhooks.ts

[API index](../../../README.md)

Source: [`packages/kit/src/http/webhooks.ts`](../../../../../packages/kit/src/http/webhooks.ts).

## Symbol `WebhookAdmission`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/webhooks.ts#L9).

```ts
export interface WebhookAdmission {
	readonly delivery: string;
	/** The last instant when the verified signature can be admitted. */
	readonly expiresAt: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `delivery` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L10) |
| `expiresAt` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L12) |

## Symbol `WebhookOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/webhooks.ts#L19).

```ts
export interface WebhookOptions<S extends TSchema> {
	readonly id: string;
	readonly path: string;
	readonly schema: S;
	readonly maxBytes: number;
	readonly verify: WebhookVerifier;
	readonly receipts: WebhookReceipts;
	handle(call: HttpCall & {
		readonly event: Static<S>;
		readonly delivery: string;
	}): HttpAnswer<Response>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L20) |
| `path` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L21) |
| `schema` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L22) |
| `maxBytes` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L23) |
| `verify` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L24) |
| `receipts` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L25) |
| `handle` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L26) |

Referenced declarations: [`HttpAnswer`](plugins.md#symbol-httpanswer), [`HttpCall`](plugins.md#symbol-httpcall), [`WebhookReceipts`](webhooks.md#symbol-webhookreceipts), [`WebhookVerifier`](webhooks.md#symbol-webhookverifier).

## Symbol `WebhookReceipts`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/webhooks.ts#L15).

```ts
export interface WebhookReceipts {
	/** Atomically reserve a delivery until its signature expires. False means it was already reserved. */
	claim(key: string, expiresAt: number): Promise<boolean>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `claim` | [Source](../../../../../packages/kit/src/http/webhooks.ts#L17) |

## Symbol `WebhookVerifier`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/webhooks.ts#L14).

```ts
export type WebhookVerifier = (request: Request, bytes: Uint8Array) => HttpAnswer<WebhookAdmission | undefined>;
```

Referenced declarations: [`HttpAnswer`](plugins.md#symbol-httpanswer), [`WebhookAdmission`](webhooks.md#symbol-webhookadmission).

## Symbol `defineWebhook`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/webhooks.ts#L89).

```ts
export declare function defineWebhook<S extends TSchema>(options: WebhookOptions<S>): Extract<HttpRoute<unknown>, {
	access: "public";
}>;
```

Referenced declarations: [`HttpRoute`](plugins.md#symbol-httproute), [`WebhookOptions`](webhooks.md#symbol-webhookoptions).

## Symbol `hmacWebhookVerifier`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/webhooks.ts#L136).

```ts
export declare function hmacWebhookVerifier(options: {
	readonly key: Uint8Array;
	readonly maxAgeMs?: number;
	readonly timestampHeader?: string;
	readonly deliveryHeader?: string;
	readonly signatureHeader?: string;
	readonly now?: () => number;
}): WebhookVerifier;
```

Referenced declarations: [`WebhookVerifier`](webhooks.md#symbol-webhookverifier).

## Symbol `memoryWebhookReceipts`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/webhooks.ts#L41).

```ts
export declare function memoryWebhookReceipts(options?: {
	readonly limit?: number;
	readonly now?: () => number;
}): WebhookReceipts;
```

Referenced declarations: [`WebhookReceipts`](webhooks.md#symbol-webhookreceipts).

## Symbol `openWebhookReceipts`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/webhooks.ts#L62).

```ts
export declare function openWebhookReceipts(db: SqliteDatabase, namespace: string): Promise<WebhookReceipts>;
```

Referenced declarations: [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`WebhookReceipts`](webhooks.md#symbol-webhookreceipts).
