# packages/spine/src/http/web-page.ts

[API index](../../../README.md)

Source: [`packages/spine/src/http/web-page.ts`](../../../../../packages/spine/src/http/web-page.ts).

## Symbol `WebPage`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/http/web-page.ts#L27).

```ts
export interface WebPage {
	/** A trusted build directory containing only public assets. Files under assets/ need content-based names. */
	directory: string | null;
	entry?: string;
	/** Trusted host markup only. Pass application data via startup. */
	head?: string;
	/** Public JSON for the authenticated page, available through readPageData. */
	startup?: unknown;
	cookie?: string;
	policy?: string;
	mediaTypes?: Readonly<Record<string, string>>;
	/** HTML for a host running without a web build. */
	fallback?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `directory` | [Source](../../../../../packages/spine/src/http/web-page.ts#L29) |
| `entry` | [Source](../../../../../packages/spine/src/http/web-page.ts#L30) |
| `head` | [Source](../../../../../packages/spine/src/http/web-page.ts#L32) |
| `startup` | [Source](../../../../../packages/spine/src/http/web-page.ts#L34) |
| `cookie` | [Source](../../../../../packages/spine/src/http/web-page.ts#L35) |
| `policy` | [Source](../../../../../packages/spine/src/http/web-page.ts#L36) |
| `mediaTypes` | [Source](../../../../../packages/spine/src/http/web-page.ts#L37) |
| `fallback` | [Source](../../../../../packages/spine/src/http/web-page.ts#L39) |

## Symbol `serveWebPage`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/web-page.ts#L85).

```ts
export declare function serveWebPage(res: ServerResponse, options: WebPage, url?: URL): void;
```

Referenced declarations: [`WebPage`](web-page.md#symbol-webpage).

## Symbol `webMimeTypes`

Kind: value.

[Source declaration](../../../../../packages/spine/src/http/web-page.ts#L7).

```ts
declare const webMimeTypes: Readonly<Record<string, string>>;
```
