# packages/ai/src/auth/auth-provider.ts

[API index](../../../README.md)

Source: [`packages/ai/src/auth/auth-provider.ts`](../../../../../packages/ai/src/auth/auth-provider.ts).

## Symbol `ApiKeyAuth`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L71).

```ts
export interface ApiKeyAuth {
	name: string;
	login?(interaction: ProviderAuthInteraction): Promise<ApiKeyCredential>;
	check?(input: {
		ctx: AuthContext;
		credential?: ApiKeyCredential;
		signal: AbortSignal;
	}): Promise<AuthCheck | undefined>;
	resolve(input: {
		ctx: AuthContext;
		credential?: ApiKeyCredential;
		/** Unmerged environment values explicitly supplied for this auth resolution. */
		requestEnv?: Readonly<ProviderEnv>;
		signal: AbortSignal;
	}): Promise<AuthResult | undefined>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L72) |
| `login` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L73) |
| `check` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L74) |
| `resolve` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L79) |

Referenced declarations: [`ApiKeyCredential`](auth-provider.md#symbol-apikeycredential), [`AuthCheck`](auth-provider.md#symbol-authcheck), [`AuthContext`](auth-provider.md#symbol-authcontext), [`AuthResult`](auth-provider.md#symbol-authresult), [`ProviderAuthInteraction`](auth-provider.md#symbol-providerauthinteraction), [`ProviderEnv`](../provider-options.md#symbol-providerenv).

## Symbol `ApiKeyCredential`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L8).

```ts
export interface ApiKeyCredential {
	type: "api_key";
	key?: string;
	env?: ProviderEnv;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L9) |
| `key` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L10) |
| `env` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L11) |

Referenced declarations: [`ProviderEnv`](../provider-options.md#symbol-providerenv).

## Symbol `AuthCheck`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L43).

```ts
export interface AuthCheck {
	source?: string;
	type: AuthType;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `source` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L44) |
| `type` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L45) |

Referenced declarations: [`AuthType`](auth-provider.md#symbol-authtype).

## Symbol `AuthContext`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L34).

```ts
export interface AuthContext {
	env(name: string): Promise<string | undefined>;
	fileExists(path: string): Promise<boolean>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `env` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L35) |
| `fileExists` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L36) |

## Symbol `AuthEvent`

Kind: type.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L58).

```ts
export type AuthEvent = {
	type: "info";
	message: string;
	links?: readonly AuthInfoLink[];
} | {
	type: "auth_url";
	url: string;
	instructions?: string;
} | ({
	type: "device_code";
} & OAuthDeviceCodeInfo) | {
	type: "progress";
	message: string;
};
```

Referenced declarations: [`AuthInfoLink`](auth-provider.md#symbol-authinfolink), [`OAuthDeviceCodeInfo`](../oauth.md#symbol-oauthdevicecodeinfo).

## Symbol `AuthInfoLink`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L54).

```ts
export interface AuthInfoLink {
	url: string;
	label?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `url` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L55) |
| `label` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L56) |

## Symbol `AuthInteraction`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L63).

```ts
export interface AuthInteraction {
	signal?: AbortSignal;
	/** Called when the credential store accepts a login write. Cancellation can no longer prevent this attempt. */
	onCredentialCommit?(): void;
	prompt(prompt: AuthPrompt): Promise<string>;
	notify(event: AuthEvent): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L64) |
| `onCredentialCommit` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L66) |
| `prompt` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L67) |
| `notify` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L68) |

Referenced declarations: [`AuthEvent`](auth-provider.md#symbol-authevent), [`AuthPrompt`](auth-provider.md#symbol-authprompt).

## Symbol `AuthOperationOptions`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L21).

```ts
export interface AuthOperationOptions {
	signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L22) |

## Symbol `AuthPrompt`

Kind: type.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L48).

```ts
export type AuthPrompt = {
	signal?: AbortSignal;
} & ({
	type: "text";
	message: string;
	placeholder?: string;
	optional?: boolean;
} | {
	type: "secret";
	message: string;
	placeholder?: string;
} | {
	type: "manual_code";
	message: string;
	placeholder?: string;
} | {
	type: "select";
	message: string;
	options: readonly {
		id: string;
		label: string;
		description?: string;
	}[];
});
```

## Symbol `AuthResult`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L38).

```ts
export interface AuthResult {
	auth: ModelAuth;
	env?: ProviderEnv;
	source?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `auth` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L39) |
| `env` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L40) |
| `source` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L41) |

