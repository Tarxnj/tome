# packages/evals/src/plan.ts

[API index](../../README.md)

Source: [`packages/evals/src/plan.ts`](../../../../packages/evals/src/plan.ts).

## Symbol `EvaluationCase`

Kind: type.

[Source declaration](../../../../packages/evals/src/plan.ts#L38).

```ts
export type EvaluationCase = EvaluationPlan["cases"][number];
```

Referenced declarations: [`EvaluationPlan`](plan.md#symbol-evaluationplan).

## Symbol `EvaluationPlan`

Kind: type.

[Source declaration](../../../../packages/evals/src/plan.ts#L37).

```ts
export type EvaluationPlan = Static<typeof schema>;
```

Referenced declarations: [`schema`](plan.md#symbol-schema).

## Symbol `EvaluationVariant`

Kind: type.

[Source declaration](../../../../packages/evals/src/plan.ts#L39).

```ts
export type EvaluationVariant = EvaluationPlan["variants"][number];
```

Referenced declarations: [`EvaluationPlan`](plan.md#symbol-evaluationplan).

## Symbol `parseEvaluationPlan`

Kind: function.

[Source declaration](../../../../packages/evals/src/plan.ts#L42).

```ts
export declare function parseEvaluationPlan(value: unknown, models?: Pick<Models, "getModel">): EvaluationPlan;
```

Referenced declarations: [`EvaluationPlan`](plan.md#symbol-evaluationplan), [`Models`](../ai/model-registry.md#symbol-models).

## Symbol `schema`

Kind: value.

[Source declaration](../../../../packages/evals/src/plan.ts#L11).

```ts
declare const schema: Type.TObject<{
	id: Type.TString;
	repeats: Type.TInteger;
	budget: Type.TObject<{
		maxTrials: Type.TInteger;
		maxTurns: Type.TInteger;
		maxTokens: Type.TInteger;
		timeoutMs: Type.TInteger;
	}>;
	cases: Type.TArray<Type.TObject<{
		id: Type.TString;
		prompt: Type.TString;
		expected: Type.TString;
	}>>;
	variants: Type.TArray<Type.TObject<{
		id: Type.TString;
		provider: Type.TString;
		model: Type.TString;
		instructions: Type.TOptional<Type.TString>;
	}>>;
}>;
```
