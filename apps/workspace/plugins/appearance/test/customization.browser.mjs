import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkCustomization({ page, server, faux }) {
	const context = await page
		.context()
		.browser()
		.newContext({ viewport: { width: 1280, height: 850 }, colorScheme: "light" });
	try {
		const tab = await context.newPage();
		tab.setDefaultTimeout(8000);
		const button = (name) => tab.getByRole("button", { name, exact: true });
		const hostTheme = (await server.db.getSettings()).theme;
		const dark = hostTheme !== "dark";
		const changes = {
			theme: dark ? "dark" : "light",
			wallpaper: "Gradient",
			palette: { name: "Spruce", light: "#096951", dark: "#80d8b5", sky: "#052139", horizon: "#337392" },
			bubbles: "Both",
			font: "Serif",
			motion: "Drift",
			textSize: "Large",
			readingWidth: "Wide",
			pinFirst: ["files", "chats"],
		};
		const call = (name, args, id) =>
			fauxAssistantMessage(
				[
					name === "write"
						? fauxToolCall(name, args, { id })
						: fauxToolCall("codemode", { code: `return await tools.${name}(${JSON.stringify(args)})` }, { id }),
				],
				{ stopReason: "toolUse" },
			);
		const { id: agentId } = await server.db.createProject({ name: "Designer" });
		const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		faux.setResponses([call("propose_appearance", changes, "propose"), fauxAssistantMessage("Try this preview.")]);
		await visitPage(tab, `${server.url}/settings/appearance`);
		await button("Black").click();
		await button("Still").click();
		await visitPage(tab, `${server.url}/channel/${chat.id}`);
		await tab.getByLabel("Message", { exact: true }).fill("Use a gradient and a green accent. Move Files first.");
		await button("Send message").click();
		await tab.getByText("Try this preview.", { exact: true }).waitFor();
		const stored = () =>
			tab.evaluate(() =>
				["theme", "chatSize", "chatWidth", "wallpaper", "layout", "chatFont", "motion", "palette", "bubbles"].map(
					(key) => localStorage.getItem(`tome.${key}`),
				),
			);
		const initial = await stored();
		const check = async (active) => {
			await tab.waitForFunction(
				({ active, dark }) =>
					document.documentElement.classList.contains("dark") === (active ? dark : !dark) &&
					document.documentElement.dataset.wallpaper === (active ? "Gradient" : "Plain") &&
					document.documentElement.dataset.motion === (active ? "Drift" : "Still") &&
					document.documentElement.dataset.chatFont === (active ? "Serif" : "Sans") &&
					document.documentElement.dataset.bubbles === (active ? "Both" : "Classic") &&
					document.documentElement.style.getPropertyValue("--ink") === (active ? "#096951" : ""),
				{ active, dark },
			);
			assert.equal((await server.db.getSettings()).theme, hostTheme);
		};
		await check(false);
		const swatch = tab.getByRole("region", { name: "Appearance changes" }).locator("[data-wallpaper]");
		const paint = () => swatch.evaluate((element) => getComputedStyle(element).backgroundImage);
		const before = await paint();
		assert.match(before, /rgb\(5, 33, 57\)/);
		const source = tab.getByText("Script source", { exact: true });
		const code = tab.locator("pre").filter({ hasText: "propose_appearance" }).first();
		await source.waitFor();
		assert.equal(await code.isVisible(), false);
		await source.click();
		await code.waitFor();
		await source.click();
		await button("Preview changes").click();
		await check(true);
		const messageColors = (scope) =>
			tab
				.locator(`${scope} [data-chat-message="user"]`)
				.first()
				.evaluate((node) => {
					const style = getComputedStyle(node);
					return [style.color, style.backgroundColor];
				});
		assert.deepEqual(await messageColors('[role="dialog"]'), await messageColors("[data-transcript-column]"));
		assert.equal(await paint(), before);
		assert.deepEqual(await stored(), initial);
		await tab.keyboard.press("Escape");
		await check(false);
		assert.deepEqual(await stored(), initial);
		await tab.setViewportSize({ width: 390, height: 844 });
		await button("Preview changes").click();
		await button("Cancel").click();
		await check(false);
		assert.deepEqual(await stored(), initial);
		await button("Preview changes").click();
		await button("Keep changes").click();
		await check(true);
		await button("Open navigation").click();
		const nav = tab.getByRole("navigation", { name: "Mobile navigation" }).getByRole("button").first();
		await tab
			.getByRole("navigation", { name: "Mobile navigation" })
			.getByRole("button", { name: "Files", exact: true })
			.waitFor();
		assert.equal(await nav.getAttribute("aria-label"), "Files");
		await button("Collapse sidebar").click();
		await button("Undo").click();
		await check(false);
		assert.equal((await stored())[0], initial[0], "Undo must restore the device’s host theme preference");
		await button("Open navigation").click();
		assert.equal(await nav.getAttribute("aria-label"), "Chat");
		await button("Collapse sidebar").click();
		await visitPage(tab);
		await button("Preview changes").waitFor();
		await check(false);
		await button("Apply").click();
		assert.equal(await tab.getByRole("dialog", { name: "Appearance preview" }).count(), 0);
		await button("Undo").waitFor();
		await visitPage(tab);
		await tab.getByText("Active on this device", { exact: true }).waitFor();
		await check(true);
		await button("Open navigation").click();
		assert.equal(await nav.getAttribute("aria-label"), "Files");
		assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

		const widget = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const path = "desk.html";
		const content =
			'<!-- tome {"id":"desk","name":"Desk","views":["widget"]} -->\n<p>Static draft</p><script>document.body.textContent="Installed successfully"</script>';
		faux.setResponses([
			call("write", { path, content }, "make-desk"),
			call("send_file", { path }, "share-desk"),
			fauxAssistantMessage("Open the file to install."),
		]);
		await server.runtime.sendMessage(widget.id, { content: "Create a desk widget." });
		await tab.setViewportSize({ width: 1280, height: 850 });
		await visitPage(tab, `${server.url}/channel/${widget.id}`);
		await button("Preview desk.html").click();
		await tab.frameLocator('iframe[title="Preview desk.html"]').getByText("Static draft").waitFor();
		await button("Review installation").click();
		await button("Cancel").click();
		assert.equal(await tab.evaluate(() => localStorage.getItem("tome.uiExtensions.file.desk")), null);
		await button("Review installation").click();
		await button("Install on this device").click();
		await tab.getByText(/already installed/).waitFor();
		await visitPage(tab, `${server.url}/`);
		await tab.frameLocator('iframe[title="Desk widget"]').getByText("Installed successfully").waitFor();
		const pdfChat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const folder = (await server.db.getAgent(agentId)).workspaceDir;
		const bytes = await tab.pdf({ pageRanges: "1" });
		await writeFile(join(folder, "brief.pdf"), bytes);
		await writeFile(join(folder, "invalid.pdf"), "<html>Not a PDF</html>");
		faux.setResponses([
			call("send_file", { path: "brief.pdf" }, "share-pdf"),
			call("send_file", { path: "invalid.pdf" }, "invalid-pdf"),
			fauxAssistantMessage("Files ready."),
		]);
		await server.runtime.sendMessage(pdfChat.id, { content: "Share the reports." });
		await visitPage(tab, `${server.url}/channel/${pdfChat.id}`);
		await button("Preview brief.pdf").click();
		const frame = tab.locator('iframe[title="Preview brief.pdf"]');
		const pdfUrl = await frame.evaluate((node) => node.src);
		assert.equal(
			await tab.evaluate(async (url) => {
				const content = await (await fetch(url)).blob();
				return content.type === "application/pdf" && content.size;
			}, pdfUrl),
			bytes.length,
		);
		await button("Preview invalid.pdf").click();
		await tab.getByText(/no PDF header/).waitFor();
		assert.equal(await tab.locator('iframe[title="Preview invalid.pdf"]').count(), 0);
		await frame.waitFor({ state: "detached" });
		// The embedded viewer can hold a reference until it finishes unloading.
		await tab.waitForFunction(
			(url) =>
				fetch(url).then(
					() => false,
					() => true,
				),
			pdfUrl,
			{ polling: 100 },
		);
		await collectPage(tab);
	} finally {
		await context.close();
	}
}
