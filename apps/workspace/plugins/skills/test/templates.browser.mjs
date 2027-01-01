import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkPromptTemplates({ server, page, faux }) {
	const project = await server.db.createProject({ name: "Journal", projectMachine: "" });
	const directory = join(project.workspaceDir, ".tome", "prompts");
	await mkdir(directory, { recursive: true });
	const file = join(directory, "briefing.md");
	await writeFile(file, "Check {{1}} for {{audience|editors}}.");
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const input = page.getByLabel("Message", { exact: true });
	const preview = page.getByText("Prompt preview", { exact: true });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await input.fill("/briefing");
	await page.getByRole("option", { name: /briefing/ }).click();
	await page.getByText("Supply the prompt parameter 1.").waitFor();
	await input.fill("/status");
	await page.getByRole("button", { name: "Send message", exact: true }).click();
	const status = page.getByRole("dialog", { name: "Conversation details", exact: true });
	await status.waitFor();
	await page.keyboard.press("Escape");
	await status.waitFor({ state: "hidden" });
	await page.getByText("Supply the prompt parameter 1.").waitFor();
	await input.fill('draft @"release plan.md"');
	await page.getByText(/This template omits.*release plan.md/).waitFor();
	assert.ok(await page.getByRole("button", { name: "Send message", exact: true }).isDisabled());
	const args = '"spring news" audience=O\'Neil';
	await input.fill(args);
	await preview.click();
	await page.getByText("Check spring news for O'Neil.", { exact: true }).waitFor();
	const catalog = "**/api/skills/templates/**";
	await page.route(catalog, (route) => route.fulfill({ status: 503, json: { error: "Template catalog offline" } }));
	const unavailable = page.waitForResponse(catalog);
	await visitPage(page);
	assert.equal((await unavailable).status(), 503);
	await input.waitFor();
	assert.equal(await input.inputValue(), args);
	assert.ok(await page.getByRole("button", { name: "Send message", exact: true }).isDisabled());
	await input.press("Enter");
	await page.getByRole("button", { name: "Remove skill" }).waitFor();
	await page.getByText("Could not load project prompts.", { exact: true }).waitFor();
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, 0);
	await page.unroute(catalog);
	await page.getByRole("button", { name: "Try again", exact: true }).click();
	await preview.click();
	await page.getByText("Check spring news for O'Neil.", { exact: true }).waitFor();

	await writeFile(file, "Recheck {{1}} for {{audience|editors}}.");
	const refused = page.waitForResponse((res) => res.url().endsWith("/messages") && res.request().method() === "POST");
	await input.press("Enter");
	assert.equal((await refused).status(), 409);
	await page.getByText(/This template changed/).waitFor();
	assert.equal(await input.inputValue(), args);
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, 0);
	await page.getByRole("button", { name: "Remove skill" }).click();
	await input.fill(`/briefing ${args}`);
	await preview.waitFor();
	if (!(await page.getByText("Recheck spring news for O'Neil.").isVisible())) await preview.click();
	await page.getByText("Recheck spring news for O'Neil.", { exact: true }).waitFor();
	let prompt;
	faux.setResponses([
		(ctx) => {
			prompt = JSON.stringify(ctx.messages);
			return fauxAssistantMessage("Briefing ready.");
		},
	]);
	await input.press("Enter");
	await page.getByText("Briefing ready.", { exact: true }).waitFor();
	assert.match(prompt, /Recheck spring news for O'Neil\./);
	await visitPage(page);
	await page.getByText("Sent prompt", { exact: true }).click();
	await page.getByText("Recheck spring news for O'Neil.", { exact: true }).waitFor();

	await checkUnusedArguments({ page, server, faux, project, directory, input });
}

