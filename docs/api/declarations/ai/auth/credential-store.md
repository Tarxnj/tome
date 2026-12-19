# packages/ai/src/auth/credential-store.ts

[API index](../../../README.md)

Source: [`packages/ai/src/auth/credential-store.ts`](../../../../../packages/ai/src/auth/credential-store.ts).

## Symbol `InMemoryCredentialStore`

Kind: class.

[Source declaration](../../../../../packages/ai/src/auth/credential-store.ts#L3).

```ts
export declare class InMemoryCredentialStore implements CredentialStore {
	read(id: string, options?: AuthOperationOptions): Promise<Credential | undefined>;
	list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]>;
	modify(id: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>, options?: AuthOperationOptions): Promise<Credential | undefined>;
	delete(id: string, options?: AuthOperationOptions): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/ai/src/auth/credential-store.ts#L21) |
| `list` | [Source](../../../../../packages/ai/src/auth/credential-store.ts#L25) |
| `modify` | [Source](../../../../../packages/ai/src/auth/credential-store.ts#L29) |
| `delete` | [Source](../../../../../packages/ai/src/auth/credential-store.ts#L46) |

Referenced declarations: [`AuthOperationOptions`](auth-provider.md#symbol-authoperationoptions), [`Credential`](auth-provider.md#symbol-credential), [`CredentialInfo`](auth-provider.md#symbol-credentialinfo), [`CredentialStore`](auth-provider.md#symbol-credentialstore).
