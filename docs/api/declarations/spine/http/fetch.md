# packages/spine/src/http/fetch.ts

[API index](../../../README.md)

Source: [`packages/spine/src/http/fetch.ts`](../../../../../packages/spine/src/http/fetch.ts).

## Symbol `Answer`

Kind: type.

[Source declaration](../../../../../packages/spine/src/http/fetch.ts#L10).

```ts
type Answer<T> = T | Promise<T>;
```

## Symbol `FetchApplication`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/http/fetch.ts#L11).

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
| `authenticate` | [Source](../../../../../packages/spine/src/http/fetch.ts#L13) |
| `handle` | [Source](../../../../../packages/spine/src/http/fetch.ts#L14) |
| `wrap` | [Source](../../../../../packages/spine/src/http/fetch.ts#L16) |
| `onError` | [Source](../../../../../packages/spine/src/http/fetch.ts#L17) |

Referenced declarations: [`Answer`](fetch.md#symbol-answer), [`FetchCall`](fetch.md#symbol-fetchcall), [`RequestScope`](fetch.md#symbol-requestscope).

## Symbol `FetchCall`

Kind: type.

[Source declaration](../../../../../packages/spine/src/http/fetch.ts#L9).

```ts
export type FetchCall<P> = RequestScope<P> & {
	respond(response: Response): true;
};
```

Referenced declarations: [`RequestScope`](fetch.md#symbol-requestscope).

## Symbol `RequestScope`

Kind: type.

[Source declaration](../../../../../packages/spine/src/http/fetch.ts#L8).

```ts
type RequestScope<P> = {
	readonly request: Request;
	readonly url: URL;
	readonly principal: P;
};
```

## Symbol `createFetchHandler`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/fetch.ts#L34).

```ts
export declare function createFetchHandler<P>(app: FetchApplication<P>): (request: Request) => Promise<Response>;
```

Referenced declarations: [`FetchApplication`](fetch.md#symbol-fetchapplication).

## Symbol `fetchObject`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/fetch.ts#L127).

```ts
export declare function fetchObject<P, C extends ObjectContract>(service: ObjectService<P, C>, { limit }: {
	limit: number;
}): (request: Request, principal: P, key: Static<C["key"]>, scope: string) => Promise<Response>;
```

Referenced declarations: [`ObjectContract`](../objects/contract.md#symbol-objectcontract), [`ObjectService`](../objects/service.md#symbol-objectservice).
