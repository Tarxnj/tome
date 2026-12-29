# @tome/evals

Run the same task on different models or agent configurations. The library starts a fresh in-memory runtime for every trial. Its default grader compares trimmed answers exactly. Use a custom grader to check changes to a file, commands executed or a tool's actual result.

## Try a comparison offline

After building the repository, run `node examples/agent-evaluation.ts`. Both scripted agents say the work is complete. Only one calls the tool, so the fixture gives that agent the point. This checks the harness without calling a provider.

## Plan a live run

Save the following as `plan.json`. Replace both provider and model entries with a chat model in your installed catalog. Use a new plan ID when the case, fixture or grading rules change.

```json
{
	"id": "guide-v1",
	"repeats": 2,
	"budget": { "maxTrials": 4, "maxTurns": 1, "maxTokens": 64, "timeoutMs": 30000 },
	"cases": [
		{ "id": "label", "prompt": "What colour labels a pending change? Reply with one word.", "expected": "teal" }
	],
	"variants": [
		{ "id": "plain", "provider": "openai", "model": "gpt-4.1-mini" },
		{
			"id": "manual",
			"provider": "openai",
			"model": "gpt-4.1-mini",
			"instructions": "The manual assigns teal to pending changes."
		}
	]
}
```

The first command checks the plan and chat model IDs against the installed default registry without contacting a provider. It cannot verify account access. For a custom or opt-in provider, use [your own registry](#use-your-own-tools-and-graders).

Run the second only when you want the selected providers to receive the prompts and instructions. Providers may charge for these requests. Use the provider's normal environment credentials. Keep secrets out of the plan. From a source checkout, replace `tome-eval` with `node packages/evals/bin/tome-eval.mjs`.

```sh
tome-eval plan.json
tome-eval plan.json --live --output report.json
```

A live run checks every model before the first request. The number of cases times variants times repeats must fit `maxTrials`. Each trial has its own turn and time limit. Setup and grading count toward that deadline. The runner rechecks elapsed time before calling the model and before accepting a score. The runner requests at most `maxTokens` of output per turn and disables retries and compaction. Provider billing, input tokens and provider-side processing after cancellation are outside these limits. Supply a fresh output path. Without `--output`, the runner prints the JSON report. Trial failures set a nonzero exit status. A wrong answer is a valid zero score.

## Read the report

The report includes the validated plan, its digest, the runtime versions, timestamps, trial scores, failure stages and recorded usage. Protect it like the input documents. Raw provider errors stay out of the report. Answers are omitted unless you specify `--answers`. Keep a copy of the fixture and its revision alongside the report. Providers can change behind a model ID.

The first variant is the baseline. Each repeat rotates the start order to reduce ordering effects. A pair compares the same case and repetition. Failed runs count as incomplete. The mean difference excludes incomplete pairs and is null when no complete pair remains. A single win says little about model quality.

## Use your own tools and graders

Use `parseEvaluationPlan(input, models)` to check the plan against your own registry before a run. Omit `models` to check only the plan structure, IDs and budget.

Pass a model registry to `runEvaluation(plan, { models, prepare })`. For each trial, `prepare` receives the case, variant, zero-based repeat and cancellation signal. Return trusted extensions, an execution environment, a `grade(result, signal)` function and a `dispose()` callback as needed. Scores must be finite and between zero and one. The runner waits for cancellation before closing the runtime, then disposes the fixture. A failed cleanup invalidates the score and preserves any earlier failure stage.

Use a fresh disposable directory or isolated worker for coding tasks. The library resets conversation state, but custom tools have the permissions of their host. A custom fixture must honor cancellation and close its own external resources. The JSON runner loads no executable fixtures and grants no tools.
