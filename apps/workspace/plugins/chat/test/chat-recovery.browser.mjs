import assert from "node:assert/strict";
import { fauxAssistantMessage } from "@tome/ai";
import { expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkRetryProgress({ page, server, faux }) {
	const { id } = await server.runtime.createChannel({ agentId: "agent-tome" });
	const pending = Promise.withResolvers();
	faux.setResponses([
		fauxAssistantMessage("Incomplete draft", { stopReason: "error", errorMessage: "429 rate limit exceeded" }),
		() => pending.promise,
	]);
	const url = `${server.url}/channel/${id}`;
	await page.clock.install({ time: Date.now() - 65_000 });
	await visitPage(page, url);
	await page.getByLabel("Message", { exact: true }).waitFor();
	const previous = page.locator("details").filter({ hasText: "Previous attempt" });
	const stopped = page.getByText("Stopped", { exact: true });
	try {
		await server.runtime.sendMessage(id, { content: "Check the estimated totals." });
		const timer = page.getByRole("timer", { name: "Waiting to retry" });
		await timer.filter({ hasText: /^Retrying in 1m \d+s$/ }).waitFor();
		await page.clock.fastForward(60_000);
		await timer.filter({ hasText: /^Retrying in [1-9]\d*s$/ }).waitFor();
		await page.clock.fastForward(10_000);
		await timer.filter({ hasText: /^Retrying…$/ }).waitFor();
		await previous.waitFor();
		assert.equal(await stopped.count(), 0);
		await page.setViewportSize({ width: 320, height: 650 });
		await previous.locator("summary").click();
		await previous.getByText("Incomplete draft").waitFor();
		assert.ok(await previous.getByText("429 rate limit exceeded").isVisible());
	} finally {
		pending.resolve(fauxAssistantMessage("Your files are ready."));
	}
	const answer = page.getByText("Your files are ready.", { exact: true });
	await answer.waitFor();
	assert.equal(await page.getByRole("timer", { name: "Waiting to retry" }).count(), 0);
	await visitPage(page, url);
	await answer.waitFor();
	assert.equal(await previous.count(), 1);
	assert.equal(await stopped.count(), 0);
	assert.equal(await page.getByRole("button", { name: "Retry", exact: true }).count(), 0);
}

export async function checkRetry(page, server, model) {
	const { id } = await server.runtime.createChannel({ agentId: "agent-tome" });
	model.setResponses([
		fauxAssistantMessage("", { stopReason: "error", errorMessage: `Estimate interrupted ${"x".repeat(280)}` }),
		fauxAssistantMessage("Your files are ready."),
		fauxAssistantMessage("Your estimate is ready."),
	]);
	await visitPage(page, `${server.url}/channel/${id}`);
	const input = page.getByLabel("Message", { exact: true });
	const send = async (text) => {
		await input.fill(text);
		await input.press("Enter");
	};
	await page
		.locator('[data-slot="message-input"] input[type=file]')
		.setInputFiles({ name: "cost.txt", mimeType: "text/plain", buffer: Buffer.from("34") });
	await page.getByRole("button", { name: "Remove cost.txt" }).waitFor();
	await send("Estimate the cost.");
	const retry = page.getByRole("button", { name: "Retry", exact: true });
	await retry.waitFor();
	assert.equal(await page.getByText(/Estimate interrupted/).count(), 1, "Show saved failures once alongside Retry.");
	const bounds = await retry.boundingBox();
	assert.ok(bounds && bounds.x + bounds.width <= page.viewportSize().width, "Keep Retry visible beside long errors.");
	const read = `${server.url}/api/channels/${id}/read?**`;
	await page.route(read, (r) => r.fulfill({ status: 503, json: { error: "Read receipt delayed." } }), { times: 1 });
	const acknowledged = page.waitForResponse((result) => result.url().startsWith(read.slice(0, -2)) && result.ok(), {
		timeout: 4500,
	});
	await send("List my files.");
	await page.getByText("Your files are ready.", { exact: true }).waitFor();
	await acknowledged;
	const saved = await server.db.getChannel(id);
	assert.equal(saved.lastReadAt, saved.lastMessageAt, "A missed read receipt should be retried while visible.");
	const posted = page.waitForRequest(`${server.url}/api/channels/${id}/messages`);
	await retry.click();
	const next = (await posted).postDataJSON();
	assert.equal(next.content, "Estimate the cost.");
	assert.equal(next.attachmentIds.length, 1);
	await page.getByText("Your estimate is ready.", { exact: true }).waitFor();
	const actions = page.locator("[data-reply-actions]").last();
	await actions.waitFor();
	if (page.viewportSize().width < 768) {
		await actions.getByRole("button", { name: "Message actions" }).click();
	}
	await expectActionFailure(
		page,
		page.getByRole("button", { name: "Regenerate", exact: true }).last(),
		`${server.url}/api/channels/${id}/fork`,
		"Could not open a branch.",
	);
	assert.equal(new URL(page.url()).pathname, `/channel/${id}`);
	const edit = page.getByRole("button", { name: "Edit and fork", exact: true }).last();
	if (page.viewportSize().width < 768) {
		assert.equal(await edit.isVisible(), false);
		const toggle = page.getByRole("button", { name: "Your message actions" }).last();
		await toggle.click();
		await edit.waitFor();
		await toggle.click();
		await edit.waitFor({ state: "hidden" });
		await toggle.press("Enter");
	}
	await edit.click();
	const revised = page.getByLabel("Edited message");
	await revised.fill("Rework my estimate.");
	await expectActionFailure(
		page,
		page.getByRole("button", { name: "Send as new branch" }),
		`${server.url}/api/channels/${id}/fork`,
		"Could not save your edit.",
	);
	assert.ok(await revised.isVisible(), "Keep the edit open after a failed fork.");
	assert.equal(await revised.inputValue(), "Rework my estimate.");
	model.setResponses([fauxAssistantMessage("Revised estimate.")]);
	const sendEdit = page.getByRole("button", { name: "Send as new branch" });
	const fork = `${server.url}/api/channels/${id}/fork`;
	const created = Promise.withResolvers();
	await page.route(
		fork,
		async (route) => {
			const accepted = await route.fetch();
			assert.ok(accepted.ok());
			created.resolve(await accepted.json());
			await route.fulfill({ status: 503, json: { error: "Branch acknowledgement lost." } });
		},
		{ times: 1 },
	);
	await sendEdit.click();
	await page.getByText("Branch acknowledgement lost.").waitFor();
	const messages = `${server.url}/api/channels/*/messages`;
	const first = page.waitForRequest(messages);
	await page.route(
		messages,
		async (route) => {
			const accepted = await route.fetch();
			assert.ok(accepted.ok());
			await route.fulfill({ status: 503, json: { error: "Message acknowledgement lost." } });
		},
		{ times: 1 },
	);
	await sendEdit.click();
	await page.getByText("Message acknowledgement lost.").waitFor();
	assert.equal(
		(await first).url(),
		`${server.url}/api/channels/${(await created.promise).id}/messages`,
		"Recover the accepted fork when its acknowledgement is lost.",
	);
	const again = page.waitForRequest(messages);
	await sendEdit.click();
	assert.equal((await first).url(), (await again).url(), "Retry the same branch after losing a receipt.");
	const request = (await first).postDataJSON();
	assert.ok(request.requestId);
	assert.deepEqual((await again).postDataJSON(), request);
	await page.getByText("Revised estimate.", { exact: true }).waitFor();
	assert.notEqual(new URL(page.url()).pathname, `/channel/${id}`);
}

export async function checkChatActions(page, server, model) {
	const { id } = await server.runtime.createChannel({ agentId: "agent-tome" });
	const narrow = page.viewportSize().width < 768;
	if (narrow) {
		await server.db.skills.upsert({
			slug: "trip-planner",
			title: "Travel",
			summary: "Plan a trip",
			instructions: "Use the dates given.",
			agentIds: [],
		});
		await page.addInitScript((path) => {
			if (location.pathname !== path) return;
			const supports = CSS.supports.bind(CSS);
			CSS.supports = (...args) => (args[0] === "field-sizing" ? false : supports(...args));
		}, `/channel/${id}`);
	}
	const url = `${server.url}/api/channels/${id}`;
	const failNext = async (path, error) =>
		page.route(path, (r) => r.fulfill({ status: 503, json: { error } }), { times: 1 });
	const input = page.getByLabel("Message", { exact: true });
	const button = (name) => page.getByRole("button", { name, exact: true });
	await visitPage(page, `${server.url}/channel/${id}`);
	const rename = async (name) => {
		await page.getByTitle("Rename conversation", { exact: true }).click();
		const field = page.getByLabel("Conversation name", { exact: true });
		await field.fill(name);
		await field.press("Enter");
	};
	const problem = "Could not save the new title.";
	await failNext(url, problem);
	await rename("Travel costs");
	await page.getByText(problem).waitFor();
	await rename("Travel budget");
	await page.getByRole("heading", { name: "Travel budget", exact: true }).waitFor();
	assert.equal(await page.getByText(problem).count(), 0, "A successful retry clears the title error");
	const effort = page.getByRole("button", { name: /Thinking level,/ });
	const change = async () => {
		await effort.click();
		await page.getByRole("menuitemradio", { checked: false }).first().click();
	};
	const modelError = "Chat model unavailable.";
	await failNext(url, modelError);
	await change();
	await page.getByText(modelError).waitFor();
	const saved = page.waitForResponse((r) => r.url() === url && r.ok());
	await change();
	await saved;
	await page.getByText(modelError).waitFor({ state: "hidden" });
	const send = async (body) => {
		await input.fill(body);
		await input.press("Enter");
	};
	await failNext(`${url}/compact`, "Context could not be saved.");
	await send("/compact");
	await page.getByText("Context could not be saved.").waitFor();
	const held = Promise.withResolvers();
	try {
		model.setResponses([
			() => held.promise,
			fauxAssistantMessage("Discount applied."),
			fauxAssistantMessage("Duplicate correction."),
		]);
		await send("Estimate the cost.");
		await button("Steer now").waitFor();
		const messages = `${url}/messages`;
		await page.route(
			messages,
			async (route) => {
				assert.ok((await route.fetch()).ok());
				await route.fulfill({ status: 503, json: { error: "Correction receipt lost." } });
			},
			{ times: 1 },
		);
		const initial = page.waitForRequest(messages);
		await send("Apply the discount.");
		await page.getByText("Correction receipt lost.").waitFor();
		const request = (await initial).postDataJSON();
		assert.equal(request.delivery, "steer");
		held.resolve(fauxAssistantMessage("Initial estimate."));
		await page.getByText("Discount applied.", { exact: true }).waitFor();
		await button("Steer now").waitFor({ state: "hidden" });
		const retry = page.waitForResponse(messages);
		await input.press("Enter");
		assert.deepEqual((await retry).request().postDataJSON(), request, "Recover a steer receipt after the run ends");
		await page.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]')?.value === "");
		assert.equal(model.getPendingResponseCount(), 1, "Only the initial request and the steer reached the model");
		await page.getByText("Correction receipt lost.").waitFor({ state: "hidden" });
		assert.equal(await page.getByText("Apply the discount.", { exact: true }).count(), 1);
	} finally {
		held.resolve(fauxAssistantMessage("Done."));
	}
	const release = Promise.withResolvers();
	try {
		model.setResponses([() => release.promise]);
		await send("Review the trip.");
		await button("Steer now").waitFor();
		if (narrow) await input.evaluate((field) => field.style.setProperty("field-sizing", "fixed"));
		await input.fill("Correct the estimate");
		const viewport = page.viewportSize();
		if (narrow) {
			for (const width of [320, 390, 435, 448]) {
				await page.setViewportSize({ width, height: 760 });
				await button("Use a skill").waitFor();
				await page.getByRole("button", { name: /^Chat approvals,/ }).waitFor();
				const controls = page.locator("[data-prompt-tools] button:visible, .prompt-context button:visible");
				const conflicts = await controls.evaluateAll((buttons) =>
					buttons.flatMap((button, index) => {
						const rect = button.getBoundingClientRect();
						const name = button.getAttribute("aria-label") || button.textContent;
						if (!button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)))
							return [name];
						return buttons
							.slice(index + 1)
							.filter((next) => {
								const other = next.getBoundingClientRect();
								return (
									rect.left < other.right &&
									rect.right > other.left &&
									rect.top < other.bottom &&
									rect.bottom > other.top
								);
							})
							.map((next) => [name, next.getAttribute("aria-label") || next.textContent]);
					}),
				);
				assert.deepEqual(conflicts, [], `Prompt buttons must remain separately usable at ${width}px`);
			}
			await page.setViewportSize({ width: 320, height: 760 });
			await page.evaluate(async () => {
				document.documentElement.style.fontSize = "200%";
				await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
			});
			const mic = await button("Voice input").boundingBox();
			const steer = await button("Steer now").boundingBox();
			assert.ok(mic.x + mic.width <= steer.x || mic.y + mic.height <= steer.y, "Keep Voice clear of Steer");
			assert.ok(await input.evaluate((field) => field.clientHeight >= field.scrollHeight), "Reflow the draft");
			await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
			await page.setViewportSize(viewport);
		}
		assert.match(await button("Send message").getAttribute("title"), /steer/i);
		await input.fill("");
		await button("Steer now").click();
		await button("Queue").waitFor();
		const stop = page.waitForRequest((r) => r.url().startsWith(`${url}/stop?`));
		await button("Stop").click();
		assert.ok(new URL((await stop).url()).searchParams.get("runId"));
	} finally {
		release.resolve(fauxAssistantMessage("Done."));
	}
	if (narrow) {
		await server.db.skills.delete("trip-planner");
		await input.fill("Private draft");
		await button("Open navigation").click();
		await button("New chat").click();
		await page.waitForURL((url) => url.pathname === "/");
		await input.waitFor();
		assert.equal(await input.inputValue(), "", "A new conversation must start with an empty draft");
	}
}

