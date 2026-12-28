import { readdir, rm } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import {
	fauxAssistantMessage,
	fauxToolCall,
	fauxProvider,
	type ClassifierModel,
	type ImageModel,
	type Provider,
} from "@tome/ai";
import { restoreUploads } from "../../devices/server/transfer-uploads.js";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";
import { expectPresent } from "../../../../../test/expect-present.ts";

const { start, currentCapabilities } = useChatHost();
const agentId = "agent-tome";
const image = {
	type: "image",
	mimeType: "image/png",
	data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBZYAAAAASUVORK5CYII=",
} as const;
const provider = "studio-tools";
const draw = { provider, model: "illustrate", prompt: "An open book" };
const check = {
	provider,
	model: "judge",
	state: { request: "Shipment arrived" },
	questions: {
		received: { type: "bool", instructions: "Has it arrived?", criteria: { true: "Delivered", false: "In transit" } },
	},
};
const usage = {
	input: 3,
	output: 2,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 5,
	cost: { input: 0.01, output: 0.03, cacheRead: 0, cacheWrite: 0, total: 0.04 },
};

async function open(overrides: Partial<Provider> = {}, script = false) {
	const host = await start({ disabledExtensions: script ? [] : ["codemode"] });
	const { live } = host;
	const fake = fauxProvider({ provider });
	const base = { ...fake.getModel(), baseUrl: "https://private.invalid", headers: { authorization: "not-a-token" } };
	const paint: ImageModel<"test"> = {
		...base,
		api: "test",
		type: "image",
		id: draw.model,
		name: "Illustrator",
		input: ["text", "image"],
		output: ["image"],
	};
	const judge: ClassifierModel<"test"> = {
		...base,
		api: "test",
		type: "classifier",
		id: check.model,
		name: "Judge",
		input: ["text", "image"],
	};
	const response = { api: "test", provider, timestamp: 1, stopReason: "stop", usage } as const;
	const generateImages = vi.fn<NonNullable<Provider["generateImages"]>>(async () => ({
		...response,
		model: draw.model,
		output: [image, { type: "text", text: "Cover" }, image],
	}));
	const classify = vi.fn<NonNullable<Provider["classify"]>>(async () => ({
		...response,
		model: check.model,
		answers: { received: { type: "bool", probability: 0.98 } },
	}));
	const service: Provider = {
		...fake.provider,
		getAllModels: () => [paint, judge, { ...paint, id: "unavailable" }],
		filterAllModels: () => [paint, judge],
		generateImages,
		classify,
		...overrides,
	};
	live.auth.models.setProvider(service);
	const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	return {
		host,
		chat,
		generateImages,
		classify,
		service,
		paint,
		judge,
		live,
		run: (name: string, args: Parameters<typeof toolTurn>[3]) => toolTurn(host, chat.id, name, args),
	};
}

it("lists the account's available specialists and gates each action through the profile", async () => {
	const { host, live, chat, run, generateImages } = await open();
	const listed = await run("list_models", { provider });
	expect(listed.isError, listed.text).toBe(false);
	expect(JSON.parse(listed.text).models).toMatchObject([
		{ provider, model: draw.model, type: "image" },
		{ provider, model: check.model, type: "classifier" },
	]);
	expect(listed.text).not.toMatch(/private\.invalid|headers|not-a-token|unavailable/);
	expect((await run("generate_image", { ...draw, model: "unavailable" })).isError).toBe(true);
	await live.db.updateAgent(agentId, { enabledTools: ["list_models", "classify"] });
	expect((await run("list_models", {})).text).not.toContain(draw.model);
	expect((await run("generate_image", draw)).isError).toBe(true);
	expect(generateImages).not.toHaveBeenCalled();
	expect((await currentCapabilities(host, chat.id)).tools).toEqual(["classify", "list_models"]);
});

