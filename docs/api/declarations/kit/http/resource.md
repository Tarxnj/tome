# packages/kit/src/http/resource.ts

[API index](../../../README.md)

Source: [`packages/kit/src/http/resource.ts`](../../../../../packages/kit/src/http/resource.ts).

## Symbol `HttpError`

Kind: class.

[Source declaration](../../../../../packages/kit/src/http/resource.ts#L8).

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
| `status` | [Source](../../../../../packages/kit/src/http/resource.ts#L9) |
| `constructor` | [Source](../../../../../packages/kit/src/http/resource.ts#L10) |

## Symbol `LiveScope`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/resource.ts#L24).

```ts
export type LiveScope = {
	publisher: LivePublisher;
	scope: string;
};
```

Referenced declarations: [`LivePublisher`](../transport/frames.md#symbol-livepublisher).

## Symbol `ObjectRouteOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/http/resource.ts#L55).

```ts
export interface ObjectRouteOptions {
	limit: number;
	/** Representation to serve when an older HTTP client sends no version. Defaults to the current contract. */
	defaultVersion?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `limit` | [Source](../../../../../packages/kit/src/http/resource.ts#L56) |
| `defaultVersion` | [Source](../../../../../packages/kit/src/http/resource.ts#L58) |
