# packages/kit/src/http/index.ts

[API index](../../../README.md)

Source: [`packages/kit/src/http/index.ts`](../../../../../packages/kit/src/http/index.ts).

## Symbol `ApiRequest`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/index.ts#L77).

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
| `req` | [Source](../../../../../packages/kit/src/http/index.ts#L78) |
| `res` | [Source](../../../../../packages/kit/src/http/index.ts#L79) |
| `method` | [Source](../../../../../packages/kit/src/http/index.ts#L80) |
| `url` | [Source](../../../../../packages/kit/src/http/index.ts#L81) |

## Symbol `objectRoute`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/index.ts#L95).

```ts
export declare function objectRoute<Principal, C extends ObjectContract>(service: ObjectService<Principal, C>, options: ObjectRouteOptions): (request: ApiRequest, principal: Principal, key: Static<C["key"]>, scope: string) => Promise<void>;
```

Referenced declarations: [`ApiRequest`](index.md#symbol-apirequest), [`ObjectContract`](../objects/contract.md#symbol-objectcontract), [`ObjectRouteOptions`](resource.md#symbol-objectrouteoptions), [`ObjectService`](../objects/service.md#symbol-objectservice).

## Symbol `parseSchema`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/index.ts#L59).

```ts
export declare function parseSchema<S extends TSchema>(schema: TOptional<S>, raw: unknown): Static<S> | undefined;

export declare function parseSchema<S extends TSchema>(schema: S, raw: unknown): Static<S>;
```

## Symbol `readJsonBody`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/index.ts#L55).

```ts
export declare function readJsonBody(req: IncomingMessage, limit?: number): Promise<unknown>;
```

## Symbol `readRequestBody`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/index.ts#L36).

```ts
export declare function readRequestBody(req: IncomingMessage, limit: number): Promise<Buffer>;
```

## Symbol `safeDecodeParam`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/index.ts#L67).

```ts
export declare function safeDecodeParam(raw: string | undefined): string;
```

## Symbol `sendJson`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/index.ts#L20).

```ts
export declare function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void;
```

## Symbol `serveResource`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/index.ts#L85).

```ts
export declare function serveResource({ req, res, method, url }: ApiRequest, resource: Resource<ResourceContract>, limit: number, live?: LiveScope): Promise<void>;
```

Referenced declarations: [`ApiRequest`](index.md#symbol-apirequest), [`LiveScope`](resource.md#symbol-livescope), [`Resource`](../transport/resources.md#symbol-resource), [`ResourceContract`](../transport/resources.md#symbol-resourcecontract).
