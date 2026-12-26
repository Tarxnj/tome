# packages/spine/src/http/index.ts

[API index](../../../README.md)

Source: [`packages/spine/src/http/index.ts`](../../../../../packages/spine/src/http/index.ts).

## Symbol `ApiRequest`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/http/index.ts#L82).

```ts
export interface ApiRequest {
	req: IncomingMessage;
	res: ServerResponse;
	method: string;
	url: URL;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `req` | [Source](../../../../../packages/spine/src/http/index.ts#L83) |
| `res` | [Source](../../../../../packages/spine/src/http/index.ts#L84) |
| `method` | [Source](../../../../../packages/spine/src/http/index.ts#L85) |
| `url` | [Source](../../../../../packages/spine/src/http/index.ts#L86) |

## Symbol `HttpError`

Kind: class.

[Source declaration](../../../../../packages/spine/src/http/index.ts#L10).

```ts
export declare class HttpError extends Error {
	readonly status: number;
	constructor(status: number, message: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `status` | [Source](../../../../../packages/spine/src/http/index.ts#L11) |
| `constructor` | [Source](../../../../../packages/spine/src/http/index.ts#L12) |

## Symbol `parseSchema`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/index.ts#L64).

```ts
export declare function parseSchema<S extends TSchema>(schema: TOptional<S>, raw: unknown): Static<S> | undefined;

export declare function parseSchema<S extends TSchema>(schema: S, raw: unknown): Static<S>;
```

## Symbol `readJsonBody`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/index.ts#L54).

```ts
export declare function readJsonBody(req: IncomingMessage, limit?: number): Promise<unknown>;
```

## Symbol `readRequestBody`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/index.ts#L35).

```ts
export declare function readRequestBody(req: IncomingMessage, limit: number): Promise<Buffer>;
```

## Symbol `safeDecodeParam`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/index.ts#L72).

```ts
export declare function safeDecodeParam(raw: string | undefined): string;
```

## Symbol `sendJson`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/index.ts#L19).

```ts
export declare function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void;
```

## Symbol `serveResource`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/index.ts#L90).

```ts
export declare function serveResource({ req, res, method, url }: ApiRequest, resource: Resource<ResourceContract>, limit: number, live?: {
	publisher: LivePublisher;
	scope: string;
}): Promise<void>;
```

Referenced declarations: [`ApiRequest`](index.md#symbol-apirequest), [`LivePublisher`](../transport/frames.md#symbol-livepublisher), [`Resource`](../transport/resources.md#symbol-resource), [`ResourceContract`](../transport/resources.md#symbol-resourcecontract).
