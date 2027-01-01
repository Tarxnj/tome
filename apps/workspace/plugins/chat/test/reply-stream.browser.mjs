import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { AssistantEntry, UserEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { collectPage, createTestHost, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

async function watchReply(page, reply, slowStart) {
	await page.evaluate(
		({ text, slowStart }) => {
			const frames = [];
			if (slowStart) {
				// Model a one-second gap before the first paint without blocking the test browser.
				const request = window.requestAnimationFrame.bind(window);
				window.requestAnimationFrame = (draw) => request((now) => draw(now + 1000));
			}
			function sample() {
				const list = document.querySelector("[data-transcript-column]");
				const body = list?.textContent ?? "";
				const start = body.indexOf(text.slice(0, 4));
				let length = 0;
				while (start >= 0 && length < text.length && body[start + length] === text[length]) length++;
				if (length !== frames.at(-1)) frames.push(length);
				if (length === text.length && list.querySelector("[data-reply-actions]")) {
					window.replyFrames = frames;
					return;
				}
				requestAnimationFrame(sample);
			}
			requestAnimationFrame(sample);
		},
		{ text: reply, slowStart },
	);
}

export async function checkReplyStream(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage();
	page.setDefaultTimeout(8000);
	try {
		const model = fauxProvider({
			provider: "fast-reply",
			models: [{ id: "directions", name: "Directions" }],
			tokenSize: { min: 256, max: 256 },
			tokensPerSecond: 0,
		});
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({
			onboardingCompleted: true,
			defaultProvider: "fast-reply",
			defaultModel: "directions",
		});
		const reply =
			"Start at the blue trailhead sign. Follow the 🚴🏽‍♀️ markers along the creek. Cross the stone bridge and turn left at the cedar grove to reach the lighthouse.";
		for (const scenario of ["chat", "home", "reduce", "switch"]) {
			const home = scenario === "home";
			await page.setViewportSize({ width: home ? 390 : 1280, height: 820 });
			await page.emulateMedia({ reducedMotion: scenario === "reduce" ? "reduce" : "no-preference" });
			host.runtime.diagnostics.setEnabled(home);
			const path = home ? "/" : `/channel/${(await host.runtime.createChannel({ agentId: "agent-tome" })).id}`;
			await fixture.open(page, path);
			const input = page.getByLabel("Message", { exact: true });
			await input.waitFor();
			await watchReply(page, reply, home);
			model.setResponses([fauxAssistantMessage(reply)]);
			await input.fill("How do I get to the lighthouse?");
			await input.press("Enter");
			if (scenario === "switch") {
				await page
					.getByText(/^Start at the/)
					.first()
					.waitFor();
				await page.emulateMedia({ reducedMotion: "reduce" });
			}
			await page.waitForFunction(() => window.replyFrames);
			const frames = await page.evaluate(() => window.replyFrames);
			assert.equal(frames.at(-1), reply.length);
			assert.deepEqual(
				frames,
				frames.toSorted((a, b) => a - b),
				"The text should never rewind when saved",
			);
			const boundaries = new Set(Array.from(new Intl.Segmenter().segment(reply), ({ index }) => index));
			const partial = frames.filter((length) => length > 0 && length < reply.length);
			assert.ok(
				partial.every((length) => boundaries.has(length)),
				"Each frame must end on a whole character",
			);
			if (scenario === "reduce") assert.deepEqual(partial, []);
			else if (scenario !== "switch")
				assert.ok(partial.length >= 2, `${scenario} should reveal a burst over multiple frames. Saw ${frames}.`);
			await visitPage(page);
			await page.getByRole("button", { name: "Copy reply", exact: true }).waitFor();
			assert.equal(await page.getByText(reply, { exact: true }).count(), 1, "Saved replies should open in full");
			if (home || scenario === "chat") {
				await input.fill("Can I follow this route?");
				if (home) await page.getByRole("button", { name: "Message actions", exact: true }).click();
				await page.getByRole("button", { name: "Quote reply", exact: true }).click({ timeout: 3000 });
				assert.equal(await input.inputValue(), `Can I follow this route?\n\n> ${reply}\n\n`);
				await input.waitFor();
				await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Message");
				assert.equal(await page.locator("[data-message]").count(), 2, "Quoting should never submit a turn.");
			}
			if (scenario === "chat") {
				model.setResponses([fauxAssistantMessage("Yes. Follow the marked path.")]);
				await input.fill("Is this the marked path?");
				await input.press("Enter");
				await page.getByText("Yes. Follow the marked path.", { exact: true }).waitFor();
				const current = await host.runtime.getChannelDetail(path.split("/").at(-1));
				const usage = current.messages.at(-1).usage;
				assert.ok(usage.cacheRead > 0);
				const hit = Math.round((100 * usage.cacheRead) / (usage.input + usage.cacheRead + usage.cacheWrite));
				await page.getByRole("button", { name: "Conversation details", exact: true }).click();
				const dialog = page.getByRole("dialog", { name: "Conversation details" });
				await dialog.getByText(`Last request · ${hit}% of input read from cache`).waitFor({ timeout: 3000 });
				await dialog.getByText("Context and spending", { exact: true }).click();
				await dialog.getByRole("meter", { name: "Context used" }).waitFor();
			}
			if (home || scenario === "chat") {
				const dialog = page.getByRole("dialog", { name: "Conversation details" });
				if (home) await page.getByRole("button", { name: "Conversation details", exact: true }).click();
				const show = dialog.getByText("Agent instructions", { exact: true });
				await show.waitFor({ timeout: 3500 });
				const copy = dialog.getByRole("button", { name: "Copy instructions" });
				assert.equal(await copy.count(), 0);
				if (home) {
					await page.route(
						"**/api/channels/*/instructions",
						(r) => r.fulfill({ status: 503, json: { error: "Unavailable" } }),
						{ times: 1 },
					);
				}
				await show.click();
				if (home) await dialog.getByRole("button", { name: "Retry" }).click();
				await copy.waitFor();
				const prompt = dialog.getByLabel("Recorded system instructions");
				assert.match(await prompt.inputValue(), /You are tome,/);
				assert.doesNotMatch(await prompt.inputValue(), /lighthouse/);
				await dialog.getByText("Tool access", { exact: true }).waitFor();
				const select = dialog.getByRole("combobox", { name: "Saved model request" });
				await select.waitFor();
				if (!home) {
					assert.equal(await select.locator("option").count(), 2);
					const [id] = await select.selectOption({ index: 1 });
					await page.waitForFunction(
						(expected) => document.querySelector('[aria-label="Saved model request"]')?.value === expected,
						id,
					);
					const [download] = await Promise.all([
						page.waitForEvent("download"),
						dialog.getByRole("button", { name: "Export prompt details" }).click(),
					]);
					assert.equal(download.suggestedFilename(), `tome-prompt-${id}.json`);
					const snapshot = JSON.parse(await readFile(await download.path(), "utf8"));
					assert.equal(snapshot.request.id, Number(id));
					assert.ok(snapshot.extensions.length);
					assert.ok(snapshot.tools.some((tool) => tool.nested));
					assert.ok(snapshot.sections.every((section) => Number.isInteger(section.bytes)));
					const tool = snapshot.tools.find((tool) => tool.name === "read");
					const schemas = dialog.getByRole("region", { name: "Active tool schemas" });
					await schemas
						.locator("summary")
						.filter({ has: page.getByText("read", { exact: true }) })
						.click();
					assert.deepEqual(
						JSON.parse(await schemas.getByLabel("read", { exact: true }).inputValue()),
						JSON.parse(tool.declaration),
					);
				} else assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
				await show.click();
				await copy.waitFor({ state: "detached" });
				const timings = dialog.getByText("Run timings", { exact: true });
				await timings.click();
				if (home) {
					const trace = dialog.getByLabel("Recorded trace");
					await trace.selectOption({ index: 1 });
					const list = dialog.getByRole("list", { name: "Selected trace" });
					await list.getByText("Model", { exact: true }).first().waitFor();
					await trace.focus();
					await trace.press("Tab");
					assert.equal(await list.evaluate((element) => document.activeElement === element), true);
					await dialog.getByText(/from first start to last finish/).waitFor();
					assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
				} else await dialog.getByText(/No timings for this chat/).waitFor();
				await timings.click();
			}
			await collectPage(page);
		}
		await checkPromptFilter(fixture, page, model);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}

async function checkPromptFilter({ host, open }, page, model) {
	const agentId = "agent-tome";
	const { id, runtimeConversationId } = await host.runtime.createChannel({ agentId });
	model.setResponses([
		fauxAssistantMessage("First response."),
		fauxAssistantMessage("Summary of previous drafts."),
		fauxAssistantMessage("Second response."),
	]);
	const previous = await host.db.getAgent(agentId);
	await host.db.updateAgent(agentId, {
		enabledTools: ["read"],
		instructions: "Check the draft. API_KEY=private-example-45212",
	});
	await open(page, `/channel/${id}`);
	const input = page.getByLabel("Message", { exact: true });
	await input.fill("Start with a file.");
	await input.press("Enter");
	await page.getByText("First response.", { exact: true }).waitFor();
	await host.runtime.store.appendEntries(conversationId(runtimeConversationId), [
		{ kind: UserEntry.kind, model: [{ role: "user", content: "Keep the draft.", timestamp: 1 }] },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("project history ".repeat(8000))] },
	]);
	assert.equal((await host.runtime.compactChannel(id)).status, "compacted");
	await host.db.updateAgent(agentId, { enabledTools: previous.enabledTools, instructions: previous.instructions });
	await page.locator("summary").filter({ hasText: "Context compacted" }).waitFor();
	await input.fill("Use the full tool list.");
	await page.getByRole("button", { name: "Send message", exact: true }).click();
	await page.getByText("Second response.", { exact: true }).waitFor();
	await page.getByRole("button", { name: "Conversation details", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Conversation details" });
	await dialog.getByText("Agent instructions", { exact: true }).click();
	const schemas = dialog.getByRole("region", { name: "Active tool schemas" });
	const filter = schemas.getByLabel("Filter tool schemas");
	await filter.fill("write");
	const read = schemas.getByText("read", { exact: true });
	assert.equal(await read.count(), 0);
	const request = dialog.getByRole("combobox", { name: "Saved model request" });
	const lastBeforePaging = Number(await request.inputValue());
	await request.selectOption({ index: (await request.getByRole("option").count()) - 1 });
	await dialog.getByText("Active tool schemas · 1", { exact: true }).waitFor();
	assert.equal(await filter.count(), 0);
	assert.equal(await read.count(), 1, "A hidden filter must not conceal the only schema.");
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		dialog.getByRole("button", { name: "Export prompt details" }).click(),
	]);
	const saved = await readFile(await download.path(), "utf8");
	assert.match(saved, /Check the draft/);
	assert.doesNotMatch(saved, /private-example-45212/);
	const original = JSON.parse(saved);
	assert.deepEqual(
		original.tools.map((tool) => tool.name),
		["read"],
	);

	// Let a full page arrive while the first request is selected.
	await host.db.sqlite.run(
		`WITH RECURSIVE copies(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM copies WHERE n<50)
		INSERT INTO tome_app_prompt_requests(channel,digest,run,step,attempt,at,provider,model,thinking)
		SELECT channel,digest,run||'-copy-'||n,step,attempt,at+n,provider,model,thinking FROM
		(SELECT * FROM tome_app_prompt_requests WHERE channel=? ORDER BY id DESC LIMIT 1) CROSS JOIN copies`,
		id,
	);
	const action = (name) => dialog.getByRole("button", { name, exact: true });
	await action("Refresh").click();
	await action("Earlier requests").waitFor();
	assert.equal(await request.inputValue(), String(original.request.id));
	await action("Earlier requests").click();
	await action("Latest requests").waitFor();
	await request.selectOption(String(original.request.id));
	await dialog.getByText("Active tool schemas · 1", { exact: true }).waitFor();
	await action("Latest requests").click();
	await action("Earlier requests").waitFor();
	assert.equal(await filter.inputValue(), "", "A filter from a previous page hid the tools in the latest request.");
	await action("Earlier requests").click();
	await action("Latest requests").waitFor();
	await host.db.sqlite.run("DELETE FROM tome_app_prompt_requests WHERE channel=? AND id<=?", id, lastBeforePaging);
	await action("Refresh").click();
	await dialog.getByRole("alert").filter({ hasText: "Instructions unavailable." }).waitFor();
	await action("Latest requests").click();
	await filter.waitFor();
	assert.ok(Number(await request.inputValue()) > original.request.id);
	await collectPage(page);
}
