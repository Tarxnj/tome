import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { collectPage, createTestHost, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkQueuedAttachments(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
	const gate = Promise.withResolvers();
	page.setDefaultTimeout(8000);
	try {
		const model = fauxProvider({ provider: "desk", models: [{ id: "local", name: "Local" }] });
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ defaultProvider: "desk", defaultModel: "local", onboardingCompleted: true });
		const agentId = "agent-tome";
		await host.db.skills.upsert({
			slug: "agenda",
			title: "Agenda",
			instructions: "Summarize the schedule.",
			agentIds: [agentId],
			summary: "Event summary",
		});
		const { id } = await host.runtime.createChannel({ agentId });
		const path = `/channel/${id}`;
		await fixture.open(page);
		await page.evaluate((id) => sessionStorage.setItem(`tome.draft.${id}`, "{"), id);
		await visitPage(page, host.url + path);
		const button = (name) => page.getByRole("button", { name, exact: true });
		const field = page.getByLabel("Message", { exact: true });
		assert.equal(await field.inputValue(), "", "Damaged tab storage must not block chat.");
		model.setResponses([
			async () => {
				await gate.promise;
				return fauxAssistantMessage("Ready for your files.");
			},
		]);
		await field.fill("Review the event.");
		await field.press("Enter");
		await button("Steer now").waitFor();
		await field.fill("/agenda");
		await field.press("Enter");
		const files = ["agenda.txt", "guests.txt"];
		await button("Remove skill").waitFor();
		await page
			.locator('[data-slot="message-input"] input[type=file]')
			.setInputFiles(
				files.map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`Private notes in ${name}`) })),
			);
		await button("Remove guests.txt").waitFor();
		const message = "Add these two lists.";
		await field.fill(message);
		await field.press("Alt+Enter");
		const queue = page.getByRole("region", { name: "Waiting messages" });
		const row = queue.getByText(message, { exact: false });
		await row.click();
		for (const name of files) await queue.getByText(name, { exact: true }).waitFor({ timeout: 3000 });
		assert.doesNotMatch(await queue.innerText(), /Private notes|Summarize the schedule/);
		const edit = queue.getByRole("button", { name: "Edit", exact: true });
		await page.route(
			`${host.url}/api/channels/${id}/submissions/*`,
			(route) => route.fulfill({ status: 503, json: { error: "Try withdrawing again." } }),
			{ times: 1 },
		);
		await edit.click();
		await queue.getByRole("alert").filter({ hasText: "Try withdrawing again." }).waitFor();
		assert.equal(await field.inputValue(), "", "A failed withdrawal stays in the queue.");
		await field.fill("/compact");
		await field.press("Escape");
		await edit.click();
		await queue.waitFor({ state: "hidden" });
		await button("Remove skill").waitFor();
		for (const name of files) await button(`Remove ${name}`).waitFor();
		const combined = `/compact\n\n${message}`;
		assert.equal(await field.inputValue(), combined);
		const request = page.waitForRequest((r) => r.method() === "POST" && /\/(messages|compact)$/.test(r.url()));
		await field.press("Enter");
		assert.equal((await request).postDataJSON().content, combined, "An escaped slash must stay literal after Edit.");
		await row.waitFor();
		await host.db.skills.delete("agenda");
		await visitPage(page);
		await row.click();
		await edit.click();
		await page.getByText("/agenda is no longer available. Review the draft before sending.").waitFor();
		assert.equal(await button("Remove skill").count(), 0);
		for (const name of files) assert.equal(await button(`Remove ${name}`).count(), 1);
		assert.equal(await field.inputValue(), combined);
		assert.equal(await queue.count(), 0);
		await field.press("Alt+Enter");
		await row.waitFor();
		await button("Stop").click();
		const unsent = page.getByRole("region", { name: "Unsent messages" });
		await unsent.getByText("Not sent", { exact: true }).waitFor();
		gate.resolve();
		assert.equal(await field.inputValue(), "", "Never restore a message without its files.");
		await unsent.locator("summary").click();
		await unsent.getByRole("button", { name: "Add to draft" }).click();
		for (const name of files) await button(`Remove ${name}`).waitFor();
		assert.equal(await field.inputValue(), combined);
		assert.equal(await page.getByText("Ready for your files.", { exact: true }).count(), 0);
		await collectPage(page);
	} finally {
		gate.resolve();
		await page.close();
		await fixture.dispose();
	}
}
