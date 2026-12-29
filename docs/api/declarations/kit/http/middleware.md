# packages/kit/src/http/middleware.ts

[API index](../../../README.md)

Source: [`packages/kit/src/http/middleware.ts`](../../../../../packages/kit/src/http/middleware.ts).

## Symbol `Middleware`

Kind: type.

[Source declaration](../../../../../packages/kit/src/http/middleware.ts#L3).

```ts
export type Middleware<Call> = (call: Call, next: () => Promise<Response>) => Response | Promise<Response>;
```
