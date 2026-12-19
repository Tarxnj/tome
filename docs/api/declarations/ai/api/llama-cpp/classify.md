# packages/ai/src/api/llama-cpp/classify.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/llama-cpp/classify.ts`](../../../../../../packages/ai/src/api/llama-cpp/classify.ts).

## Symbol `LabeledQuestion`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L14).

```ts
export interface LabeledQuestion {
	content: string;
	labels: string[];
	keys: string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `content` | [Source](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L15) |
| `labels` | [Source](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L16) |
| `keys` | [Source](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L17) |

## Symbol `answerFromProbabilities`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L93).

```ts
export declare function answerFromProbabilities(question: ClassifierQuestion, keys: readonly string[], probabilities: readonly number[]): ClassifierAnswer;
```

Referenced declarations: [`ClassifierAnswer`](../../message-types.md#symbol-classifieranswer), [`ClassifierQuestion`](../../message-types.md#symbol-classifierquestion).

## Symbol `classify`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L227).

```ts
declare const classify: ClassifierFunction;
```

Referenced declarations: [`ClassifierFunction`](../../provider-options.md#symbol-classifierfunction).

## Symbol `labelProbabilities`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L81).

```ts
export declare function labelProbabilities(logprobs: readonly number[], temperature: number): number[];
```

## Symbol `llamaServerRoot`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L20).

```ts
export declare function llamaServerRoot(url: string): string;
```

## Symbol `peakConfidence`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L87).

```ts
export declare function peakConfidence(probabilities: readonly number[]): number;
```

## Symbol `renderQuestion`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/llama-cpp/classify.ts#L57).

```ts
export declare function renderQuestion(context: ClassifierContext, id: string): LabeledQuestion;
```

Referenced declarations: [`ClassifierContext`](../../message-types.md#symbol-classifiercontext), [`LabeledQuestion`](classify.md#symbol-labeledquestion).
