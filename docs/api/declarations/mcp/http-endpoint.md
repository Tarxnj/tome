# packages/mcp/src/http-endpoint.ts

[API index](../../README.md)

Source: [`packages/mcp/src/http-endpoint.ts`](../../../../packages/mcp/src/http-endpoint.ts).

## Symbol `isMcpLoopback`

Kind: function.

[Source declaration](../../../../packages/mcp/src/http-endpoint.ts#L2).

```ts
export declare function isMcpLoopback(url: URL): boolean;
```

## Symbol `mcpEndpointProblem`

Kind: function.

[Source declaration](../../../../packages/mcp/src/http-endpoint.ts#L17).

```ts
export declare function mcpEndpointProblem(url: URL, authenticated: boolean): string | undefined;
```

## Symbol `mcpSignInCode`

Kind: function.

[Source declaration](../../../../packages/mcp/src/http-endpoint.ts#L32).

```ts
export declare function mcpSignInCode(query: URLSearchParams): string | undefined;
```
