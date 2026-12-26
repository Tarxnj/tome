import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { collectPage, visitPage, createTestHost, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkModelTools(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
	page.setDefaultTimeout(7000);
	try {
		await fixture.open(page, "/onboarding");
		await page.getByRole("button", { name: /^TypeSafe/ }).click();
		const setup = page.getByRole("dialog");
		await setup.getByLabel("API key", { exact: true }).fill("local-key-only");
		await setup.getByRole("button", { name: "Save key" }).click();
		await setup.waitFor({ state: "hidden" });
		const specialist = page.getByRole("group", { name: /TypeSafe/i });
		await specialist.getByText(/1 classifier/).waitFor();
		assert.equal(await specialist.getByRole("button", { name: "Set default" }).count(), 0);
		assert.equal(await page.getByRole("button", { name: "Start chatting" }).count(), 0);
		await page.getByText(/Choose a chat model to start/).waitFor();
		await collectPage(page);
		assert.equal((await host.db.getSettings()).onboardingCompleted, false);

		const provider = "studio";
		const faux = fauxProvider({ provider, models: [{ id: "writer", name: "Writer" }] });
		const base = faux.getModel();
		const bytes = await readFile(new URL("../../../web/public/tome-icon-512.png", import.meta.url));
		const response = {
			provider,
			api: "test",
			timestamp: 1,
			stopReason: "stop",
			usage: {
				input: 10,
				output: 15,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 25,
				cost: { input: 0.01, output: 0.03, cacheRead: 0, cacheWrite: 0, total: 0.04 },
			},
		};
		host.auth.models.setProvider({
			...faux.provider,
			getAllModels: () => [
				base,
				{ ...base, type: "image", api: "test", id: "paint", name: "Paint", input: ["text"], output: ["image"] },
				{ ...base, type: "classifier", api: "test", id: "judge", name: "Judge", input: ["text", "image"] },
			],
			generateImages: async () => ({
				...response,
				model: "paint",
				output: [{ type: "image", data: bytes.toString("base64"), mimeType: "image/png" }],
			}),
			classify: async () => ({
				...response,
				model: "judge",
				answers: {
					Subject: {
						type: "choice",
						choice: "Book",
						probabilities: { Book: 0.97, Other: 0.03 },
						confidence: 0.97,
					},
					Contrast: { type: "score", score: 4, confidence: 0.88 },
					Symmetry: { type: "bool", probability: 0.06 },
				},
			}),
		});
		await host.db.updateSettings({ defaultProvider: provider, defaultModel: base.id, onboardingCompleted: true });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const draw = { provider, model: "paint", prompt: "An open book on a dark background" };
		const classify = {
			provider,
			model: "judge",
			state: { description: draw.prompt },
			questions: {
				Subject: {
					type: "choice",
					instructions: "What is this icon?",
					criteria: { Book: "A book", Other: "Something else" },
				},
				Contrast: {
					type: "score",
					instructions: "Assess contrast",
					criteria: ["None", "Weak", "Medium", "High", "Strong"],
				},
				Symmetry: {
					type: "bool",
					instructions: "Symmetrical?",
					criteria: { true: "Symmetrical", false: "Asymmetrical" },
				},
			},
		};
		faux.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"codemode",
						{
							code: `await tools.generate_image(${JSON.stringify(draw)}); return await tools.classify(${JSON.stringify(classify)})`,
						},
						{ id: "draft-logo" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("The book icon is ready."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Create an icon and check the design." });
		await fixture.open(page, `/channel/${chat.id}`);
		await page.getByText("The book icon is ready.", { exact: true }).first().waitFor();
		const open = page.getByRole("button", { name: "View generated-1.png" });
		await open.waitFor();
		const result = page.getByRole("group", { name: "Classification results" });
		await result.getByText("Book", { exact: true }).waitFor();
		await result.getByText("97%", { exact: true }).waitFor();
		await result.getByRole("columnheader", { name: "Confidence" }).waitFor();
		await result.getByText("Strong", { exact: true }).waitFor();
		await result.getByText("4/4", { exact: true }).waitFor();
		await result.getByText("False", { exact: true }).waitFor();
		await result.getByText("94%", { exact: true }).waitFor();
		await result.getByText("$0.04", { exact: false }).waitFor();
		await result.getByText("studio/judge", { exact: true }).waitFor();
		await page.getByRole("group", { name: "Generated images" }).getByText("studio/paint", { exact: true }).waitFor();
		await open.press("Enter");
		const dialog = page.getByRole("dialog", { name: "generated-1.png" });
		await dialog.waitFor();
		assert.equal(
			await dialog.getByRole("img", { name: "generated-1.png" }).evaluate(async (img) => {
				await img.decode();
				return img.naturalWidth;
			}),
			512,
		);
		const download = page.waitForEvent("download");
		await dialog.getByRole("button", { name: "Download generated-1.png" }).click();
		assert.deepEqual(await readFile(await (await download).path()), bytes);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 375, height: 795 });
		await visitPage(page);
		await open.waitFor();
		await result.waitFor();
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await collectPage(page);
		await host.auth.saveApiKey("openrouter", "test-only");
		await fixture.open(page, "/settings/providers");
		await page
			.getByRole("group", { name: /OpenRouter/ })
			.getByText(/image models/)
			.waitFor();
		await specialist.getByText(/1 classifier/).waitFor();
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
