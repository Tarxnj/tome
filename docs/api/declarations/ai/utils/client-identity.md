# packages/ai/src/utils/client-identity.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/client-identity.ts`](../../../../../packages/ai/src/utils/client-identity.ts).

## Symbol `ClientAttribution`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L7).

```ts
export interface ClientAttribution {
	name: string;
	url: string;
	categories?: string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/ai/src/utils/client-identity.ts#L8) |
| `url` | [Source](../../../../../packages/ai/src/utils/client-identity.ts#L9) |
| `categories` | [Source](../../../../../packages/ai/src/utils/client-identity.ts#L10) |

## Symbol `ClientIdentity`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L12).

```ts
export interface ClientIdentity {
	userAgent?: UserAgentMode;
	attribution?: ClientAttribution | null;
	version?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `userAgent` | [Source](../../../../../packages/ai/src/utils/client-identity.ts#L13) |
| `attribution` | [Source](../../../../../packages/ai/src/utils/client-identity.ts#L14) |
| `version` | [Source](../../../../../packages/ai/src/utils/client-identity.ts#L15) |

Referenced declarations: [`ClientAttribution`](client-identity.md#symbol-clientattribution), [`UserAgentMode`](client-identity.md#symbol-useragentmode).

## Symbol `ClientIdentityTarget`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L17).

```ts
export interface ClientIdentityTarget {
	readonly provider: string;
	readonly baseUrl: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `provider` | [Source](../../../../../packages/ai/src/utils/client-identity.ts#L18) |
| `baseUrl` | [Source](../../../../../packages/ai/src/utils/client-identity.ts#L19) |

## Symbol `TOME_ATTRIBUTION`

Kind: value.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L21).

```ts
declare const TOME_ATTRIBUTION: ClientAttribution;
```

Referenced declarations: [`ClientAttribution`](client-identity.md#symbol-clientattribution).

## Symbol `UserAgentMode`

Kind: type.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L6).

```ts
export type UserAgentMode = "short" | "detailed" | {
	custom: string;
};
```

## Symbol `formatUserAgent`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L43).

```ts
export declare function formatUserAgent(identity?: ClientIdentity): string;
```

Referenced declarations: [`ClientIdentity`](client-identity.md#symbol-clientidentity).

## Symbol `getAttributionHeaders`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L59).

```ts
export declare function getAttributionHeaders(target: ClientIdentityTarget, identity?: ClientIdentity): Record<string, string>;
```

Referenced declarations: [`ClientIdentity`](client-identity.md#symbol-clientidentity), [`ClientIdentityTarget`](client-identity.md#symbol-clientidentitytarget).

## Symbol `getClientVersion`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L40).

```ts
export declare function getClientVersion(identity?: ClientIdentity): string;
```

Referenced declarations: [`ClientIdentity`](client-identity.md#symbol-clientidentity).

## Symbol `getIdentityHeaders`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L79).

```ts
export declare function getIdentityHeaders(target: ClientIdentityTarget, identity?: ClientIdentity): Record<string, string>;
```

Referenced declarations: [`ClientIdentity`](client-identity.md#symbol-clientidentity), [`ClientIdentityTarget`](client-identity.md#symbol-clientidentitytarget).

## Symbol `getOpenCodeSessionHeaders`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L73).

```ts
export declare function getOpenCodeSessionHeaders(target: ClientIdentityTarget, sessionId: string | undefined): Record<string, string> | undefined;
```

Referenced declarations: [`ClientIdentityTarget`](client-identity.md#symbol-clientidentitytarget).

## Symbol `mergeClientIdentity`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L27).

```ts
export declare function mergeClientIdentity(first: ClientIdentity, ...sources: (ClientIdentity | undefined)[]): ClientIdentity;

export declare function mergeClientIdentity(...sources: (ClientIdentity | undefined)[]): ClientIdentity | undefined;
```

Referenced declarations: [`ClientIdentity`](client-identity.md#symbol-clientidentity).

## Symbol `withClientIdentity`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/client-identity.ts#L82).

```ts
export declare function withClientIdentity(models: MutableModels, identity: ClientIdentity): MutableModels;

export declare function withClientIdentity(models: Models, identity: ClientIdentity): Models;
```

Referenced declarations: [`ClientIdentity`](client-identity.md#symbol-clientidentity), [`Models`](../model-registry.md#symbol-models), [`MutableModels`](../model-registry.md#symbol-mutablemodels).
