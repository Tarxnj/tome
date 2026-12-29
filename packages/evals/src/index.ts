import {
	createRuntime,
	defineAgent,
	type CreateRuntimeOptions,
	type Extension,
	type PromptResult,
	type UsageState,
} from "@tome/agent";
import { contentText, TOME_AI_VERSION, type Models } from "@tome/ai";
import {
	parseEvaluationPlan,
	planDigest,
	type EvaluationPlan,
	type EvaluationVariant,
	type EvaluationCase,
} from "./plan.ts";
export { parseEvaluationPlan, type EvaluationPlan, type EvaluationCase, type EvaluationVariant };

type Awaitable<T> = T | Promise<T>;
/** Create a fresh fixture per trial. A custom grade must be a finite number from zero to one. */
export interface EvaluationFixture {
	extensions?: readonly Extension[];
	env?: CreateRuntimeOptions["env"];
	grade?(result: PromptResult, signal: AbortSignal): Awaitable<number>;
	dispose?(): Awaitable<void>;
}
export interface TrialContext {
	task: Readonly<EvaluationCase>;
	variant: Readonly<EvaluationVariant>;
	repeat: number;
	signal: AbortSignal;
}
export interface EvaluationOptions {
	models: Models;
	signal?: AbortSignal;
	recordAnswers?: boolean;
	prepare?(context: TrialContext): Awaitable<EvaluationFixture>;
}
type Failure = "prepare" | "model" | "timeout" | "grade" | "cleanup";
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
export interface PairedComparison {
	baseline: string;
	variant: string;
	wins: number;
	ties: number;
	losses: number;
	incomplete: number;
	meanDelta: number | null;
}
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

async function measure(
	plan: EvaluationPlan,
	options: EvaluationOptions,
	task: EvaluationCase,
	variant: EvaluationVariant,
	repeat: number,
): Promise<TrialResult> {
	const start = performance.now();
	const { timeoutMs, maxTokens, maxTurns } = plan.budget;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
	// A synchronous fixture or grader can delay the timer past the next trial boundary.
	const expired = () => performance.now() - start >= timeoutMs;
	function checkDeadline() {
		if (expired()) controller.abort();
		signal.throwIfAborted();
	}
	const trial: TrialResult = { task: task.id, variant: variant.id, repeat, durationMs: 0, score: null };
	async function cleanup(action: () => Awaitable<void>) {
		try {
			await action();
		} catch {
			trial.failure ??= "cleanup";
		}
	}
	let stage: Failure = "prepare";
	let fixture: EvaluationFixture | undefined;
	let runtime: ReturnType<typeof createRuntime> | undefined;
	try {
		fixture = await options.prepare?.({ task: { ...task }, variant: { ...variant }, repeat, signal });
		checkDeadline();
		runtime = createRuntime({
			models: options.models,
			...(fixture?.env ? { env: fixture.env } : {}),
			settings: {
				retry: { enabled: false },
				compaction: { enabled: false },
				stream: { maxTokens, maxRetries: 0, timeoutMs },
			},
		});
		const chat = await runtime.fromAgent(
			defineAgent({
				name: "eval",
				model: { provider: variant.provider, modelId: variant.model },
				maxTurns,
				...(variant.instructions ? { instructions: variant.instructions } : {}),
				...(fixture?.extensions ? { extensions: fixture.extensions } : {}),
			}),
		);
		checkDeadline();
		stage = "model";
		let cancellation: Promise<void> | undefined;
		const stop = () => {
			cancellation = cleanup(() => chat.abort("Evaluation cancelled"));
		};
		signal.addEventListener("abort", stop, { once: true });
		try {
			const result = await chat.prompt(task.prompt);
			trial.usage = await chat.usage();
			checkDeadline();
			if (result.submission.status !== "done" || !result.answer || result.answer.stopReason !== "stop")
				throw new Error("Incomplete evaluation.");
			const text = contentText(result.answer.content);
			if (options.recordAnswers) trial.answer = text;
			stage = "grade";
			const score = fixture?.grade
				? await fixture.grade(result, signal)
				: Number(text.trim() === task.expected.trim());
			checkDeadline();
			if (!Number.isFinite(score) || score < 0 || score > 1) throw new Error("Invalid score.");
			trial.score = score;
		} finally {
			signal.removeEventListener("abort", stop);
			await cancellation;
		}
	} catch {
		trial.failure = controller.signal.aborted || expired() ? "timeout" : stage;
	} finally {
		clearTimeout(timer);
		await cleanup(() => runtime?.close());
		await cleanup(() => fixture?.dispose?.());
		if (trial.failure) trial.score = null;
	}
	options.signal?.throwIfAborted();
	trial.durationMs = Math.round(performance.now() - start);
	return trial;
}

function compare(plan: EvaluationPlan, trials: TrialResult[]): PairedComparison[] {
	const first = plan.variants.length > 1 ? plan.variants[0] : undefined;
	if (!first) return [];
	const baseline = new Map(
		trials.filter((t) => t.variant === first.id).map((t) => [`${t.task}#${t.repeat}`, t.score]),
	);
	const comparisons: PairedComparison[] = [];
	for (const [id, group] of Map.groupBy(trials, (trial) => trial.variant)) {
		if (id === first.id) continue;
		let wins = 0,
			losses = 0,
			ties = 0,
			incomplete = 0,
			total = 0;
		for (const trial of group) {
			const score = baseline.get(`${trial.task}#${trial.repeat}`);
			if (score == null || trial.score === null) {
				incomplete++;
				continue;
			}
			total += trial.score - score;
			if (trial.score > score) wins++;
			else if (trial.score < score) losses++;
			else ties++;
		}
		const n = wins + losses + ties;
		comparisons.push({
			baseline: first.id,
			variant: id,
			wins,
			losses,
			ties,
			incomplete,
			meanDelta: n ? total / n : null,
		});
	}
	return comparisons;
}

/** Run every variant on the same cases. Rotate which variant goes first on each repeat. */
export async function runEvaluation(input: EvaluationPlan, options: EvaluationOptions): Promise<EvaluationReport> {
	options.signal?.throwIfAborted();
	const plan = parseEvaluationPlan(input, options.models);
	const trials: TrialResult[] = [];
	const startedAt = new Date().toISOString();
	for (let repeat = 0; repeat < plan.repeats; repeat++) {
		const offset = repeat % plan.variants.length;
		const variants = [...plan.variants.slice(offset), ...plan.variants.slice(0, offset)];
		for (const task of plan.cases)
			for (const variant of variants) {
				options.signal?.throwIfAborted();
				trials.push(await measure(plan, options, task, variant, repeat));
			}
	}
	return {
		format: 1,
		version: TOME_AI_VERSION,
		node: process.version,
		startedAt,
		plan,
		digest: planDigest(plan),
		trials,
		comparisons: compare(plan, trials),
	};
}