it("stores all generated images as chat artifacts and can classify a selected image without leaking the bytes", async () => {
	const { live, host, run, chat, generateImages, classify } = await open();
	const generated = await run("generate_image", { ...draw, aspectRatio: "1:1" });
	expect(generated.isError, generated.text).toBe(false);
	expect(generateImages).toHaveBeenCalledTimes(1);
	expect(generateImages.mock.calls[0]?.[1]).toEqual({ input: [{ type: "text", text: draw.prompt }] });
	expect(generateImages.mock.calls[0]?.[2]).toMatchObject({ aspectRatio: "1:1", maxRetries: 0 });
	expect(generated.usage?.cost.total).toBeCloseTo(0.04);
	expect((await live.runtime.getChannelDetail(chat.id))?.usage.cost).toBeCloseTo(0.04);
	const files = await live.db.listChatFiles("", "artifact");
	expect(files).toHaveLength(2);
	expect(generated.text).toContain("Cover");
	expect(JSON.stringify(generated)).not.toMatch(/dataBase64|iVBOR|diskPath|private\.invalid/);
	for (const file of files) {
		expect(file.channelId).toBe(chat.id);
		expect(generated.text).toContain(file.id);
		expect(Buffer.from(await (await host.call(file.url)).arrayBuffer()).toString("base64")).toBe(image.data);
	}
	const imageIds = [expectPresent(files[0]).id];
	const verdict = await run("classify", { ...check, imageIds });
	expect(verdict.isError, verdict.text).toBe(false);
	expect(JSON.parse(verdict.text)).toMatchObject({ answers: { received: { type: "bool", probability: 0.98 } } });
	expect(classify.mock.calls[0]?.[1]).toEqual({ state: check.state, questions: check.questions, images: [image] });
	expect(classify.mock.calls[0]?.[2]?.maxRetries).toBe(0);
	const another = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	expect((await toolTurn(host, another.id, "classify", { ...check, imageIds })).isError).toBe(true);
	expect(classify).toHaveBeenCalledTimes(1);
});

it("accepts an image transferred with a conversation only in the receiving chat", async () => {
	const { live, chat, host, generateImages, classify } = await open();
	const { uploads, summaries } = await restoreUploads(live.db, "image-from-host", [
		{ filename: "color.png", mimeType: image.mimeType, createdAt: new Date().toISOString(), data: image.data },
	]);
	const key = "received-image";
	const target = await live.runtime.createChannel({
		agentId,
		approvalMode: "auto_approve",
		history: { key, text: "Sample", uploads },
	});
	const imageIds = [expectPresent(summaries[0]).id];
	for (const [tool, args] of [
		["classify", check],
		["generate_image", draw],
	] as const) {
		const result = await toolTurn(host, target.id, tool, { ...args, imageIds });
		expect(result.isError, result.text).toBe(false);
		expect((await toolTurn(host, chat.id, tool, { ...args, imageIds })).isError).toBe(true);
	}
	expect(classify).toHaveBeenCalledOnce();
	expect(generateImages).toHaveBeenCalledOnce();
	expect(classify.mock.calls[0]?.[1].images).toEqual([image]);
});

it("asks before a billable action, honors a decline and checks the account again after an approval", async () => {
	const { host, live, service, generateImages } = await open();
	const chat = await live.runtime.createChannel({ agentId });
	for (const decision of ["deny", "allow_once"] as const) {
		const result = toolTurn(host, chat.id, "generate_image", draw);
		const pending = await vi.waitFor(
			async () => expectPresent((await live.db.approvals.list({ channelId: chat.id, status: "pending" }))[0]),
			{ timeout: 4000 },
		);
		expect(pending.reason).toMatch(/charge/);
		expect(pending.args).toMatchObject(draw);
		if (decision === "allow_once") live.auth.models.setProvider({ ...service, filterAllModels: () => [] });
		await live.runtime.decideApproval(pending.id, decision);
		const reply = await result;
		expect(reply.text).toMatch(decision === "deny" ? /declined/ : /available/);
	}
	expect(generateImages).not.toHaveBeenCalled();
});

