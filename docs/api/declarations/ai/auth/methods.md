# packages/ai/src/auth/methods.ts

[API index](../../../README.md)

Source: [`packages/ai/src/auth/methods.ts`](../../../../../packages/ai/src/auth/methods.ts).

## Symbol `envApiKeyAuth`

Kind: function.

[Source declaration](../../../../../packages/ai/src/auth/methods.ts#L2).

```ts
export declare function envApiKeyAuth(name: string, envVars: readonly string[]): ApiKeyAuth;
```

Referenced declarations: [`ApiKeyAuth`](auth-provider.md#symbol-apikeyauth).

## Symbol `lazyOAuth`

Kind: function.

[Source declaration](../../../../../packages/ai/src/auth/methods.ts#L28).

```ts
export declare function lazyOAuth(input: {
	name: string;
	isSubscription?: boolean;
	loginLabel?: string;
	signedInLabel?: string;
	load: () => Promise<OAuthAuth>;
}): OAuthAuth;
```

Referenced declarations: [`OAuthAuth`](auth-provider.md#symbol-oauthauth).
