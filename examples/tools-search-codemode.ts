import assert from "node:assert/strict";
import { createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { fromBase64, imageDimensions } from "@tome/images";
import { createNodePhotonImages } from "@tome/images/node";
import { createCodemodeExtension, createFitImagesExtension, createToolSearchExtension } from "@tome/tools";

const TWENTY_BY_TEN_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAABQAAAAKCAYAAAC0VX7mAAAAYklEQVR4Ae3AA6AkWZbG8f937o3IzKdyS2Oubdu2bdu2bdu2bWmMnpZKr54yMyLu+Xa3anqmhztr1a/+8R//8R/zH4fKfywq/7Go/Mei8h+Lyn8sKv+xqPzHovIfi8p/LP4RJMwDSRuv2mIAAAAASUVORK5CYII=";

const lookupPrice = defineTool({
	name: "catalog_price",
	description: "Look up unit price in cents for a SKU.",
	parameters: Type.Object({ sku: Type.String() }),
	structuredOutputSchema: Type.Number(),
	deferred: true,
	replay: "safe",
	async execute({ sku }) {
		const prices: Record<string, number> = { widget: 1200, gadget: 2500 };
		const cents = prices[sku] ?? 0;
		return { output: [{ type: "text", text: String(cents) }], structuredOutput: cents };
	},
});

const renderPreview = defineTool({
	name: "render_preview",
	description: "Return a 20x10 PNG preview image.",
	parameters: Type.Object({}),
	replay: "safe",
	async execute() {
		return {
			output: [
				{ type: "text", text: "preview ready" },
				{ type: "image", data: TWENTY_BY_TEN_PNG_BASE64, mimeType: "image/png" },
			],
		};
	},
});

const scripted = fauxProvider({
	models: [
		{
			id: "small-vision",
			input: ["text", "image"],
			inputLimits: { images: { resize: { maxWidth: 10, maxHeight: 10, maxBytes: 1_000_000 } } },
		},
	],
});
scripted.setResponses([
	fauxAssistantMessage([fauxToolCall("tool_search", { query: "unit price sku" }, { id: "ts-1" })], {
		stopReason: "toolUse",
	}),
	fauxAssistantMessage(
		[
			fauxToolCall(
				"codemode",
				{
					code: `
const a = await tools.catalog_price({ sku: "widget" });
const b = await tools.catalog_price({ sku: "gadget" });
store("lastTotal", a + b);
return { totalCents: load("lastTotal") };
`,
				},
				{ id: "cm-1" },
			),
			fauxToolCall("render_preview", {}, { id: "img-1" }),
		],
		{ stopReason: "toolUse" },
	),
	fauxAssistantMessage([fauxText("Total is 3700 cents and the preview image is resized to 10x5.")]),
]);

const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel("small-vision");
assert.ok(model);

const imageProcessor = await createNodePhotonImages();
const runtime = createRuntime({
	models,
	extensions: [
		createToolSearchExtension(),
		createCodemodeExtension({ models: false }),
		createFitImagesExtension(imageProcessor),
		defineExtension({ name: "catalog", tools: [lookupPrice, renderPreview] }),
	],
});

try {
	const conv = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
	});
	const res = await conv.prompt(
		"Find the price tool, compute widget + gadget total in codemode, and render a preview.",
	);
	assert.equal(res.submission.status, "done");

	const toolEntries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
	assert.equal(toolEntries.length, 3);
	const codemodeMsg = toolEntries[1]?.model?.[0];
	const codemodeText =
		codemodeMsg?.role === "toolResult"
			? codemodeMsg.content.map((part) => (part.type === "text" ? part.text : "")).join("")
			: "";
	assert.ok(codemodeText.includes('"totalCents":3700'));

	const previewMsg = toolEntries[2]?.model?.[0];
	assert.ok(previewMsg?.role === "toolResult");
	const fittedImage = previewMsg.content.find((part) => part.type === "image");
	assert.ok(fittedImage && fittedImage.type === "image");
	const dims = imageDimensions(fromBase64(fittedImage.data), fittedImage.mimeType);
	assert.deepEqual(dims, { width: 10, height: 5 });
	const previewText = previewMsg.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
	assert.ok(previewText.includes("Resized from 20x10 to 10x5"));

	console.log("Tool search, codemode, and fit-images completed.");
	console.log("Codemode result:", codemodeText);
	console.log("Fitted image dimensions:", dims);
} finally {
	await runtime.close();
}
