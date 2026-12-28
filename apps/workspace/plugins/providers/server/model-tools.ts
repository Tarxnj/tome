import { defineExtension, defineTool, type ToolExecutionApi, type ToolExecutionResult } from "@tome/agent";
import { contentText, type Models, type Usage, type ClassifierAnswer, type ClassifierQuestion } from "@tome/ai";
import { isJsonValue } from "@tome/spine/json";
import { Type } from "typebox";
import { AgentContextState } from "../../../src/agent-context.js";
import { page } from "../../../src/extensions/tool-pages.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { supportsSpecialist } from "./specialists.js";
import { referenceImages, storeImages } from "./model-images.js";

const strict = { additionalProperties: false };
const label = Type.String({ minLength: 1, maxLength: 256, pattern: "\\S" });
const meaning = Type.String({ minLength: 1, maxLength: 600, pattern: "\\S" });
const key = Type.String({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,63}$" });
const question = Type.Union([
	Type.Object(
		{
			type: Type.Literal("choice"),
			instructions: meaning,
			criteria: Type.Record(key, meaning, { ...strict, minProperties: 2, maxProperties: 62 }),
		},
		strict,
	),
	Type.Object(
		{
			type: Type.Literal("bool"),
			instructions: meaning,
			criteria: Type.Object({ true: meaning, false: meaning }, strict),
		},
		strict,
	),
	Type.Object(
		{
			type: Type.Literal("score"),
			instructions: meaning,
			criteria: Type.Array(meaning, { minItems: 2, maxItems: 10 }),
		},
		strict,
	),
]);
const target = {
	provider: label,
	model: label,
	imageIds: Type.Optional(
		Type.Array(Type.String({ pattern: "^att-[a-f0-9]{8}[-a-f0-9][a-f0-9]{3}$" }), { maxItems: 4, uniqueItems: true }),
	),
};

async function selected<T extends "image" | "classifier">(
	api: ToolExecutionApi,
	type: T,
	args: { provider: string; model: string; imageIds?: readonly string[] },
) {
	const options = { signal: api.signal };
	const models = await api.models.getAvailableOfType(type, args.provider, options).catch(() => {
		api.signal.throwIfAborted();
		throw new Error("Could not check model access. Reconnect the provider and try again.");
	});
	const model = models.find((m) => m.id === args.model && m.provider === args.provider);
	if (!model || !supportsSpecialist(api.models.getProvider(args.provider), model))
		throw new Error("That model is unavailable. Check list_models and the connected account.");
	if (args.imageIds?.length && !model.input.includes("image")) throw new Error("Choose a model with image input.");
	return model;
}

async function catalog(models: Models, provider: string | undefined, signal: AbortSignal) {
	const providers = models.getProviders().filter((p) => !provider || p.id === provider);
	let incomplete = false;
	const entries = await Promise.all(
		providers.map(async (p) => {
			try {
				const id = p.id;
				if (!models.getAllModels(id).some((m) => supportsSpecialist(p, m))) return [];
				return await models.getAllAvailable(id, { signal });
			} catch {
				signal.throwIfAborted();
				incomplete = true;
				return [];
			}
		}),
	);
	return { entries: entries.flat(), incomplete };
}

const list = defineTool({
	name: "list_models",
	description:
		"Find image generators and classifiers available to this agent. Use the exact provider and model IDs. Optional type, provider, and start from nextStart.",
	parameters: Type.Object(
		{
			type: Type.Optional(Type.Enum(["image", "classifier"])),
			provider: Type.Optional(label),
			start: Type.Optional(Type.Integer({ minimum: 0 })),
		},
		strict,
	),
	replay: "safe",
	async execute({ type, provider, start = 0 }, api) {
		const tools = new Set((await api.agent()).tools.map((tool) => tool.name));
		const { entries, incomplete } = await catalog(api.models, provider, api.signal);
		const models = entries
			.filter(
				(m) =>
					(!type || m.type === type) &&
					supportsSpecialist(api.models.getProvider(m.provider), m) &&
					((m.type === "image" && tools.has("generate_image")) ||
						(m.type === "classifier" && tools.has("classify"))),
			)
			.map(({ type, provider, id, name, input }) => ({ type, provider, model: id, name, input }));
		const { items, ...more } = page(models, start, 25);
		return {
			output: [
				{
					type: "text",
					text: JSON.stringify({
						models: items,
						...more,
						...(incomplete && { incomplete }),
					}),
				},
			],
		};
	},
});

// The script tool keeps nested details, while the runtime accounts for usage separately.
function outcome(model: { provider: string; id: string }, usage: Usage | undefined) {
	const specialist = {
		provider: model.provider,
		model: model.id,
		...(usage && {
			usage: {
				totalTokens: usage.totalTokens,
				cost: { total: usage.cost.total, totalFromProvider: usage.cost.totalFromProvider === true },
			},
		}),
	};
	const recorded = { details: { specialist }, ...(usage && { usage }) };
	return {
		recorded,
		failed(message: string): ToolExecutionResult {
			return { ...recorded, isError: true, output: [{ type: "text", text: message }] };
		},
	};
}

function decision(name: string, question: ClassifierQuestion, answer: ClassifierAnswer | undefined) {
	if (!answer || answer.type !== question.type) return;
	const confidence = answer.type === "bool" ? answer.probability : answer.confidence;
	if (!(Number.isFinite(confidence) && confidence >= 0 && confidence <= 1)) return;
	if (answer.type === "bool") {
		const yes = confidence >= 0.5;
		return { name, value: yes ? "True" : "False", confidence: yes ? confidence : 1 - confidence };
	}
	if (answer.type === "score" && question.type === "score") {
		const max = question.criteria.length - 1;
		if (!(Number.isFinite(answer.score) && answer.score >= 0 && answer.score <= max)) return;
		const label = question.criteria[answer.score];
		const scale = `${answer.score}/${max}`;
		return { name, value: label ?? scale, confidence, ...(label && { scale }) };
	}
	if (answer.type !== "choice" || !Object.hasOwn(question.criteria, answer.choice)) return;
	return { name, value: answer.choice, confidence };
}

export function modelTools(db: TomeDb) {
	const generate = defineTool({
		name: "generate_image",
		description:
			"Create images in this chat with a connected image model from list_models. Send only the requested prompt and optional imageIds from this chat. Results are shown and saved automatically. May incur a charge.",
		parameters: Type.Object(
			{
				...target,
				prompt: Type.String({ minLength: 1, maxLength: 12000, pattern: "\\S" }),
				aspectRatio: Type.Optional(Type.String({ pattern: "^[1-9][0-9]?:[1-9][0-9]?$" })),
			},
			strict,
		),
		replay: "unsafe",
		async execute(args, api, context) {
			const ctx = await api.readState(AgentContextState);
			const model = await selected(api, "image", args);
			const images = await referenceImages(db, ctx.channelId, args.imageIds);
			api.signal.throwIfAborted();
			const result = await api.models.generateImages(
				model,
				{ input: [{ type: "text", text: args.prompt }, ...images] },
				{
					signal: api.signal,
					telemetry: context.telemetry,
					maxRetries: 0,
					...(args.aspectRatio && { aspectRatio: args.aspectRatio }),
				},
			);
			api.signal.throwIfAborted();
			const { recorded, failed } = outcome(model, result.usage);
			if (result.stopReason !== "stop")
				return failed("Image generation did not complete. Check the model and account before retrying.");
			try {
				const files = await storeImages(
					db,
					ctx.channelId,
					result.output.filter((p) => p.type === "image"),
				);
				return {
					output: [
						{
							type: "text",
							text: JSON.stringify({
								images: files.map(({ id, filename }) => ({ id, filename })),
								text: contentText(result.output).slice(0, 2000),
							}),
						},
					],
					...recorded,
					details: { ...recorded.details, images: files },
				};
			} catch {
				return failed(
					"The provider returned a result but tome could not save a valid image. A charge may apply. Check Artifacts before retrying.",
				);
			}
		},
	});
	const classify = defineTool({
		name: "classify",
		description:
			"Ask a classifier from list_models named questions about JSON state and optional imageIds from this chat. For each question give instructions and criteria: choice maps labels to meanings, bool describes true and false, score lists levels from low to high. May incur a charge.",
		parameters: Type.Object(
			{
				...target,
				state: Type.Record(Type.String(), Type.Unknown()),
				questions: Type.Record(key, question, { ...strict, minProperties: 1, maxProperties: 12 }),
			},
			strict,
		),
		replay: "unsafe",
		async execute(args, api, context) {
			if (!isJsonValue(args.state) || JSON.stringify(args).length > 32768)
				throw new Error("Use a smaller classification request, at most 32,768 characters.");
			const ctx = await api.readState(AgentContextState);
			const model = await selected(api, "classifier", args);
			const images = await referenceImages(db, ctx.channelId, args.imageIds);
			api.signal.throwIfAborted();
			const result = await api.models.classify(
				model,
				{ state: args.state, questions: args.questions, ...(images.length && { images }) },
				{
					signal: api.signal,
					telemetry: context.telemetry,
					maxRetries: 0,
				},
			);
			api.signal.throwIfAborted();
			const { recorded, failed } = outcome(model, result.usage);
			if (result.stopReason !== "stop")
				return failed("Classification did not complete. Check the input and model access.");
			const questions = Object.entries(args.questions);
			const decisions = questions
				.map(([name, q]) => decision(name, q, result.answers[name]))
				.filter((item) => item !== undefined);
			if (decisions.length !== questions.length || decisions.length !== Object.keys(result.answers).length)
				return failed("The classifier returned invalid or incomplete answers. A charge may apply.");
			return {
				output: [{ type: "text", text: JSON.stringify({ answers: result.answers }) }],
				...recorded,
				details: { ...recorded.details, decisions },
			};
		},
	});
	return defineExtension({ name: "tome-models", tools: [list, generate, classify] });
}