it("shows and executes specialist calls inside the default script tool", async () => {
	const { host, chat, run, generateImages, live, classify } = await open({}, true);
	const { prompt } = await currentCapabilities(host, chat.id);
	expect(prompt).toMatch(/Script tools: .*list_models/);
	const response = await run("codemode", {
		code: `return [await tools.list_models({}),await tools.generate_image(${JSON.stringify(draw)}),await tools.classify(${JSON.stringify(check)})]`,
	});
	expect(response.isError, response.text).toBe(false);
	expect(response.text).toContain("0.98");
	expect(response.text).toContain(draw.model);
	expect(response.text).toContain(check.model);
	expect(generateImages).toHaveBeenCalledTimes(1);
	expect(classify).toHaveBeenCalledTimes(1);
	const saved = expectPresent(await live.runtime.getChannelDetail(chat.id)).messages.flatMap((m) => m.toolCalls ?? []);
	expect(saved.find((t) => t.name === "generate_image")?.details?.images).toHaveLength(2);
	const usage = await (await host.call(`/api/channels/${chat.id}/usage`)).json();
	expect(usage.workspace).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ model: "studio-tools/illustrate", cost: 0.04, replies: 1 }),
			expect.objectContaining({ model: "studio-tools/judge", cost: 0.04, replies: 1 }),
		]),
	);
	expect((await live.runtime.getChannelDetail(chat.id))?.usage.cost).toBeCloseTo(0.08);
});

it("omits models with no working adapter and rejects explicit calls to them", async () => {
	const { live, run, service } = await open();
	const { generateImages: _missing, ...disabled } = service;
	live.auth.models.setProvider(disabled);
	expect(JSON.parse((await run("list_models", { provider, type: "image" })).text).models).toEqual([]);
	expect((await run("generate_image", draw)).text).toMatch(/unavailable/);
});

it("uses connected image and classifier accounts alongside the unchanged chat provider", async () => {
	const calls: Request[] = [];
	const remote = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const request = new Request(input, init);
		calls.push(request);
		const { pathname } = new URL(request.url);
		if (pathname.endsWith("/images"))
			return Response.json({ data: [{ b64_json: image.data, media_type: image.mimeType }] });
		if (pathname.endsWith("/systemone"))
			return Response.json({ answers: { received: { type: "noul", noul: 0.83 } } });
		return Response.json({ error: "Unexpected request" }, { status: 400 });
	});
	try {
		const host = await start({ disabledExtensions: ["codemode"] });
		const { live } = host;
		await live.auth.saveApiKey("openrouter", "image-fixture");
		await live.auth.saveApiKey("typesafe", "decision-fixture");
		const generator = expectPresent(
			(await live.auth.models.getAvailableOfType("image", "openrouter")).find((m) => m.api === "openrouter-images"),
		);
		const classifier = expectPresent(
			(await live.auth.models.getAvailableOfType("classifier", "typesafe")).find((m) => m.input.includes("image")),
		);
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const available = await toolTurn(host, chat.id, "list_models", { type: "image", provider: generator.provider });
		expect(available.text).not.toMatch(/image-fixture|decision-fixture/);
		const page = JSON.parse(available.text);
		expect(page.models).toHaveLength(25);
		expect(page.nextStart).toBe(25);
		const next = await toolTurn(host, chat.id, "list_models", {
			type: "image",
			provider: generator.provider,
			start: page.nextStart,
		});
		expect(next.text).not.toEqual(available.text);
		expect(calls).toHaveLength(0);
		const result = await toolTurn(host, chat.id, "generate_image", {
			provider: generator.provider,
			model: generator.id,
			prompt: "A landscape",
			aspectRatio: "4:3",
		});
		expect(result.isError, result.text).toBe(false);
		const file = expectPresent((await live.db.listChatFiles("", "artifact"))[0]);
		const verdict = await toolTurn(host, chat.id, "classify", {
			...check,
			provider: classifier.provider,
			model: classifier.id,
			imageIds: [file.id],
		});
		expect(verdict.isError, verdict.text).toBe(false);
		expect(verdict.text).toContain("0.83");
		expect(calls).toHaveLength(2);
		const first = expectPresent(calls[0]);
		const second = expectPresent(calls[1]);
		expect(first.headers.get("authorization")).toBe("Bearer image-fixture");
		expect(second.headers.get("authorization")).toBe("Bearer decision-fixture");
		expect(await first.json()).toEqual({
			model: generator.id,
			prompt: "A landscape",
			aspect_ratio: "4:3",
			response_format: "b64_json",
		});
		expect(await second.json()).toMatchObject({
			model: classifier.id,
			state: ["<image-1>", check.state],
			assets: { "<image-1>": { data_base64: image.data } },
		});
		expect((await live.db.getSettings()).defaultProvider).toBe("chat-fixture");
	} finally {
		remote.mockRestore();
	}
});

