# packages/spine/src/http/resource.ts

[API index](../../../README.md)

Source: [`packages/spine/src/http/resource.ts`](../../../../../packages/spine/src/http/resource.ts).

## Symbol `HttpError`

Kind: class.

[Source declaration](../../../../../packages/spine/src/http/resource.ts#L8).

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
| `status` | [Source](../../../../../packages/spine/src/http/resource.ts#L9) |
| `constructor` | [Source](../../../../../packages/spine/src/http/resource.ts#L10) |

## Symbol `LiveScope`

Kind: type.

[Source declaration](../../../../../packages/spine/src/http/resource.ts#L24).

```ts
export type LiveScope = {
	publisher: LivePublisher;
	scope: string;
};
```

Referenced declarations: [`LivePublisher`](../transport/frames.md#symbol-livepublisher).
