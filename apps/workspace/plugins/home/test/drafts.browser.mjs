import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { collectPage, createTestHost, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkHomeDrafts(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
	page.setDefaultTimeout(6000);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const pick = (name) => page.getByRole("menuitem", { name, exact: true }).click();
	const input = page.getByRole("textbox", { name: "Message", exact: true });
	const profile = (name) => button(`Switch profile, current profile ${name}`);
	const change = async (from, to) => {
		await profile(from).click();
		await pick(to);
		await profile(to).waitFor();
	};
	async function hold(path, start) {
		const url = host.url + path;
		const release = Promise.withResolvers();
		await page.route(
			url,
			async (route) => {
				const error = await release.promise;
				if (error) await route.fulfill({ status: 503, json: { error } });
				else await route.continue();
			},
			{ times: 1 },
		);
		const request = page.waitForRequest(url);
		await start();
		return {
			body: (await request).postDataJSON(),
			finish(error) {
				const response = page.waitForResponse(url);
				release.resolve(error);
				return response;
			},
		};
	}
	try {
		const model = fauxProvider({
			provider: "drafts",
			models: [
				{ id: "test", name: "Local" },
				{ id: "review", name: "Reviewer" },
			],
		});
		host.auth.models.setProvider(model.provider);
		model.setResponses([fauxAssistantMessage("Reviewed.")]);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "drafts", defaultModel: "test" });
		const editor = await host.db.createProfile({ name: "Editor" });
		const project = await host.db.createProject({ name: "Field notes", projectMachine: "" });
		await fixture.open(page);
		await page.setViewportSize({ width: 320, height: 410 });
		await input.fill("/");
		const commands = page.getByRole("listbox", { name: "Commands and skills" });
		assert.ok(
			await commands.getByRole("option", { selected: true }).evaluate((item) => {
				const rect = item.getBoundingClientRect();
				return item.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
			}),
			"Keep the first command reachable when the keyboard leaves little room above the draft.",
		);
		await input.fill("");
		await page.setViewportSize({ width: 390, height: 844 });
		await button("Choose project").click();
		await pick("Field notes");
		await button("Choose model, currently Local").click();
		await page.getByRole("button", { name: /^Reviewer/ }).click();
		await input.fill("Review the file");
		const upload = await hold("/api/attachments", () =>
			page.locator('[data-slot="message-input"] input[type=file]').setInputFiles([
				{ name: "record.txt", mimeType: "text/plain", buffer: Buffer.from("Notes") },
				{ name: "extra.txt", mimeType: "text/plain", buffer: Buffer.from("Continued") },
				{ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) },
			]),
		);
		await input.fill("Review the latest file");
		await change("tome", "Editor");
		await input.fill("My own draft");
		await change("Editor", "tome");
		assert.equal(await input.inputValue(), "Review the latest file");
		assert.ok(await button("Field notes").isDisabled());
		assert.ok(await button("Send message").isDisabled());
		await change("tome", "Editor");
		const extra = page.waitForResponse(
			(response) =>
				response.url() === `${host.url}/api/attachments` &&
				response.request().postDataJSON().filename === "extra.txt",
		);
		const attachment = await (await upload.finish()).json();
		await (await extra).finished();
		assert.equal(await input.inputValue(), "My own draft");
		assert.equal(await button("Remove record.txt").count(), 0);
		assert.equal(await button("Remove extra.txt").count(), 0);
		assert.equal(await page.getByRole("alert").count(), 0);
		await change("Editor", "tome");
		await page.getByText(/empty.txt: Choose a nonempty file/).waitFor();
		await button("Remove extra.txt").click();
		await button("Remove record.txt").waitFor();
		const send = () => hold("/api/channels", () => input.press("Enter"));
		const refused = await send();
		assert.equal(refused.body.profileId, "agent-tome");
		assert.equal(refused.body.agentId, project.id);
		assert.equal(refused.body.modelId, "review");
		assert.deepEqual(refused.body.attachmentIds, [attachment.id]);
		await change("tome", "Editor");
		await refused.finish("Check this file and retry.");
		assert.equal(await input.inputValue(), "My own draft");
		assert.equal(await page.getByRole("alert").count(), 0);
		const second = await send();
		assert.equal(second.body.profileId, editor.id);
		assert.equal(second.body.agentId, editor.id);
		assert.equal(second.body.modelId, "test");
		await second.finish("Editor offline.");
		await page.getByText("Editor offline.").waitFor();
		await change("Editor", "tome");
		await page.getByText("Check this file and retry.").waitFor();
		assert.equal(await input.inputValue(), "Review the latest file");
		await button("Remove record.txt").waitFor();
		await page.setViewportSize({ width: 1360, height: 870 });
		const retry = await send();
		assert.deepEqual(retry.body, refused.body);
		await button("tome menu").click();
		await pick("Editor");
		await profile("Editor").waitFor();
		const updated = page.waitForResponse("**/api/bootstrap");
		const { channel } = await (await retry.finish()).json();
		await (await updated).finished();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		assert.equal(page.url(), `${host.url}/`);
		assert.equal(await input.inputValue(), "My own draft");
		await button("Choose project").waitFor();
		assert.equal(channel.profileId, "agent-tome");
		assert.equal(channel.projectId, project.id);
		await change("Editor", "tome");
		assert.equal(await input.inputValue(), "");
		assert.equal(await button("Remove record.txt").count(), 0);
		await change("tome", "Editor");
		assert.equal(await input.inputValue(), "My own draft");
	} finally {
		await collectPage(page);
		await page.close();
		await fixture.dispose();
	}
}
