# packages/ai/src/api/tome/decision.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/tome/decision.ts`](../../../../../../packages/ai/src/api/tome/decision.ts).

## Symbol `TomeDecisionOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/tome/decision.ts#L14).

```ts
export interface TomeDecisionOptions extends ClassifierOptions {
	sessionId?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `sessionId` | [Source](../../../../../../packages/ai/src/api/tome/decision.ts#L15) |

Referenced declarations: [`ClassifierOptions`](../../provider-options.md#symbol-classifieroptions).

## Symbol `TomeDecisionRequest`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/tome/decision.ts#L17).

```ts
export type TomeDecisionRequest = {
	model: string;
	context: ClassifierContext;
	options?: {
		sessionId?: string;
	};
};
```

Referenced declarations: [`ClassifierContext`](../../message-types.md#symbol-classifiercontext).

## Symbol `TomeDecisionResponse`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/tome/decision.ts#L22).

```ts
export type TomeDecisionResponse = {
	answers: Record<string, ClassifierAnswer>;
	usage?: Usage;
	responseId?: string;
};
```

Referenced declarations: [`ClassifierAnswer`](../../message-types.md#symbol-classifieranswer), [`Usage`](../../message-types.md#symbol-usage).

## Symbol `classify`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/tome/decision.ts#L71).

```ts
declare const classify: ClassifierFunction<TomeDecisionOptions>;
```

Referenced declarations: [`ClassifierFunction`](../../provider-options.md#symbol-classifierfunction), [`TomeDecisionOptions`](decision.md#symbol-tomedecisionoptions).
