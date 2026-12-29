# packages/kit/src/client/terminal-content.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-content.ts`](../../../../../packages/kit/src/client/terminal-content.ts).

## Symbol `TerminalCapabilities`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-content.ts#L7).

```ts
export interface TerminalCapabilities {
	readonly color: boolean;
	readonly images: "none" | "kitty" | "iterm2";
	/** Opt in to clickable web and email links on capable terminals. */
	readonly links?: "osc8";
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `color` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L8) |
| `images` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L9) |
| `links` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L11) |

## Symbol `TerminalContent`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-content.ts#L23).

```ts
export type TerminalContent = readonly (string | TerminalMarkdown | TerminalImage)[];
```

Referenced declarations: [`TerminalImage`](terminal-content.md#symbol-terminalimage), [`TerminalMarkdown`](terminal-markdown.md#symbol-terminalmarkdown).

## Symbol `TerminalImage`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-content.ts#L13).

```ts
export interface TerminalImage {
	readonly kind: "image";
	/** Base64 PNG, JPEG, static GIF or static WebP bytes, with no data URL prefix. */
	readonly data: string;
	/** Optional base64 PNG rendition for Kitty when the source is in a different format. */
	readonly pngFallback?: string;
	readonly alt: string;
	readonly columns?: number;
	readonly rows?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `kind` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L14) |
| `data` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L16) |
| `pngFallback` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L18) |
| `alt` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L19) |
| `columns` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L20) |
| `rows` | [Source](../../../../../packages/kit/src/client/terminal-content.ts#L21) |

## Symbol `renderTerminalContent`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-content.ts#L166).

```ts
export declare function renderTerminalContent(content: TerminalContent, width: number, options?: {
	color?: boolean;
	links?: "osc8";
}): string[];
```

Referenced declarations: [`TerminalContent`](terminal-content.md#symbol-terminalcontent).

## Symbol `terminalImage`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-content.ts#L72).

```ts
export declare function terminalImage(options: {
	data: Uint8Array;
	pngFallback?: Uint8Array;
	alt: string;
	columns?: number;
	rows?: number;
}): TerminalImage;
```

Referenced declarations: [`TerminalImage`](terminal-content.md#symbol-terminalimage).
