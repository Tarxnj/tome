# packages/ai/src/utils/node-http-proxy.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/node-http-proxy.ts`](../../../../../packages/ai/src/utils/node-http-proxy.ts).

## Symbol `UNSUPPORTED_PROXY_PROTOCOL_MESSAGE`

Kind: value.

[Source declaration](../../../../../packages/ai/src/utils/node-http-proxy.ts#L3).

```ts
declare const UNSUPPORTED_PROXY_PROTOCOL_MESSAGE = "Unsupported proxy protocol. SOCKS and PAC proxy URLs are not supported; use an HTTP or HTTPS proxy URL.";
```

## Symbol `resolveHttpProxyUrlForTarget`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/node-http-proxy.ts#L32).

```ts
export declare function resolveHttpProxyUrlForTarget(targetUrl: string | URL, env?: ProviderEnv): URL | undefined;
```

Referenced declarations: [`ProviderEnv`](../provider-options.md#symbol-providerenv).
