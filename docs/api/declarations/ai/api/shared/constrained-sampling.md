# packages/ai/src/api/shared/constrained-sampling.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/constrained-sampling.ts`](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts).

## Symbol `GrammarConstrainedSampling`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L120).

```ts
export interface GrammarConstrainedSampling {
	format: "lark" | "regex";
	definition: string;
	inputProperty: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `format` | [Source](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L121) |
| `definition` | [Source](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L122) |
| `inputProperty` | [Source](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L123) |

## Symbol `GrammarToolInputJsonBuffer`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L125).

```ts
export interface GrammarToolInputJsonBuffer {
	input: string;
	started: boolean;
	closed: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `input` | [Source](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L126) |
| `started` | [Source](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L127) |
| `closed` | [Source](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L128) |

## Symbol `UnsupportedStrictSchemaKeywordCheck`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L5).

```ts
export type UnsupportedStrictSchemaKeywordCheck = (key: string, value: unknown) => boolean;
```

## Symbol `appendGrammarToolInputJsonDelta`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L140).

```ts
export declare function appendGrammarToolInputJsonDelta(buffer: GrammarToolInputJsonBuffer, inputProperty: string, delta: string): string | undefined;
```

Referenced declarations: [`GrammarToolInputJsonBuffer`](constrained-sampling.md#symbol-grammartoolinputjsonbuffer).

## Symbol `closeGrammarToolInputJson`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L153).

```ts
export declare function closeGrammarToolInputJson(buffer: GrammarToolInputJsonBuffer, inputProperty: string, finalInput: string | undefined): string | undefined;
```

Referenced declarations: [`GrammarToolInputJsonBuffer`](constrained-sampling.md#symbol-grammartoolinputjsonbuffer).

## Symbol `createGrammarToolInputProperties`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L231).

```ts
export declare function createGrammarToolInputProperties(tools: Tool[] | undefined, supportsOpenAIGrammarTools: boolean): ReadonlyMap<string, string>;
```

Referenced declarations: [`Tool`](../../message-types.md#symbol-tool).

## Symbol `getGrammarToolInput`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L130).

```ts
export declare function getGrammarToolInput(toolName: string, arguments_: Record<string, unknown>, inputProperty: string): string;
```

## Symbol `getJsonSchemaToolParameters`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L113).

```ts
export declare function getJsonSchemaToolParameters(tool: Tool, strictMode: boolean | undefined): Tool["parameters"];
```

Referenced declarations: [`Tool`](../../message-types.md#symbol-tool).

## Symbol `makeStrictJsonSchema`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L103).

```ts
export declare function makeStrictJsonSchema(schema: Tool["parameters"], unsupported?: UnsupportedStrictSchemaKeywordCheck): Record<string, unknown>;
```

Referenced declarations: [`Tool`](../../message-types.md#symbol-tool), [`UnsupportedStrictSchemaKeywordCheck`](constrained-sampling.md#symbol-unsupportedstrictschemakeywordcheck).

## Symbol `prefersJsonSchemaStrictSampling`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L116).

```ts
export declare function prefersJsonSchemaStrictSampling(tool: Tool): boolean;
```

Referenced declarations: [`Tool`](../../message-types.md#symbol-tool).

## Symbol `resolveGrammarConstrainedSampling`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L194).

```ts
export declare function resolveGrammarConstrainedSampling(tool: Tool, supportsOpenAIGrammarTools: boolean): GrammarConstrainedSampling | undefined;
```

Referenced declarations: [`GrammarConstrainedSampling`](constrained-sampling.md#symbol-grammarconstrainedsampling), [`Tool`](../../message-types.md#symbol-tool).

## Symbol `resolveJsonSchemaStrictSampling`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/constrained-sampling.ts#L171).

```ts
export declare function resolveJsonSchemaStrictSampling(tool: Tool, supportsStrictMode: boolean, unsupported?: UnsupportedStrictSchemaKeywordCheck): boolean | undefined;
```

Referenced declarations: [`Tool`](../../message-types.md#symbol-tool), [`UnsupportedStrictSchemaKeywordCheck`](constrained-sampling.md#symbol-unsupportedstrictschemakeywordcheck).