it("keeps other models usable when a specialist rejects its credentials", async () => {
	const { live, service, run } = await open();
	live.auth.models.setProvider({
		...service,
		filterAllModels: () => {
			throw new Error("secret private-connection-credential");
		},
	});
	const catalogue = await live.auth.getCatalogue();
	expect(catalogue.connections.find((c) => c.provider === provider)).toMatchObject({
		ready: false,
		error: expect.stringMatching(/access|connect/i),
	});
	expect(catalogue.defaultProvider).toBe("chat-fixture");
	expect(JSON.stringify(catalogue)).not.toContain("private-connection-credential");
	const partial = await run("list_models", { provider });
	expect(JSON.parse(partial.text)).toEqual({ models: [], incomplete: true });
	const result = await run("generate_image", draw);
	expect(result.isError).toBe(true);
	expect(result.text).toMatch(/reconnect/i);
	expect(result.text).not.toContain("private-connection-credential");
});
it("reports provider errors without leaking raw errors or retrying a charge", async () => {
	const { run, generateImages, classify, live } = await open();
	generateImages.mockRejectedValueOnce(new Error("image private-image-error"));
	classify.mockRejectedValueOnce(new Error("classifier private-classifier-error"));
	const gen = await run("generate_image", draw);
	expect(gen.isError).toBe(true);
	expect(gen.text).toMatch(/did not complete/i);
	const answer = await run("classify", check);
	expect(answer.isError).toBe(true);
	expect(answer.text).toMatch(/did not complete/i);
	expect(JSON.stringify([gen, answer])).not.toMatch(/private-image-error|private-classifier-error/);
	expect(await live.db.listChatFiles("", "artifact")).toEqual([]);
	expect(generateImages).toHaveBeenCalledTimes(1);
	expect(classify).toHaveBeenCalledTimes(1);
});
it("rejects a partial or invalid collection before it becomes an artifact", async () => {
	const { run, live, generateImages } = await open();
	for (const output of [
		[],
		[image, ...Array.from({ length: 8 }, () => image)],
		[image, { ...image, data: "eA==" }],
		[{ ...image, data: " _" }],
		[{ ...image, mimeType: "image/jpeg" }],
	]) {
		generateImages.mockResolvedValueOnce({
			provider,
			model: draw.model,
			api: "test",
			timestamp: 1,
			stopReason: "stop",
			usage,
			output,
		});
		const failed = await run("generate_image", draw);
		expect(failed.isError).toBe(true);
		expect(failed.text).toMatch(/charge may apply/i);
		expect(failed.usage?.cost.total).toBe(0.04);
		expect(await live.db.listChatFiles("", "artifact")).toEqual([]);
	}
});
it("rejects missing or out-of-range classifier answers without dropping reported charges", async () => {
	const { run, classify } = await open();
	const base = { api: "test", provider, model: check.model, timestamp: 1, stopReason: "stop", usage } as const;
	const instructions = "How soon will it arrive?";
	const score = { type: "score", instructions, criteria: ["Later", "Today"] };
	const choice = { type: "choice", instructions, criteria: { soon: "Today", later: "Any other day" } };
	const bool = check.questions.received;
	for (const [question, answer] of [
		[bool, undefined],
		[bool, { type: "bool", probability: -0.1 }],
		[score, { type: "score", score: 2, confidence: 0.9 }],
		[choice, { type: "choice", choice: "unknown", probabilities: {}, confidence: 1 }],
	] as const) {
		classify.mockResolvedValueOnce({ ...base, answers: answer ? { received: answer } : {} });
		const failed = await run("classify", { ...check, questions: { received: question } });
		expect(failed.isError).toBe(true);
		expect(failed.text).toMatch(/answers/i);
		expect(failed.usage?.cost.total).toBeCloseTo(0.04);
	}
});

it("keeps the provider charge and removes every staged file if the second record cannot be saved", async () => {
	const { live, run } = await open();
	const { attachmentsDir, sqlite } = live.db;
	const before = await readdir(attachmentsDir);
	await sqlite.exec(`CREATE TRIGGER reject_second_image BEFORE INSERT ON tome_app_attachments
		WHEN NEW.filename='generated-2.png' BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END`);
	const result = await run("generate_image", draw);
	expect(result.isError).toBe(true);
	expect(result.text).toMatch(/charge/i);
	expect(result.usage?.cost.total).toBe(0.04);
	expect(await live.db.listChatFiles("", "artifact")).toEqual([]);
	expect(await readdir(attachmentsDir)).toEqual(before);
});

