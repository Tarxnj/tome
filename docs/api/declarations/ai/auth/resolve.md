# packages/ai/src/auth/resolve.ts

[API index](../../../README.md)

Source: [`packages/ai/src/auth/resolve.ts`](../../../../../packages/ai/src/auth/resolve.ts).

## Symbol `AuthResolutionOverrides`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/resolve.ts#L15).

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
| `apiKey` | [Source](../../../../../packages/ai/src/auth/resolve.ts#L16) |
| `env` | [Source](../../../../../packages/ai/src/auth/resolve.ts#L17) |
| `minOAuthValidityMs` | [Source](../../../../../packages/ai/src/auth/resolve.ts#L18) |
| `signal` | [Source](../../../../../packages/ai/src/auth/resolve.ts#L19) |

Referenced declarations: [`ProviderEnv`](../provider-options.md#symbol-providerenv).
