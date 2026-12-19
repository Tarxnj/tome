# packages/ai/src/utils/oauth-page.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/oauth-page.ts`](../../../../../packages/ai/src/utils/oauth-page.ts).

## Symbol `oauthErrorHtml`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/oauth-page.ts#L76).

```ts
export declare function oauthErrorHtml(message: string, details?: string): string;
```

## Symbol `oauthPageHeaders`

Kind: value.

[Source declaration](../../../../../packages/ai/src/utils/oauth-page.ts#L1).

```ts
declare const oauthPageHeaders: {
	readonly "content-type": "text/html; charset=utf-8";
	readonly "cache-control": "no-store";
	readonly "referrer-policy": "no-referrer";
	readonly "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";
};
```

## Symbol `oauthPendingHtml`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/oauth-page.ts#L72).

```ts
export declare function oauthPendingHtml(message: string): string;
```

## Symbol `oauthSuccessHtml`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/oauth-page.ts#L68).

```ts
export declare function oauthSuccessHtml(message: string): string;
```
