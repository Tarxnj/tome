import { mkdtemp, rm, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	chromiumPath,
	collectPage,
	createTomeServer,
	selectPanel,
	webDistDir,
} from "../../../test/browser/browser-host.mjs";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export async function checkLiveComputer(page, server) {
	const agent = await server.db.getAgent("agent-tome");
	const session = await server.computer.ensureBrowser(agent.id, agent.workspaceDir);
	const ready = page.getByText("Browser ready", { exact: true });
	await ready.waitFor({ timeout: 4500 });
	const evaluate = async (expression) =>
		(await session.cdp.send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
	async function checkPage(expression, expected) {
		for (let i = 0; i < 60; i++) {
			if ((await evaluate(expression)) === expected) return;
			await delay(50);
		}
		assert.equal(await evaluate(expression), expected, expression);
	}
	await evaluate(`document.body.innerHTML='<textarea style="position:fixed;inset:0;width:100%;height:100%"></textarea>';
		document.body.dataset.buttons = "";
		document.addEventListener("mousedown",event=>document.body.dataset.buttons+=event.button);`);
	const button = (name) => page.getByRole("button", { name, exact: true });
	await button("Take control").click();
	await button("Return control").waitFor();
	const canvas = page.locator("canvas[tabindex='0']");
	await canvas.click({ timeout: 7500 });
	await canvas.press("Shift+A");
	await canvas.press("b");
	await canvas.press("Enter");
	await canvas.press("c");
	await checkPage('document.querySelector("textarea").value', "Ab\nc");
	await canvas.click({ button: "middle" });
	await canvas.click({ button: "right" });
	await checkPage("document.body.dataset.buttons", "012");
	await page.mouse.wheel(0, 75);
	await canvas.press("Shift+Escape");
	const url = page.getByPlaceholder(/Enter a public URL/);
	const navigation = page.locator("form").filter({ has: url });
	await evaluate('location.hash="draft"');
	await checkPage("location.hash", "#draft");
	await navigation.getByRole("button", { name: "Back", exact: true }).click();
	await checkPage("location.hash", "");
	await navigation.getByRole("button", { name: "Forward", exact: true }).click();
	await checkPage("location.hash", "#draft");
	await button("Reload").click();
	await checkPage('document.querySelector("textarea")===null', true);
	await url.fill("http://localhost/");
	await url.press("Enter");
	await button("Return control").click();
	await button("Take control").waitFor();
	assert.equal(await button("Reload").isDisabled(), true);
	await button("Take control").click();
	await button("Return control").waitFor();
	// Exercise failure before a socket exists, when there is no close event to trigger a retry.
	await page.evaluate(() => {
		const native = window.WebSocket;
		const pending = new Set(["screen", "terminal"]);
		window.WebSocket = class extends native {
			constructor(url, protocols) {
				const name = new URL(url).pathname.split("/").at(-1);
				if (pending.delete(name)) {
					if (!pending.size) window.WebSocket = native;
					throw new DOMException("Connection interrupted");
				}
				super(url, protocols);
			}
		};
	});
	session.cdp.close();
	await page.getByText("Reconnecting to browser…", { exact: true }).waitFor({ timeout: 3000 });
	await ready.waitFor({ timeout: 8000 });
	await button("Take control").waitFor();
	assert.equal(await url.inputValue(), "");
	assert.notEqual(await server.computer.ensureBrowser(agent.id, agent.workspaceDir), session);
	await selectPanel(page, "Terminal");
	await page.getByText("Interactive shell ready", { exact: true }).waitFor({ timeout: 8000 });
	await page.route("**/terminal/reset?*", (route) => route.fulfill({ status: 503, body: "offline" }), { times: 1 });
	await button("Reset").click();
	const resetError = page.getByText("Could not reset the terminal. Try again.", { exact: true });
	await resetError.waitFor();
	await button("Reset").click();
	await resetError.waitFor({ state: "hidden" });
	await selectPanel(page, "Screen");
	await button("Close computer panel").click();
}

export async function checkBrowserRetry(browser) {
	const dir = await mkdtemp(join(tmpdir(), "tome-browser-retry-"));
	const executable = join(dir, "test-browser");
	const previous = process.env.TOME_BROWSER_PATH;
	const page = await browser.newPage({ viewport: { width: 1450, height: 900 } });
	page.setDefaultTimeout(8000);
	let host;
	try {
		await symlink(process.execPath, executable);
		process.env.TOME_BROWSER_PATH = executable;
		host = await createTomeServer({ dataDir: dir, port: 0, webDistDir });
		await host.db.updateSettings({ onboardingCompleted: true });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		await page.goto(`${host.url}/channel/${chat.id}`);
		await page.getByRole("button", { name: "Computer", exact: true }).click();
		await selectPanel(page, "Screen");
		const retry = page.getByRole("button", { name: "Retry browser", exact: true });
		await retry.waitFor();
		assert.equal(host.computer.browserStatus, "failed");
		await unlink(executable);
		await symlink(chromiumPath, executable);
		await retry.click();
		await page.getByText("Browser ready", { exact: true }).waitFor();
		assert.equal(host.computer.browserStatus, "ready");
	} finally {
		if (previous === undefined) delete process.env.TOME_BROWSER_PATH;
		else process.env.TOME_BROWSER_PATH = previous;
		await collectPage(page);
		await page.close();
		await host?.close();
		await rm(dir, { recursive: true, force: true });
	}
}
