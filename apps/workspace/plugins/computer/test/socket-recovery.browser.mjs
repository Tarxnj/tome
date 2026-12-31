import assert from "node:assert/strict";
import { selectPanel, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkSocketRecovery(page, server) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const systemLanguage = async (locale) => {
		await page.evaluate((value) => {
			Object.defineProperty(navigator, "languages", { configurable: true, value: [value] });
			window.dispatchEvent(new Event("languagechange"));
		}, locale);
		await page.waitForFunction((value) => document.documentElement.lang === value, locale);
	};
	const button = (name) => page.getByRole("button", { name, exact: true });
	await page.addInitScript(() => localStorage.setItem("tome.theme", "system"));
	await page.emulateMedia({ colorScheme: "dark" });
	const named = Promise.withResolvers();
	const reconnected = Promise.withResolvers();
	const resumed = Promise.withResolvers();
	let connections = 0;
	const connected = Promise.withResolvers();
	await page.routeWebSocket(/\/ws\/computers\/.+\/terminal/, (ws) => {
		const name = new URL(ws.url()).searchParams.get("session");
		if (name === "build") {
			const waiting = [named, resumed, reconnected];
			waiting[connections++]?.resolve(ws);
		} else connected.resolve(ws);
	});
	let names = ["build"];
	await page.route("**/api/terminals?*", (route) => route.fulfill({ json: names }));
	const browserLink = Promise.withResolvers();
	await page.routeWebSocket(/\/ws\/computers\/.+\/screen/, (ws) => browserLink.resolve(ws));
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await button("Computer").click();
	await selectPanel(page, "Terminal");
	const ready = page.getByText("Interactive shell ready", { exact: true });
	const shell = await connected.promise;
	shell.send(JSON.stringify({ type: "ready" }));
	await ready.waitFor();
	const input = Promise.withResolvers();
	shell.onMessage((raw) => {
		const msg = JSON.parse(String(raw));
		if (msg.type === "input") input.resolve(msg.data);
	});
	const inputArea = page.locator(".xterm-helper-textarea");
	assert.equal(await inputArea.evaluate((element) => getComputedStyle(element).opacity), "0");
	await inputArea.press("x");
	assert.equal(await input.promise, "x");
	const output = page.locator(".xterm-rows");
	await page.emulateMedia({ colorScheme: "light" });
	await page.waitForFunction(() => document.documentElement.style.colorScheme === "light");
	const pending = Promise.withResolvers();
	const reset = button("Reset");
	await page.route("**/terminal/reset?*", async (route) => {
		await pending.promise;
		await route.fulfill({ status: 503, body: "offline" });
	});
	try {
		const request = page.waitForRequest("**/terminal/reset?*");
		await reset.click();
		await request;
		await page.getByRole("button", { name: "Reset", disabled: true }).waitFor();
		assert.ok(await page.getByLabel("Terminal session").isDisabled());
	} finally {
		pending.resolve();
	}
	const failure = page.getByText("Could not reset the terminal. Try again.");
	await failure.waitFor();
	shell.send("bad");
	const problem = page.getByText("Could not read a terminal update.");
	await problem.waitFor();
	await systemLanguage("fr-CA");
	await page.getByLabel("Session de terminal").waitFor();
	shell.send(JSON.stringify({ type: "snapshot", data: "Keeps the same shell" }));
	await output.getByText("Keeps the same shell").waitFor({ timeout: 3500 });
	await systemLanguage("en-US");
	shell.send(JSON.stringify({ type: "snapshot", data: "Restored shell" }));
	await output.getByText("Restored shell").waitFor();
	await problem.waitFor({ state: "hidden" });
	assert.ok(await failure.isVisible());
	shell.send(JSON.stringify({ type: "reset" }));
	await output.getByText("Restored shell").waitFor({ state: "hidden" });
	await page.getByLabel("Terminal session").selectOption("build");
	const next = await named.promise;
	const position = { type: "scrollback", id: "build-one", offset: 0, end: 13, skipped: 0, cols: 80, rows: 24 };
	next.send(JSON.stringify(position));
	next.send(Buffer.from("Build session"));
	next.send(JSON.stringify({ type: "ready" }));
	await ready.waitFor();
	await output.getByText("Build session").waitFor();
	assert.equal(await failure.count(), 0);
	assert.equal(await reset.count(), 0);
	await next.close();
	await page.getByText("Disconnected. Reconnecting…").waitFor();
	const reconnect = await resumed.promise;
	const address = new URL(reconnect.url());
	assert.equal(address.searchParams.get("offset"), "13");
	assert.equal(address.searchParams.get("instance"), "build-one");
	reconnect.send(JSON.stringify({ ...position, offset: 13, end: 16 }));
	reconnect.send(Buffer.from(" ok"));
	reconnect.send(JSON.stringify({ type: "ready" }));
	await ready.waitFor();
	await output.getByText("Build session ok").waitFor();
	await reconnect.close();
	await page.getByText("Disconnected. Reconnecting…").waitFor();
	const replacement = await reconnected.promise;
	assert.equal(new URL(replacement.url()).searchParams.get("offset"), "16");
	replacement.send(JSON.stringify({ ...position, id: "build-two", offset: 450, end: 461, skipped: 450 }));
	await page.getByText("Some older terminal output is no longer available.").waitFor();
	replacement.send(JSON.stringify({ type: "ready" }));
	replacement.send(Buffer.from("Fresh shell"));
	await output.getByText("Fresh shell", { exact: false }).waitFor();
	assert.equal(
		await output.getByText("Build session", { exact: false }).count(),
		0,
		"A fresh shell must not show the previous terminal’s output",
	);

	if (page.viewportSize().width > 768) {
		const selector = page.getByLabel("Terminal session");
		names = [];
		replacement.send(JSON.stringify({ type: "ended" }));
		await page.getByText("Terminal ended").waitFor();
		assert.equal(await reset.count(), 0);
		assert.equal(await selector.inputValue(), "build");
		await selector.selectOption("");
		await reset.waitFor();
		await selector.waitFor({ state: "detached" });
		names = ["build"];
		await selector.waitFor();
		assert.equal(await selector.inputValue(), "", "A replacement session must not take over the user’s shell");
	}
	await selectPanel(page, "Screen");
	const screen = await browserLink.promise;
	const url = page.getByLabel("Browser address");
	await url.waitFor();
	const state = {
		...server.computer.getStatus("agent-tome", "/"),
		browserStatus: "ready",
		browserAvailable: true,
		browserRunning: true,
		holder: "agent",
		currentUrl: "https://example.org/ready",
	};
	screen.send(JSON.stringify({ type: "status", state }));
	await page.waitForFunction(() =>
		document.querySelector('input[aria-label="Browser address"]').value.endsWith("/ready"),
	);
	screen.send("broken");
	await page.getByText("Could not read a browser update.").waitFor();
	screen.send(JSON.stringify({ type: "frame", data: "!", url: "https://example.org/broken" }));
	const screenError = page.getByText("Could not display a browser frame.");
	await screenError.waitFor();
	await systemLanguage("fr-FR");
	await page.getByLabel("Adresse du navigateur").waitFor();
	await page.getByText("Impossible d’afficher l’image du navigateur.").waitFor({ timeout: 3500 });
	await systemLanguage("en-US");
	await screenError.waitFor({ timeout: 3500 });
	assert.equal(await url.inputValue(), state.currentUrl, "A rejected frame must not replace the visible address");
	const picture = await page.evaluate(() => document.createElement("canvas").toDataURL("image/jpeg").split(",")[1]);
	screen.send(JSON.stringify({ type: "frame", data: picture, url: "https://example.org/loaded" }));
	await screenError.waitFor({ state: "hidden" });
	await page.waitForFunction(() =>
		document.querySelector('input[aria-label="Browser address"]').value.endsWith("/loaded"),
	);
	await page.route("**/api/computers/*/control", (route) => route.fulfill({ status: 503, body: "offline" }), {
		times: 1,
	});
	await button("Take control").click();
	await page.getByText("Could not switch control. Check your connection and try again.").waitFor();
	const handoff = Promise.withResolvers();
	const nextHolder = { ...state, holder: "human" };
	await page.route("**/api/computers/*/control", async (route) => {
		await handoff.promise;
		await route.fulfill({ json: nextHolder });
	});
	try {
		const request = page.waitForRequest("**/api/computers/*/control");
		await button("Take control").click();
		await request;
		assert.ok(await button("Take control").isDisabled(), "Take control stays disabled during a handoff");
		await url.press("Enter");
	} finally {
		handoff.resolve();
	}
	await button("Return control").waitFor();
	const canvas = page.locator("canvas[tabindex='0']");
	const actions = [];
	const inputDone = Promise.withResolvers();
	screen.onMessage((raw) => {
		const msg = JSON.parse(String(raw));
		actions.push(msg);
		if (
			msg.type === "mouse" &&
			msg.action === "mouseReleased" &&
			actions.filter((x) => x.action === "mouseReleased").length === 2
		)
			inputDone.resolve();
	});
	await canvas.dispatchEvent("keydown", { ctrlKey: true, key: "k", code: "KeyK" });
	await canvas.dispatchEvent("keyup", { ctrlKey: true, key: "k", code: "KeyK" });
	for (const button of [3, 4]) {
		await canvas.dispatchEvent("mousedown", { button });
		await canvas.dispatchEvent("mouseup", { button });
	}
	const timeout = AbortSignal.timeout(4500);
	timeout.addEventListener("abort", () => inputDone.reject(new Error("Missing mouse button releases.")), {
		once: true,
	});
	await inputDone.promise;
	assert.equal(actions.filter((a) => a.key === "k").length, 0, "Workspace shortcuts must stay local");
	assert.deepEqual(
		actions.filter((a) => a.type === "mouse").map((a) => a.button),
		["back", "back", "forward", "forward"],
	);
	await page.keyboard.press("Escape");
	await canvas.evaluate((el) => {
		el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 20, clientY: 20 }));
		el.ownerDocument.querySelector('button[aria-label="Close computer panel"]').click();
	});
	await canvas.waitFor({ state: "detached" });
	assert.equal(actions.filter((a) => a.action === "mouseMoved").length, 0);
}
