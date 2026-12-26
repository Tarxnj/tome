# packages/spine/src/auth/credentials.ts

[API index](../../../README.md)

Source: [`packages/spine/src/auth/credentials.ts`](../../../../../packages/spine/src/auth/credentials.ts).

## Symbol `CredentialOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/auth/credentials.ts#L33).

```ts
export interface CredentialOptions {
	readonly origins?: readonly string[];
	readonly cookie?: string;
	readonly header?: string;
	readonly protocol?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `origins` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L34) |
| `cookie` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L35) |
| `header` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L36) |
| `protocol` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L37) |

## Symbol `RequestCredentials`

Kind: class.

[Source declaration](../../../../../packages/spine/src/auth/credentials.ts#L41).

```ts
export declare class RequestCredentials {
	readonly token: string;
	constructor(options?: CredentialOptions);
	addAllowedOrigin(value: string): void;
	addAllowedHost(host: string): void;
	isHostAllowed(req: IncomingMessage): boolean;
	isCrossSiteFetch(req: IncomingMessage): boolean;
	isOriginAllowed(req: IncomingMessage): boolean;
	hasValidToken(req: IncomingMessage): boolean;
	cookieHeader(): string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `token` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L42) |
| `constructor` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L46) |
| `addAllowedOrigin` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L52) |
| `addAllowedHost` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L55) |
| `isHostAllowed` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L58) |
| `isCrossSiteFetch` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L65) |
| `isOriginAllowed` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L78) |
| `hasValidToken` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L82) |
| `cookieHeader` | [Source](../../../../../packages/spine/src/auth/credentials.ts#L96) |

Referenced declarations: [`CredentialOptions`](credentials.md#symbol-credentialoptions).

## Symbol `credentialHash`

Kind: function.

[Source declaration](../../../../../packages/spine/src/auth/credentials.ts#L5).

```ts
export declare function credentialHash(input: string): string;
```

## Symbol `parseCookieHeader`

Kind: function.

[Source declaration](../../../../../packages/spine/src/auth/credentials.ts#L18).

```ts
export declare function parseCookieHeader(header: string | undefined): Record<string, string>;
```

## Symbol `remoteOriginAllowed`

Kind: function.

[Source declaration](../../../../../packages/spine/src/auth/credentials.ts#L102).

```ts
export declare function remoteOriginAllowed(req: IncomingMessage, expected: string): boolean;
```

## Symbol `safeEqualStrings`

Kind: function.

[Source declaration](../../../../../packages/spine/src/auth/credentials.ts#L10).

```ts
export declare function safeEqualStrings(a: string, b: string): boolean;
```
