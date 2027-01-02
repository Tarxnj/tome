import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkMediaPreview({ page, server, faux }) {
	const filename = "Teaser — first cut (15s).MP4";
	const agent = await server.db.createProject({ name: "Studio", enabledTools: ["send_file"] });
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const bytes = "An incomplete video";
	await writeFile(join(agent.workspaceDir, filename), bytes);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("send_file", { path: filename }, { id: "share-teaser" })]),
		fauxAssistantMessage("The preview is ready."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Show the teaser." });
	await page.addInitScript(() => {
		let firstShare = true;
		Object.defineProperties(navigator, {
			canShare: { value: ({ files }) => files?.length === 1 },
			share: {
				value: async ({ files: [file] }) => {
					if (firstShare) {
						firstShare = false;
						throw new DOMException("A new tap is required", "NotAllowedError");
					}
					window.sharedCopy = [file.name, file.type, await file.text()];
					throw new DOMException("Cancelled", "AbortError");
				},
			},
		});
	});
	const downloads = [];
	const attachments = [];
	page.on("download", (download) => downloads.push(download));
	page.on("request", (request) => {
		if (/^\/api\/attachments\/[^/]+$/.test(new URL(request.url()).pathname)) attachments.push(request);
	});
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const path = page.url();
	const draft = page.getByLabel("Message", { exact: true });
	await draft.fill("Keep my draft.");
	const open = page.getByRole("button", { name: `Preview ${filename}` });
	await open.tap();
	const panel = page.getByRole("complementary", { name: "Document preview" });
	await panel.getByText("Could not preview file.", { exact: false }).waitFor();
	await panel.getByRole("button", { name: `Download ${filename}` }).tap();
	await panel.getByRole("button", { name: "Save file" }).tap();
	await page.waitForFunction(() => !!window.sharedCopy);
	assert.deepEqual(await page.evaluate(() => window.sharedCopy), [filename, "video/mp4", bytes]);
	assert.equal(await panel.getByRole("alert").count(), 0);
	await panel.getByRole("button", { name: "Close preview" }).tap();
	await open.waitFor();
	assert.equal(page.url(), path);
	assert.equal(await draft.inputValue(), "Keep my draft.");
	assert.equal(downloads.length, 0);
	assert.equal(attachments.length, 1);
}
