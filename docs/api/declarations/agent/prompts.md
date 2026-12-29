# packages/agent/src/prompts.ts

[API index](../../README.md)

Source: [`packages/agent/src/prompts.ts`](../../../../packages/agent/src/prompts.ts).

## Symbol `PromptArguments`

Kind: interface.

[Source declaration](../../../../packages/agent/src/prompts.ts#L2).

```ts
export interface PromptArguments {
	readonly positional: readonly string[];
	readonly named: Readonly<Record<string, string>>;
	/** Parameters with selected text must be used when rendering. */
	readonly selected?: Readonly<Record<string, string>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `positional` | [Source](../../../../packages/agent/src/prompts.ts#L3) |
| `named` | [Source](../../../../packages/agent/src/prompts.ts#L4) |
| `selected` | [Source](../../../../packages/agent/src/prompts.ts#L6) |

## Symbol `PromptTemplateError`

Kind: class.

[Source declaration](../../../../packages/agent/src/prompts.ts#L9).

```ts
export declare class PromptTemplateError extends Error {
	readonly code: "invalid-arguments" | "invalid-template" | "missing-argument" | "limit-exceeded";
	readonly parameter: string | undefined;
	constructor(code: PromptTemplateError["code"], message: string, parameter?: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../packages/agent/src/prompts.ts#L10) |
| `parameter` | [Source](../../../../packages/agent/src/prompts.ts#L11) |
| `constructor` | [Source](../../../../packages/agent/src/prompts.ts#L12) |

## Symbol `parsePromptArguments`

Kind: function.

[Source declaration](../../../../packages/agent/src/prompts.ts#L28).

```ts
export declare function parsePromptArguments(input: string, literals?: readonly {
	readonly start: number;
	readonly text: string;
}[]): PromptArguments;
```

Referenced declarations: [`PromptArguments`](prompts.md#symbol-promptarguments).

## Symbol `renderPromptTemplate`

Kind: function.

[Source declaration](../../../../packages/agent/src/prompts.ts#L100).

```ts
export declare function renderPromptTemplate(template: string, input: string | PromptArguments): string;
```

Referenced declarations: [`PromptArguments`](prompts.md#symbol-promptarguments).
