# packages/ai/src/auth/resolve.ts

[API index](../../../README.md)

Source: [`packages/ai/src/auth/resolve.ts`](../../../../../packages/ai/src/auth/resolve.ts).

## Symbol `AuthResolutionOverrides`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/resolve.ts#L16).

```ts
export interface AuthResolutionOverrides {
	apiKey?: string;
	env?: ProviderEnv;
	minOAuthValidityMs?: number;
	signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `apiKey` | [Source](../../../../../packages/ai/src/auth/resolve.ts#L17) |
| `env` | [Source](../../../../../packages/ai/src/auth/resolve.ts#L18) |
| `minOAuthValidityMs` | [Source](../../../../../packages/ai/src/auth/resolve.ts#L19) |
| `signal` | [Source](../../../../../packages/ai/src/auth/resolve.ts#L20) |

Referenced declarations: [`ProviderEnv`](../provider-options.md#symbol-providerenv).