it("stops before a second provider sees a missing local reference or the path to it", async () => {
	const { live, run, classify } = await open();
	await run("generate_image", draw);
	const { id } = expectPresent((await live.db.listChatFiles("", "artifact"))[0]);
	const file = expectPresent(await live.db.getAttachment(id));
	await rm(file.diskPath);
	const result = await run("classify", { ...check, imageIds: [id] });
	expect(result.isError).toBe(true);
	expect(result.text).not.toContain(live.db.attachmentsDir);
	expect(result.text).toMatch(/attach it again/i);
	expect(classify).not.toHaveBeenCalled();
});

it("rejects unexpected labels, oversized classification input and unsupported image inputs before dispatch", async () => {
	const { run, live, service, paint, generateImages, classify } = await open();
	const checkBad = (args: Parameters<typeof toolTurn>[3]) => run("classify", args);
	expect((await checkBad({ ...check, questions: { "": check.questions.received } })).isError).toBe(true);
	expect((await checkBad({ ...check, questions: {} })).isError).toBe(true);
	expect((await checkBad({ ...check, state: { text: "A".repeat(33000) } })).isError).toBe(true);
	expect(classify).not.toHaveBeenCalled();
	live.auth.models.setProvider({ ...service, filterAllModels: () => [{ ...paint, input: ["text"] }] });
	const denied = await run("generate_image", { ...draw, imageIds: ["att-00000000-000"] });
	expect(denied.text).toMatch(/model with image input/);
	expect(generateImages).not.toHaveBeenCalled();
});

it("waits for an explicit decision even inside an approved script", async () => {
	const { host, live, classify } = await open({}, true);
	const chat = await live.runtime.createChannel({ agentId });
	const pending = () =>
		vi.waitFor(
			async () => expectPresent((await live.db.approvals.list({ channelId: chat.id, status: "pending" }))[0]),
			{ timeout: 4000 },
		);
	const answer = toolTurn(host, chat.id, "codemode", {
		code: `return await tools.classify(${JSON.stringify(check)})`,
	});
	let request = await pending();
	if (request.toolName === "codemode") {
		await live.runtime.decideApproval(request.id, "allow_once");
		request = await pending();
	}
	expect(request.toolName).toBe("classify");
	expect(request.args).toEqual(check);
	expect(request.reason).toMatch(/charge/);
	expect(classify).not.toHaveBeenCalled();
	await live.runtime.decideApproval(request.id, "deny");
	const result = await answer;
	expect(result.text).toMatch(/declined/i);
	expect(result.isError).toBe(true);
	await live.db.approvals.createRule({ agentId, toolName: "classify", scopePattern: "*", decision: "deny" });
	const blocked = await toolTurn(host, chat.id, "codemode", {
		code: `await tools.classify(${JSON.stringify(check)});return "paid"`,
	});
	expect(blocked.isError).toBe(true);
	expect(blocked.text).toMatch(/standing rule/);
	expect(blocked.text).not.toContain("paid");
	expect(classify).not.toHaveBeenCalled();
});
it("stopping the chat cancels image generation before publishing an artifact", async () => {
	const { host, chat, live, generateImages } = await open();
	let stopped = false;
	generateImages.mockImplementationOnce(
		(_model, _input, options) =>
			new Promise((_resolve, reject) => {
				options?.signal?.addEventListener(
					"abort",
					() => {
						stopped = true;
						reject(new Error("Generation cancelled"));
					},
					{ once: true },
				);
			}),
	);
	host.faux.setResponses([
		fauxAssistantMessage([fauxToolCall("generate_image", draw, { id: "stop-image" })], { stopReason: "toolUse" }),
	]);
	await live.runtime.sendMessage(chat.id, { content: "Draw one image." });
	await vi.waitFor(() => expect(generateImages).toHaveBeenCalledOnce(), { timeout: 3000 });
	await live.runtime.stopChannel(chat.id);
	await vi.waitFor(() => expect(stopped).toBe(true), { timeout: 3000 });
	expect(await live.db.listChatFiles("", "artifact")).toEqual([]);
	expect(generateImages).toHaveBeenCalledOnce();
});
