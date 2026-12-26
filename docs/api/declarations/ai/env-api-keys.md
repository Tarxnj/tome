# packages/ai/src/env-api-keys.ts

[API index](../../README.md)

Source: [`packages/ai/src/env-api-keys.ts`](../../../../packages/ai/src/env-api-keys.ts).

## Symbol `ANTHROPIC_API_KEY_ENV`

Kind: value.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L6).

```ts
declare const ANTHROPIC_API_KEY_ENV = "ANTHROPIC_API_KEY";
```

## Symbol `ANTHROPIC_AUTH_TOKEN_ENV`

Kind: value.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L4).

```ts
declare const ANTHROPIC_AUTH_TOKEN_ENV = "ANTHROPIC_AUTH_TOKEN";
```

## Symbol `ANTHROPIC_FEDERATION_RULE_ID_ENV`

Kind: value.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L7).

```ts
declare const ANTHROPIC_FEDERATION_RULE_ID_ENV = "ANTHROPIC_FEDERATION_RULE_ID";
```

## Symbol `ANTHROPIC_IDENTITY_TOKEN_FILE_ENV`

Kind: value.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L10).

```ts
declare const ANTHROPIC_IDENTITY_TOKEN_FILE_ENV = "ANTHROPIC_IDENTITY_TOKEN_FILE";
```

## Symbol `ANTHROPIC_OAUTH_TOKEN_ENV`

Kind: value.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L5).

```ts
declare const ANTHROPIC_OAUTH_TOKEN_ENV = "ANTHROPIC_OAUTH_TOKEN";
```

## Symbol `ANTHROPIC_ORGANIZATION_ID_ENV`

Kind: value.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L8).

```ts
declare const ANTHROPIC_ORGANIZATION_ID_ENV = "ANTHROPIC_ORGANIZATION_ID";
```

## Symbol `ANTHROPIC_SERVICE_ACCOUNT_ID_ENV`

Kind: value.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L9).

```ts
declare const ANTHROPIC_SERVICE_ACCOUNT_ID_ENV = "ANTHROPIC_SERVICE_ACCOUNT_ID";
```

## Symbol `ANTHROPIC_WORKSPACE_ID_ENV`

Kind: value.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L11).

```ts
declare const ANTHROPIC_WORKSPACE_ID_ENV = "ANTHROPIC_WORKSPACE_ID";
```

## Symbol `findEnvKeys`

Kind: function.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L79).

```ts
export declare function findEnvKeys(provider: string, env?: ProviderEnv): string[] | undefined;
```

Referenced declarations: [`ProviderEnv`](provider-options.md#symbol-providerenv).

## Symbol `getEnvApiKey`

Kind: function.

[Source declaration](../../../../packages/ai/src/env-api-keys.ts#L84).

```ts
export declare function getEnvApiKey(provider: string, env?: ProviderEnv): string | undefined;
```

Referenced declarations: [`ProviderEnv`](provider-options.md#symbol-providerenv).
