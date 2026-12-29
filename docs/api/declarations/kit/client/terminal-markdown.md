# packages/kit/src/client/terminal-markdown.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-markdown.ts`](../../../../../packages/kit/src/client/terminal-markdown.ts).

## Symbol `TerminalMarkdown`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-markdown.ts#L6).

```ts
export interface TerminalMarkdown {
	readonly kind: "markdown";
	readonly source: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `kind` | [Source](../../../../../packages/kit/src/client/terminal-markdown.ts#L7) |
| `source` | [Source](../../../../../packages/kit/src/client/terminal-markdown.ts#L8) |

## Symbol `terminalMarkdown`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-markdown.ts#L32).

```ts
export declare function terminalMarkdown(source: string): TerminalMarkdown;
```

Referenced declarations: [`TerminalMarkdown`](terminal-markdown.md#symbol-terminalmarkdown).
