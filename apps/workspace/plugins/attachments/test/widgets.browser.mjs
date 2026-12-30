import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { clickInsideFrame, visitPage, collectPage } from "../../../test/browser/browser-host.mjs";

export async function checkWidgets({ page, server, faux }, screenshot) {
	const agent = await server.db.createProject({ name: "Chat widgets" });
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const document = (heading) => `<!-- tome {"id":"seats","name":"Seats","views":["widget"]} -->
 <h2>${heading}</h2><button id=add>Add seat</button><output></output>
 <script>
 const output=document.querySelector("output");
 function show(){output.textContent=(tome.state.count||0)+" reserved"}
 document.querySelector("button").onclick=()=>{tome.save({...tome.state,count:(tome.state.count||0)+1}); show()};
 show();
 </script>`;
	const call = (name, args, id) =>
		fauxAssistantMessage(
			[
				name === "write"
					? fauxToolCall(name, args, { id })
					: fauxToolCall("codemode", { code: `return await tools.send_file(${JSON.stringify(args)})` }, { id }),
			],
			{ stopReason: "toolUse" },
		);
	faux.setResponses(
		["First draft", "Second draft"]
			.flatMap((heading, i) => {
				const path = `seats${i + 1}.html`;
				return [
					call("write", { path, content: document(heading) }, `write${i}`),
					call("send_file", { path }, `share${i}`),
				];
			})
			.concat(fauxAssistantMessage("Created both versions.")),
	);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const preview = async () => {
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await page.getByText("Created both versions.", { exact: true }).waitFor();
		await button("Preview seats1.html").click();
	};
	await server.runtime.sendMessage(chat.id, { content: "Build a seat counter and share two versions." });
	await visitPage(page, `${server.url}/files`);
	await page.getByRole("searchbox", { name: "Search files" }).fill("seats1.html");
	await button("Preview seats1.html").click();
	await page.getByRole("dialog", { name: "seats1.html", exact: true }).waitFor();
	await page.getByLabel("Widget version", { exact: true }).selectOption({ label: "Version 2" });
	await page.getByRole("dialog", { name: "seats2.html", exact: true }).waitFor();
	await page.keyboard.press("Escape");
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	await preview();
	const frame = page.frameLocator('iframe[title="Seats widget"]');
	const reserved = (n) => frame.getByText(`${n} reserved`).waitFor();
	const version = page.getByLabel("Widget version", { exact: true });
	await version.waitFor();
	await page.frameLocator('iframe[title="Preview seats1.html"]').getByText("First draft").waitFor();
	assert.equal(await page.locator('iframe[title="Seats widget"]').count(), 0);
	await button("Run widget").click();
	await reserved(0);
	const add = frame.getByRole("button", { name: "Add seat" });
	await clickInsideFrame(add, { clickCount: 2 });
	await reserved(2);
	await page.getByText("Saved · 2", { exact: true }).waitFor();
	await preview();
	await button("Run widget").click();
	await reserved(2);
	await page.getByLabel("Saved state", { exact: true }).selectOption("1");
	await button("Restore").click();
	await page.getByText("Saved · 3", { exact: true }).waitFor();
	await reserved(1);
	const height = 850;
	for (const width of [1280, 390, 320]) {
		await page.setViewportSize({ width, height });
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		const frameHeight = await frame.locator("html").evaluate(() => window.innerHeight);
		assert.ok(frameHeight >= height / 2, `Running widget was only ${frameHeight}px tall at ${width}px wide`);
		const saved = await page.getByLabel("Saved state", { exact: true }).boundingBox();
		assert.ok(saved && saved.y >= 0 && saved.y + saved.height <= height, "Saved states should stay on screen");
		if (screenshot) await screenshot(width, page);
	}
	await version.selectOption({ label: "Version 2" });
	await page.getByRole("heading", { name: "seats2.html", exact: true }).waitFor();
	await page.frameLocator('iframe[title="Preview seats2.html"]').getByText("Second draft").waitFor();
	await button("Run widget").click();
	await reserved(0);
	await version.selectOption({ label: "Version 1" });
	await button("Run widget").click();
	await reserved(1);
	assert.equal(await page.evaluate(() => Object.keys(localStorage).some((k) => k.endsWith("/seats"))), false);
	const second = await page.context().newPage();
	try {
		await visitPage(second, `${server.url}/channel/${chat.id}`);
		await second.getByRole("button", { name: "Preview seats1.html" }).click();
		await second.getByRole("button", { name: "Run widget" }).click();
		await page.getByText("Open in 2 connections").waitFor();
		const other = second.frameLocator('iframe[title="Seats widget"]');
		await other.getByText("1 reserved", { exact: true }).waitFor();
		await clickInsideFrame(other.getByRole("button", { name: "Add seat" }));
		await second.getByText("Saved · 4", { exact: true }).waitFor();
		await page.getByText("New changes saved. Reload to see them.").waitFor();
		const editor = frame.locator("body");
		assert.deepEqual(
			await editor.evaluate(() =>
				Promise.all([
					window.tome.save({ ...window.tome.state, table: "A" }),
					window.tome.save({ ...window.tome.state, table: "B" }),
				]),
			),
			[true, true],
		);
		await page.getByText("Changes merged. Reload to see them.").waitFor();
		assert.equal(await editor.evaluate(() => window.tome.save({ ...window.tome.state, count: 9 })), false);
		await page.getByText("Reload the saved state before making more changes.").waitFor();
		await button("Reload").click();
		await reserved(2);
		assert.deepEqual(await editor.evaluate(() => window.tome.state), { count: 2, table: "B" });
		await collectPage(second);
	} finally {
		await second.close();
	}
	await page.getByText("Open in 2 connections").waitFor({ state: "hidden" });
	await page.routeWebSocket("**/ws/objects*", (ws) => ws.close());
	await preview();
	await button("Run widget").click();
	await reserved(2);
	await add.click();
	await page.getByText("Saved · 7", { exact: true }).waitFor();
	const historyPath = "**/api/attachments/*/widget*";
	let fail = "restore";
	let saves = 0;
	await page.route(historyPath, async (route) => {
		const req = route.request();
		if (req.method() === "POST") {
			if (req.postDataJSON().method === "save") saves++;
			if (req.postDataJSON().method === fail) {
				return route.fulfill({ status: 409, json: { error: "Changed in another window." } });
			}
		}
		return route.continue();
	});
	const changed = page.getByText("Reload the saved state before making more changes.");
	await page.getByLabel("Saved state", { exact: true }).selectOption("1");
	await button("Restore").click();
	await changed.waitFor();
	await button("Reload").click();
	await reserved(3);
	fail = "save";
	const body = frame.locator("body");
	assert.deepEqual(
		await body.evaluate(() => Promise.all(Array.from({ length: 20 }, (_, count) => window.tome.save({ count })))),
		Array(20).fill(false),
	);
	assert.equal(saves, 1);
	await changed.waitFor();
	await button("Reload").click();
	await reserved(3);
	await body.evaluate(() => window.dispatchEvent(new Event("error")));
	await page.getByText("The widget reported a script error.").waitFor();
	await version.selectOption({ label: "Version 2" });
	const carry = button("Copy data from version 1");
	fail = "copyState";
	await carry.click();
	await page.getByText("Could not confirm the copy. Check the latest version.").waitFor();
	fail = "";
	await carry.click();
	await page.getByText("Data copied. The original is unchanged.").waitFor();
	assert.equal(await carry.count(), 0);
	assert.equal(await page.locator('iframe[title="Seats widget"]').count(), 0);
	await button("Run widget").click();
	await reserved(3);
	await add.click();
	await reserved(4);
	await page.getByText("Saved · 2", { exact: true }).waitFor();
	await version.selectOption({ label: "Version 1" });
	await button("Run widget").click();
	await reserved(3);
	const { saveAttachments } = process.env.TOME_TEST_COVERAGE
		? await import("../server/save-attachment.ts")
		: await import("../../../server/dist/plugins/attachments/server/save-attachment.js");
	await saveAttachments(
		server.db,
		{ origin: "artifact", channelId: chat.id },
		Array.from({ length: 30 }, (_, i) => ({
			filename: `seats${i + 3}.html`,
			mimeType: "text/html",
			data: Buffer.from(document(`Draft ${i + 3}`)),
		})),
	);
	await page.unroute(historyPath);
	await page.route(historyPath, (route) => route.fulfill({ status: 503, json: { error: "Not ready." } }));
	await button("Reload widget history").waitFor();
	assert.equal(await page.locator('iframe[title="Seats widget"]').count(), 0);
	await button("Review installation").click();
	await button("Cancel").waitFor();
	await page.unroute(historyPath);
	await button("Reload widget history").click();
	await button("Older versions").waitFor();
	assert.ok(await button("Run widget").isVisible(), "Restoring history must not rerun a widget");
	assert.ok(await button("Cancel").isVisible(), "Loading widget history must keep the installation review open");
	await button("Cancel").click();
	await page.route(historyPath, (route) =>
		route.request().method() === "POST"
			? route.fulfill({ status: 409, json: { error: "Try again." } })
			: route.continue(),
	);
	await button("Older versions").click();
	await button("Retry").waitFor();
	await page.unroute(historyPath);
	await button("Retry").click();
	await version.selectOption({ label: "Version 2" });
	await page.frameLocator('iframe[title="Preview seats2.html"]').getByText("Second draft").waitFor();
	await collectPage(page);
}
