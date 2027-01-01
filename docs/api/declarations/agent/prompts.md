# packages/agent/src/prompts.ts

[API index](../../README.md)

Source: [`packages/agent/src/prompts.ts`](../../../../packages/agent/src/prompts.ts).

## Symbol `PromptArguments`

Kind: interface.

[Source declaration](../../../../packages/agent/src/prompts.ts#L2).

```ts
export interface PromptArguments {
	readonly positional: readonly string[];
	/** Keys start with an ASCII letter and contain up to 64 letters, digits, underscores or hyphens. */
	readonly named: Readonly<Record<string, string>>;
	/** Input order when named values precede positional arguments. List each one-based position and name exactly once. */
	readonly order?: readonly string[];
	/** Parameters with selected text must be used when rendering. */
	readonly selected?: Readonly<Record<string, string>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `positional` | [Source](../../../../packages/agent/src/prompts.ts#L3) |
| `named` | [Source](../../../../packages/agent/src/prompts.ts#L5) |
| `order` | [Source](../../../../packages/agent/src/prompts.ts#L7) |
| `selected` | [Source](../../../../packages/agent/src/prompts.ts#L9) |

## Symbol `PromptTemplateError`

Kind: class.

[Source declaration](../../../../packages/agent/src/prompts.ts#L12).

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
| `code` | [Source](../../../../packages/agent/src/prompts.ts#L13) |
| `parameter` | [Source](../../../../packages/agent/src/prompts.ts#L14) |
| `constructor` | [Source](../../../../packages/agent/src/prompts.ts#L15) |

## Symbol `Selection`

Kind: type.

[Source declaration](../../../../packages/agent/src/prompts.ts#L27).

```ts
type Selection = {
	readonly start: number;
	readonly text: string;
};
```

## Symbol `UnusedPromptArgument`

Kind: type.

[Source declaration](../../../../packages/agent/src/prompts.ts#L191).

```ts
export type UnusedPromptArgument = {
	readonly kind: "positional";
	readonly index: number;
	readonly value: string;
} | {
	readonly kind: "named";
	readonly name: string;
	readonly value: string;
};
```

## Symbol `expandPositionalPrompt`

Kind: function.

[Source declaration](../../../../packages/agent/src/prompts.ts#L134).

```ts
export declare function expandPositionalPrompt(template: string, input: string, literals?: readonly Selection[]): {
	text: string;
	positions: number[];
};
```

Referenced declarations: [`Selection`](prompts.md#symbol-selection).

## Symbol `parsePromptArguments`

Kind: function.

[Source declaration](../../../../packages/agent/src/prompts.ts#L104).

```ts
export declare function parsePromptArguments(input: string, literals?: readonly Selection[]): PromptArguments;
```

Referenced declarations: [`PromptArguments`](prompts.md#symbol-promptarguments), [`Selection`](prompts.md#symbol-selection).

## Symbol `previewPromptTemplate`

Kind: function.

[Source declaration](../../../../packages/agent/src/prompts.ts#L196).

```ts
export declare function previewPromptTemplate(template: string, input: string | PromptArguments, extras?: "omit" | "include"): {
	text: string;
	unused: UnusedPromptArgument[];
};
```

Referenced declarations: [`PromptArguments`](prompts.md#symbol-promptarguments), [`UnusedPromptArgument`](prompts.md#symbol-unusedpromptargument).

## Symbol `renderPromptTemplate`

Kind: function.

[Source declaration](../../../../packages/agent/src/prompts.ts#L187).

```ts
export declare function renderPromptTemplate(template: string, input: string | PromptArguments): string;
```

Referenced declarations: [`PromptArguments`](prompts.md#symbol-promptarguments).