export async function checkModelDeadline(page, server, model) {
	const { id } = await server.runtime.createChannel({ agentId: "agent-tome" });
	const error = "Step turn:0:model:1 missed its heartbeat for 600000ms";
	const url = `${server.url}/api/channels/${id}?history=page`;
	const ready = Promise.withResolvers();
	model.setResponses([
		async () => {
			await ready.promise;
			return fauxAssistantMessage("Review complete.");
		},
	]);
	const detail = await server.runtime.getChannelDetail(id);
	await page.route(
		url,
		(route) =>
			route.fulfill({
				json: {
					...detail,
					modelTimeout: error,
					messages: [
						{ id: "entry-1", role: "user", content: "Review my work.", createdAt: new Date().toISOString() },
					],
				},
			}),
		{ times: 1 },
	);
	try {
		await visitPage(page, `${server.url}/channel/${id}`);
		const draft = page.getByRole("button", { name: "Draft a follow-up" });
		await draft.waitFor();
		assert.match(await page.getByRole("alert").innerText(), /10 minutes/);
		assert.equal(await page.getByText(error).isVisible(), false);
		await page.getByText("Technical details", { exact: true }).click();
		await page.getByText(error).waitFor();
		const input = page.getByLabel("Message", { exact: true });
		await input.fill("Check any changes first.");
		await draft.click();
		assert.match(await input.inputValue(), /^Check any changes first\.\s+Check what was already completed/);
		assert.equal(model.getPendingResponseCount(), 1, "Drafting must not call the model.");
		await input.press("Enter");
		await page.getByRole("status").filter({ hasText: "Working…" }).waitFor();
		await page.getByRole("timer", { name: "Response wait" }).waitFor();
		await page.getByText("Technical details", { exact: true }).waitFor({ state: "hidden" });
	} finally {
		ready.resolve();
	}
	await page.getByText("Review complete.", { exact: true }).waitFor();
}
