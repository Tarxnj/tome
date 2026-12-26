import { mkdtemp, rm, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import {
	chromiumOptions,
	collectPage,
	createTomeServer,
	selectPanel,
	swipeScreen,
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
	const canvas = page.getByLabel("Browser screen", { exact: true });
	await page.getByLabel("Browser address").focus();
	await page.keyboard.press("Tab");
	assert.ok(
		await canvas.evaluate(
			(el) =>
				document.activeElement === el &&
				getComputedStyle(el).outlineStyle !== "none" &&
				Number.parseInt(getComputedStyle(el).outlineOffset, 10) > 0,
		),
	);
	const viewport = page.viewportSize();
	await page.setViewportSize({ width: 640, height: 360 });
	assert.ok(
		await canvas.evaluate((el) => {
			const { x, y, width, height } = el.getBoundingClientRect();
			return [y + 1, y + height - 1].every((edge) => document.elementFromPoint(x + width / 2, edge) === el);
		}),
		"Both edges of the screen must accept clicks in landscape",
	);
	await page.setViewportSize(viewport);
	await canvas.click({ timeout: 7500 });
	await canvas.press("Shift+A");
	await canvas.press("b");
	await canvas.press("Enter");
	await canvas.press("c");
	await checkPage('document.querySelector("textarea").value', "Ab\nc");
	await canvas.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
	await canvas.press("z");
	await checkPage('document.querySelector("textarea").value', "z");
	await canvas.click({ button: "middle" });
	await canvas.click({ button: "right" });
	await checkPage("document.body.dataset.buttons", "012");
	await evaluate('document.addEventListener("wheel", e => document.body.dataset.scrolled = String(e.deltaY))');
	await page.mouse.wheel(0, 75);
	await checkPage("document.body.dataset.scrolled", "75");
	await swipeScreen(canvas);
	await checkPage("document.body.dataset.scrolled", "200");
	await checkPage("document.body.dataset.buttons", "012");
	await canvas.press("Shift+Escape");
	assert.ok(await canvas.evaluate((el) => document.activeElement !== el));
	const url = page.getByPlaceholder(/Enter a public URL/);
	const navigation = page.locator("form").filter({ has: url });
	async function checkLocation(hash) {
		await checkPage("location.hash", hash);
		const address = `about:blank${hash}`;
		await page.waitForFunction(
			([field, value]) => field.value === value,
			[await url.elementHandle(), hash ? address : ""],
			{ timeout: 3000 },
		);
		assert.equal(server.computer.getStatus(agent.id, agent.workspaceDir).currentUrl, address);
	}
	await evaluate('location.hash="draft"');
	await checkLocation("#draft");
	await navigation.getByRole("button", { name: "Back", exact: true }).click();
	await checkLocation("");
	await navigation.getByRole("button", { name: "Forward", exact: true }).click();
	await checkLocation("#draft");
	await evaluate('history.replaceState(null, "", "#published")');
	await checkLocation("#published");
	await evaluate('document.body.appendChild(document.createElement("iframe")).contentWindow.location.hash="child"');
	await checkPage("frames[0].location.hash", "#child");
	await checkLocation("#published");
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
		await symlink(chromiumOptions.executablePath ?? chromium.executablePath(), executable);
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
