# packages/kit/src/http/fetch.ts

[API index](../../../README.md)

Source: [`packages/kit/src/http/fetch.ts`](../../../../../packages/kit/src/http/fetch.ts).

## Symbol `Answer`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/fetch.ts#L12).

```ts
type Answer<T> = T | Promise<T>;
```

## Symbol `FetchApplication`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/fetch.ts#L13).

```ts
export interface FetchApplication<P> {
	/** Verify the credential and host. Undefined denies the request. */
	authenticate(request: Request): Answer<P | undefined>;
	handle(call: FetchCall<P>): Answer<boolean>;
	/** Wrap authenticated calls only. A request can enter the handler once. */
	wrap?(scope: RequestScope<P>, next: () => Promise<Response>): Answer<Response>;
	onError?(error: unknown): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `authenticate` | [Source](../../../../../packages/kit/src/http/fetch.ts#L15) |
| `handle` | [Source](../../../../../packages/kit/src/http/fetch.ts#L16) |
| `wrap` | [Source](../../../../../packages/kit/src/http/fetch.ts#L18) |
| `onError` | [Source](../../../../../packages/kit/src/http/fetch.ts#L19) |

Referenced declarations: [`Answer`](fetch.md#symbol-answer), [`FetchCall`](fetch.md#symbol-fetchcall), [`RequestScope`](fetch.md#symbol-requestscope).

## Symbol `FetchCall`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/fetch.ts#L11).

```ts
export type FetchCall<P> = RequestScope<P> & {
	respond(response: Response): true;
};
```

Referenced declarations: [`RequestScope`](fetch.md#symbol-requestscope).

## Symbol `RequestScope`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/fetch.ts#L10).

```ts
type RequestScope<P> = {
	readonly request: Request;
	readonly url: URL;
	readonly principal: P;
};
```

## Symbol `createFetchHandler`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/fetch.ts#L23).

```ts
export declare function createFetchHandler<P>(app: FetchApplication<P>): (request: Request) => Promise<Response>;
```

Referenced declarations: [`FetchApplication`](fetch.md#symbol-fetchapplication).

## Symbol `fetchObject`

Kind: function.

[Source declaration](../../../../../packages/kit/src/http/fetch.ts#L74).

```ts
export declare function fetchObject<P, C extends ObjectContract>(service: ObjectService<P, C>, options: ObjectRouteOptions): (request: Request, principal: P, key: Static<C["key"]>, scope: string) => Promise<Response>;
```

Referenced declarations: [`ObjectContract`](../objects/contract.md#symbol-objectcontract), [`ObjectRouteOptions`](resource.md#symbol-objectrouteoptions), [`ObjectService`](../objects/service.md#symbol-objectservice).
