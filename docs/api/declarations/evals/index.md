# packages/evals/src/index.ts

[API index](../../README.md)

Source: [`packages/evals/src/index.ts`](../../../../packages/evals/src/index.ts).

## Symbol `Awaitable`

Kind: type.

[Source declaration](../../../../packages/evals/src/index.ts#L19).

```ts
type Awaitable<T> = T | Promise<T>;
```

## Symbol `EvaluationFixture`

Kind: interface.

[Source declaration](../../../../packages/evals/src/index.ts#L21).

```ts
export interface EvaluationFixture {
	extensions?: readonly Extension[];
	env?: CreateRuntimeOptions["env"];
	grade?(result: PromptResult, signal: AbortSignal): Awaitable<number>;
	dispose?(): Awaitable<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `extensions` | [Source](../../../../packages/evals/src/index.ts#L22) |
| `env` | [Source](../../../../packages/evals/src/index.ts#L23) |
| `grade` | [Source](../../../../packages/evals/src/index.ts#L24) |
| `dispose` | [Source](../../../../packages/evals/src/index.ts#L25) |

Referenced declarations: [`Awaitable`](index.md#symbol-awaitable), [`CreateRuntimeOptions`](../agent/runtime/agent-runtime.md#symbol-createruntimeoptions), [`Extension`](../agent/extensions/agent-extension.md#symbol-extension), [`PromptResult`](../agent/runtime/agent-runtime.md#symbol-promptresult).

## Symbol `EvaluationOptions`

Kind: interface.

[Source declaration](../../../../packages/evals/src/index.ts#L33).

```ts
export interface EvaluationOptions {
	models: Models;
	signal?: AbortSignal;
	recordAnswers?: boolean;
	prepare?(context: TrialContext): Awaitable<EvaluationFixture>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `models` | [Source](../../../../packages/evals/src/index.ts#L34) |
| `signal` | [Source](../../../../packages/evals/src/index.ts#L35) |
| `recordAnswers` | [Source](../../../../packages/evals/src/index.ts#L36) |
| `prepare` | [Source](../../../../packages/evals/src/index.ts#L37) |

Referenced declarations: [`Awaitable`](index.md#symbol-awaitable), [`EvaluationFixture`](index.md#symbol-evaluationfixture), [`Models`](../ai/model-registry.md#symbol-models), [`TrialContext`](index.md#symbol-trialcontext).

## Symbol `EvaluationReport`

Kind: interface.

[Source declaration](../../../../packages/evals/src/index.ts#L59).

```ts
export interface EvaluationReport {
	format: 1;
	version: string;
	node: string;
	digest: string;
	startedAt: string;
	plan: EvaluationPlan;
	trials: TrialResult[];
	comparisons: PairedComparison[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `format` | [Source](../../../../packages/evals/src/index.ts#L60) |
| `version` | [Source](../../../../packages/evals/src/index.ts#L61) |
| `node` | [Source](../../../../packages/evals/src/index.ts#L62) |
| `digest` | [Source](../../../../packages/evals/src/index.ts#L63) |
| `startedAt` | [Source](../../../../packages/evals/src/index.ts#L64) |
| `plan` | [Source](../../../../packages/evals/src/index.ts#L65) |
| `trials` | [Source](../../../../packages/evals/src/index.ts#L66) |
| `comparisons` | [Source](../../../../packages/evals/src/index.ts#L67) |

Referenced declarations: [`EvaluationPlan`](plan.md#symbol-evaluationplan), [`PairedComparison`](index.md#symbol-pairedcomparison), [`TrialResult`](index.md#symbol-trialresult).

## Symbol `Failure`

Kind: type.

[Source declaration](../../../../packages/evals/src/index.ts#L39).

```ts
type Failure = "prepare" | "model" | "timeout" | "grade" | "cleanup";
```

## Symbol `PairedComparison`

Kind: interface.

[Source declaration](../../../../packages/evals/src/index.ts#L50).

```ts
export interface PairedComparison {
	baseline: string;
	variant: string;
	wins: number;
	ties: number;
	losses: number;
	incomplete: number;
	meanDelta: number | null;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `baseline` | [Source](../../../../packages/evals/src/index.ts#L51) |
| `variant` | [Source](../../../../packages/evals/src/index.ts#L52) |
| `wins` | [Source](../../../../packages/evals/src/index.ts#L53) |
| `ties` | [Source](../../../../packages/evals/src/index.ts#L54) |
| `losses` | [Source](../../../../packages/evals/src/index.ts#L55) |
| `incomplete` | [Source](../../../../packages/evals/src/index.ts#L56) |
| `meanDelta` | [Source](../../../../packages/evals/src/index.ts#L57) |

## Symbol `TrialContext`

Kind: interface.

[Source declaration](../../../../packages/evals/src/index.ts#L27).

```ts
export interface TrialContext {
	task: Readonly<EvaluationCase>;
	variant: Readonly<EvaluationVariant>;
	repeat: number;
	signal: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `task` | [Source](../../../../packages/evals/src/index.ts#L28) |
| `variant` | [Source](../../../../packages/evals/src/index.ts#L29) |
| `repeat` | [Source](../../../../packages/evals/src/index.ts#L30) |
| `signal` | [Source](../../../../packages/evals/src/index.ts#L31) |

Referenced declarations: [`EvaluationCase`](plan.md#symbol-evaluationcase), [`EvaluationVariant`](plan.md#symbol-evaluationvariant).

## Symbol `TrialResult`

Kind: interface.

[Source declaration](../../../../packages/evals/src/index.ts#L40).

```ts
export interface TrialResult {
	task: string;
	variant: string;
	repeat: number;
	durationMs: number;
	score: number | null;
	failure?: Failure;
	answer?: string;
	usage?: UsageState;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `task` | [Source](../../../../packages/evals/src/index.ts#L41) |
| `variant` | [Source](../../../../packages/evals/src/index.ts#L42) |
| `repeat` | [Source](../../../../packages/evals/src/index.ts#L43) |
| `durationMs` | [Source](../../../../packages/evals/src/index.ts#L44) |
| `score` | [Source](../../../../packages/evals/src/index.ts#L45) |
| `failure` | [Source](../../../../packages/evals/src/index.ts#L46) |
| `answer` | [Source](../../../../packages/evals/src/index.ts#L47) |
| `usage` | [Source](../../../../packages/evals/src/index.ts#L48) |

Referenced declarations: [`Failure`](index.md#symbol-failure), [`UsageState`](../agent/conversations/conversation-records.md#symbol-usagestate).

## Symbol `runEvaluation`

Kind: function.

[Source declaration](../../../../packages/evals/src/index.ts#L199).

```ts
export declare function runEvaluation(input: EvaluationPlan, options: EvaluationOptions): Promise<EvaluationReport>;
```

Referenced declarations: [`EvaluationOptions`](index.md#symbol-evaluationoptions), [`EvaluationPlan`](plan.md#symbol-evaluationplan), [`EvaluationReport`](index.md#symbol-evaluationreport).