async function checkUnusedArguments({ page, server, faux, project, directory, input }) {
	const file = join(directory, "review.md");
	await writeFile(file, "Review {{1}}");
	await writeFile(join(directory, "publish.md"), "---\narguments: positional\n---\nSend $2 to $1");
	await writeFile(join(directory, "repeat.md"), "{{1}}".repeat(4));
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const review = page.getByRole("dialog", { name: "Prompt preview" });
	const action = (name) => review.getByRole("button", { name, exact: true });
	const unused = review.getByRole("radio", { name: "Omit unused arguments" });
	const prompts = [];
	const request =
		(answer) =>
		({ messages }) => {
			prompts.push(messages.filter((message) => message.role === "user").at(-1).content);
			return fauxAssistantMessage(answer);
		};
	faux.setResponses([request("Review ready."), request("Another review.")]);
	await input.fill('/repeat ""');
	await page.getByText("Enter arguments that produce a non-empty prompt.", { exact: true }).first().waitFor();
	const long = "x".repeat(8192);
	await input.fill(`/repeat ${long} extra`);
	await input.press("Enter");
	await review.getByRole("alert").filter({ hasText: "The rendered prompt exceeds" }).waitFor();
	assert.equal(await action("Send message").isEnabled(), false);
	await unused.check();
	assert.equal(await review.locator("pre").textContent(), long.repeat(4));
	await action("Cancel").click();
	await input.fill("/review");
	await page.getByRole("option", { name: /review/ }).click();
	await input.fill("checkout urgently");
	await page.getByRole("button", { name: "Send message", exact: true }).click();
	assert.equal(await review.locator("pre").textContent(), "Review checkout urgently");
	await page.keyboard.press("Escape");
	await review.waitFor({ state: "hidden" });
	assert.equal(await input.inputValue(), "checkout urgently");
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, 0);
	assert.deepEqual(prompts, []);
	await input.press("Enter");
	const first = await review.locator("pre").textContent();
	await action("Send message").click();
	await page.getByText("Review ready.", { exact: true }).waitFor();
	assert.deepEqual(prompts, [first]);
	await input.fill('/review draft draft --by="Sam Lee"');
	await input.press("Enter");
	assert.equal(await review.locator("pre").textContent(), "Review draft draft by=Sam Lee");
	await unused.check();
	const second = await review.locator("pre").textContent();
	assert.equal(second, "Review draft");
	await action("Send message").press("Enter");
	await page.getByText("Another review.", { exact: true }).waitFor();
	assert.deepEqual(prompts, [first, second]);

	const gate = Promise.withResolvers();
	await writeFile(join(project.workspaceDir, "review.txt"), "Ready.");
	faux.setResponses([
		async () => {
			await gate.promise;
			return fauxAssistantMessage([fauxToolCall("read", { path: "review.txt" }, { id: "read-review" })]);
		},
		request("Steered."),
		request("Followed up."),
	]);
	try {
		await input.fill("Read the brief.");
		await input.press("Enter");
		await page.getByRole("button", { name: "Steer now", exact: true }).waitFor();
		for (const [content, keys, label, expected] of [
			["release risks", "Alt+Enter", "Queue follow-up message", "Review release risks"],
			["layout later", "Enter", "Steer current turn", "Review layout"],
		]) {
			await input.fill(`/review ${content}`);
			await input.press(keys);
			await review.waitFor();
			if (keys === "Enter") await unused.check();
			assert.equal(await review.locator("pre").textContent(), expected);
			const posted = page.waitForResponse(
				(res) => res.url().endsWith("/messages") && res.request().method() === "POST",
			);
			await action(label).click();
			assert.equal((await posted).status(), 200);
		}
		assert.deepEqual(
			(await server.runtime.getChannelDetail(chat.id)).messageQueue.map((item) => item.delivery),
			["followUp", "steer"],
		);
	} finally {
		gate.resolve();
	}
	await page.getByText("Followed up.", { exact: true }).waitFor();
	assert.deepEqual(prompts, [first, second, "Review layout", "Review release risks"]);

	faux.setResponses([request("Branched review.")]);
	await page.getByRole("button", { name: "Edit and fork" }).last().click();
	const edited = page.getByLabel("Edited message");
	await edited.fill("release tomorrow");
	const fork = page.getByRole("button", { name: "Send as new branch", exact: true });
	await fork.click();
	assert.equal(await review.locator("pre").textContent(), "Review release tomorrow");
	await action("Cancel").click();
	assert.equal(await edited.inputValue(), "release tomorrow");
	assert.equal(prompts.length, 4);
	assert.equal(page.url(), `${server.url}/channel/${chat.id}`);
	await writeFile(file, "Changed {{1}}");
	await fork.click();
	await page.getByText(/This template changed/).waitFor();
	assert.equal(await edited.inputValue(), "release tomorrow");
	assert.equal(prompts.length, 4);
	await writeFile(file, "Review {{1}}");
	await fork.click();
	await action("Send as new branch").click();
	await page.getByText("Branched review.", { exact: true }).waitFor();
	assert.equal(prompts.at(-1), "Review release tomorrow");
	faux.setResponses([request("Sent.")]);
	await input.fill('/publish "all readers" release tag=ready');
	await page.getByText("Prompt preview", { exact: true }).click();
	const accepted = "Send release to all readers\ntag=ready";
	await page.getByText(accepted, { exact: true }).waitFor();
	await input.press("Enter");
	await page.getByText("Sent.", { exact: true }).waitFor();
	assert.equal(prompts.at(-1), accepted);
}