Referenced declarations: [`ModelAuth`](auth-provider.md#symbol-modelauth), [`ProviderEnv`](../provider-options.md#symbol-providerenv).

## Symbol `AuthType`

Kind: type.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L47).

```ts
export type AuthType = Credential["type"];
```

Referenced declarations: [`Credential`](auth-provider.md#symbol-credential).

## Symbol `Credential`

Kind: type.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L16).

```ts
export type Credential = ApiKeyCredential | OAuthCredential;
```

Referenced declarations: [`ApiKeyCredential`](auth-provider.md#symbol-apikeycredential), [`OAuthCredential`](auth-provider.md#symbol-oauthcredential).

## Symbol `CredentialInfo`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L17).

```ts
export interface CredentialInfo {
	providerId: string;
	type: Credential["type"];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `providerId` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L18) |
| `type` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L19) |

Referenced declarations: [`Credential`](auth-provider.md#symbol-credential).

## Symbol `CredentialStore`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L24).

```ts
export interface CredentialStore {
	read(providerId: string, options?: AuthOperationOptions): Promise<Credential | undefined>;
	list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]>;
	modify(providerId: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>, options?: AuthOperationOptions): Promise<Credential | undefined>;
	delete(providerId: string, options?: AuthOperationOptions): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L25) |
| `list` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L26) |
| `modify` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L27) |
| `delete` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L32) |

Referenced declarations: [`AuthOperationOptions`](auth-provider.md#symbol-authoperationoptions), [`Credential`](auth-provider.md#symbol-credential), [`CredentialInfo`](auth-provider.md#symbol-credentialinfo).

## Symbol `LoginOptions`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L87).

```ts
export interface LoginOptions {
	getDeviceId?: () => string;
	agentName?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `getDeviceId` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L88) |
| `agentName` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L89) |

## Symbol `ModelAuth`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L3).

```ts
export interface ModelAuth {
	apiKey?: string;
	headers?: ProviderHeaders;
	baseUrl?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `apiKey` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L4) |
| `headers` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L5) |
| `baseUrl` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L6) |

Referenced declarations: [`ProviderHeaders`](../provider-options.md#symbol-providerheaders).

## Symbol `OAuthAuth`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L91).

```ts
export interface OAuthAuth {
	name: string;
	isSubscription?: boolean;
	loginLabel?: string;
	signedInLabel?: string;
	login(interaction: ProviderAuthInteraction, options?: LoginOptions): Promise<OAuthCredential>;
	refresh(credential: OAuthCredential, signal: AbortSignal): Promise<OAuthCredential>;
	toAuth(credential: OAuthCredential): Promise<ModelAuth>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L92) |
| `isSubscription` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L93) |
| `loginLabel` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L94) |
| `signedInLabel` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L95) |
| `login` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L96) |
| `refresh` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L97) |
| `toAuth` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L98) |

Referenced declarations: [`LoginOptions`](auth-provider.md#symbol-loginoptions), [`ModelAuth`](auth-provider.md#symbol-modelauth), [`OAuthCredential`](auth-provider.md#symbol-oauthcredential), [`ProviderAuthInteraction`](auth-provider.md#symbol-providerauthinteraction).

## Symbol `OAuthCredential`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L13).

```ts
export interface OAuthCredential extends OAuthCredentials {
	type: "oauth";
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L14) |

Referenced declarations: [`OAuthCredentials`](../oauth.md#symbol-oauthcredentials).

## Symbol `ProviderAuth`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L100).

```ts
export interface ProviderAuth {
	apiKey?: ApiKeyAuth;
	oauth?: OAuthAuth;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `apiKey` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L101) |
| `oauth` | [Source](../../../../../packages/ai/src/auth/auth-provider.ts#L102) |

Referenced declarations: [`ApiKeyAuth`](auth-provider.md#symbol-apikeyauth), [`OAuthAuth`](auth-provider.md#symbol-oauthauth).

## Symbol `ProviderAuthInteraction`

Kind: type.

[Source declaration](../../../../../packages/ai/src/auth/auth-provider.ts#L70).

```ts
export type ProviderAuthInteraction = AuthInteraction & {
	signal: AbortSignal;
};
```

Referenced declarations: [`AuthInteraction`](auth-provider.md#symbol-authinteraction).
