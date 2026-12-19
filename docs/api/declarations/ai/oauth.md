# packages/ai/src/oauth.ts

[API index](../../README.md)

Source: [`packages/ai/src/oauth.ts`](../../../../packages/ai/src/oauth.ts).

## Symbol `OAuthAuthInfo`

Kind: interface.

[Source declaration](../../../../packages/ai/src/oauth.ts#L12).

```ts
export interface OAuthAuthInfo {
	url: string;
	instructions?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `url` | [Source](../../../../packages/ai/src/oauth.ts#L13) |
| `instructions` | [Source](../../../../packages/ai/src/oauth.ts#L14) |

## Symbol `OAuthCredentials`

Kind: interface.

[Source declaration](../../../../packages/ai/src/oauth.ts#L1).

```ts
export interface OAuthCredentials {
	refresh: string;
	access: string;
	expires: number;
	[key: string]: unknown;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `refresh` | [Source](../../../../packages/ai/src/oauth.ts#L2) |
| `access` | [Source](../../../../packages/ai/src/oauth.ts#L3) |
| `expires` | [Source](../../../../packages/ai/src/oauth.ts#L4) |
| `[key: string]: unknown;` | [Source](../../../../packages/ai/src/oauth.ts#L1) |

## Symbol `OAuthDeviceCodeInfo`

Kind: interface.

[Source declaration](../../../../packages/ai/src/oauth.ts#L16).

```ts
export interface OAuthDeviceCodeInfo {
	userCode: string;
	verificationUri: string;
	/** Offer to open the browser after confirmation; enabled by default. */
	openBrowserOnConfirm?: boolean;
	/** Offer to replace the clipboard with the code after confirmation; enabled by default. */
	copyCodeOnConfirm?: boolean;
	intervalSeconds?: number;
	expiresInSeconds?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `userCode` | [Source](../../../../packages/ai/src/oauth.ts#L17) |
| `verificationUri` | [Source](../../../../packages/ai/src/oauth.ts#L18) |
| `openBrowserOnConfirm` | [Source](../../../../packages/ai/src/oauth.ts#L20) |
| `copyCodeOnConfirm` | [Source](../../../../packages/ai/src/oauth.ts#L22) |
| `intervalSeconds` | [Source](../../../../packages/ai/src/oauth.ts#L23) |
| `expiresInSeconds` | [Source](../../../../packages/ai/src/oauth.ts#L24) |

## Symbol `OAuthLoginCallbacks`

Kind: interface.

[Source declaration](../../../../packages/ai/src/oauth.ts#L34).

```ts
export interface OAuthLoginCallbacks {
	onAuth(info: OAuthAuthInfo): void;
	onDeviceCode(info: OAuthDeviceCodeInfo): void;
	onPrompt(prompt: OAuthPrompt): Promise<string>;
	onProgress?(message: string): void;
	onManualCodeInput?(): Promise<string>;
	onSelect(prompt: OAuthSelectPrompt): Promise<string | undefined>;
	signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onAuth` | [Source](../../../../packages/ai/src/oauth.ts#L35) |
| `onDeviceCode` | [Source](../../../../packages/ai/src/oauth.ts#L36) |
| `onPrompt` | [Source](../../../../packages/ai/src/oauth.ts#L37) |
| `onProgress` | [Source](../../../../packages/ai/src/oauth.ts#L38) |
| `onManualCodeInput` | [Source](../../../../packages/ai/src/oauth.ts#L39) |
| `onSelect` | [Source](../../../../packages/ai/src/oauth.ts#L40) |
| `signal` | [Source](../../../../packages/ai/src/oauth.ts#L41) |

Referenced declarations: [`OAuthAuthInfo`](oauth.md#symbol-oauthauthinfo), [`OAuthDeviceCodeInfo`](oauth.md#symbol-oauthdevicecodeinfo), [`OAuthPrompt`](oauth.md#symbol-oauthprompt), [`OAuthSelectPrompt`](oauth.md#symbol-oauthselectprompt).

## Symbol `OAuthPrompt`

Kind: interface.

[Source declaration](../../../../packages/ai/src/oauth.ts#L7).

```ts
export interface OAuthPrompt {
	message: string;
	placeholder?: string;
	allowEmpty?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `message` | [Source](../../../../packages/ai/src/oauth.ts#L8) |
| `placeholder` | [Source](../../../../packages/ai/src/oauth.ts#L9) |
| `allowEmpty` | [Source](../../../../packages/ai/src/oauth.ts#L10) |

## Symbol `OAuthSelectOption`

Kind: interface.

[Source declaration](../../../../packages/ai/src/oauth.ts#L26).

```ts
export interface OAuthSelectOption {
	id: string;
	label: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../packages/ai/src/oauth.ts#L27) |
| `label` | [Source](../../../../packages/ai/src/oauth.ts#L28) |

## Symbol `OAuthSelectPrompt`

Kind: interface.

[Source declaration](../../../../packages/ai/src/oauth.ts#L30).

```ts
export interface OAuthSelectPrompt {
	message: string;
	options: OAuthSelectOption[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `message` | [Source](../../../../packages/ai/src/oauth.ts#L31) |
| `options` | [Source](../../../../packages/ai/src/oauth.ts#L32) |

Referenced declarations: [`OAuthSelectOption`](oauth.md#symbol-oauthselectoption).
