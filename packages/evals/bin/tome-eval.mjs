#!/usr/bin/env node
import { readFile, open } from "node:fs/promises";
import { parseArgs } from "node:util";
import { parseEvaluationPlan, runEvaluation } from "../dist/index.js";

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			live: { type: "boolean" },
			answers: { type: "boolean" },
			output: { type: "string" },
			help: { type: "boolean", short: "h" },
		},
	});
	const [path] = positionals;
	if (values.help || !path || positionals.length !== 1) {
		console.log(
			"tome-eval PLAN.json [--live] [--answers] [--output REPORT.json]\nValidates the plan offline unless --live is set. Live runs may incur provider charges.",
		);
		return values.help ? 0 : 2;
	}
	let data;
	try {
		data = JSON.parse(await readFile(path, "utf8"));
	} catch {
		throw new Error("Cannot read plan as JSON.");
	}
	const { builtinModels } = await import("@tome/ai/providers/all");
	const models = builtinModels();
	const plan = parseEvaluationPlan(data, models);
	if (!values.live) {
		const trials = plan.cases.length * plan.variants.length * plan.repeats;
		const turns = plan.budget.maxTurns;
		console.log(
			`Checked ${plan.id} offline. ${trials} trial${trials === 1 ? "" : "s"}, up to ${turns} turn${turns === 1 ? "" : "s"} each. Use --live to run.`,
		);
		return 0;
	}
	const output = values.output ? await open(values.output, "wx", 0o600) : undefined;
	try {
		const report = await runEvaluation(plan, { models, recordAnswers: values.answers ?? false });
		const json = `${JSON.stringify(report, null, 2)}\n`;
		if (output) await output.writeFile(json);
		else process.stdout.write(json);
		return report.trials.some((t) => t.failure) ? 1 : 0;
	} finally {
		await output?.close();
	}
}
main().then(
	(code) => {
		process.exitCode = code;
	},
	(error) => {
		console.error(error instanceof Error ? error.message : "Evaluation failed.");
		process.exitCode = 1;
	},
);
