import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import type * as fixture from "./fixtures/react-bindings.ts";

declare global {
	interface Window {
		clients: typeof fixture;
	}
}
let server: Server, browser: Browser, origin: string;

beforeAll(async () => {
	const result = await build({
		entryPoints: ["packages/kit/test/fixtures/react-bindings.ts"],
		conditions: ["source"],
		bundle: true,
		platform: "browser",
		format: "iife",
		globalName: "clients",
		write: false,
	});
	const js = result.outputFiles[0]?.text;
	if (!js) throw Error("Missing fixture");
	server = createServer((request, response) => {
		response.setHeader("content-type", request.url === "/fixture.js" ? "text/javascript" : "text/html");
		response.end(request.url === "/fixture.js" ? js : '<div id="app"></div><script src="/fixture.js"></script>');
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw Error("Missing port");
	origin = `http://127.0.0.1:${address.port}`;
	browser = await chromium.launch({
		executablePath: process.env.TOME_BROWSER_PATH || chromium.executablePath(),
		headless: true,
		args: ["--no-sandbox", "--disable-dev-shm-usage"],
	});
});
afterAll(async () => {
	try {
		await browser?.close();
	} finally {
		if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

async function mounted(run: (page: Page) => Promise<void>) {
	const page = await browser.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	try {
		await page.goto(origin);
		await page.evaluate(() => window.clients.mount());
		await expect.poll(() => page.locator("#profile").textContent()).toBe("Ada");
		await run(page);
		await page.evaluate(() => window.clients.unmount());
		await expect
			.poll(() => page.evaluate(() => window.clients.counters()))
			.toMatchObject({ activeObjects: 0, activeHeld: 0, activeEvents: 0, activeWatches: 0 });
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
}

it("mounts once under Strict Mode, follows committed callbacks, and retains a page draft after remount", async () => {
	await mounted(async (page) => {
		await expect
			.poll(() => page.evaluate(() => window.clients.counters()))
			.toMatchObject({ activeObjects: 1, activeHeld: 1, activeEvents: 1, activeWatches: 1 });
		await page.locator("#draft").fill("Keep my draft");
		await page.evaluate(() => {
			window.clients.rerender("first", "two");
		});
		await expect.poll(() => page.locator("#held").textContent()).toBe("first");
		await page.evaluate(() => {
			window.clients.event("latest");
			window.clients.tick(7);
			window.clients.locale("fr");
		});
		await expect.poll(() => page.locator("#event").textContent()).toBe("two:latest");
		await expect.poll(() => page.locator("#watch").textContent()).toBe("7");
		expect(await page.locator("label").textContent()).toBe("Brouillon");
		await page.evaluate(() => {
			window.clients.unmount();
			window.clients.mount();
		});
		await expect.poll(() => page.locator("#draft").inputValue()).toBe("Keep my draft");
		await expect
			.poll(() => page.evaluate(() => window.clients.counters()))
			.toMatchObject({ activeObjects: 1, activeHeld: 1, activeEvents: 1, activeWatches: 1 });
	});
});

it("discards late handles, reconnects mounted objects, and clears revoked views", async () => {
	await mounted(async (page) => {
		await page.evaluate(() => window.clients.rerender("late"));
		await expect.poll(() => page.locator("#held").textContent()).toBe("loading");
		await page.evaluate(() => window.clients.rerender("second"));
		await expect.poll(() => page.locator("#held").textContent()).toBe("second");
		await page.evaluate(() => window.clients.resolveLate());
		await expect
			.poll(() => page.evaluate(() => window.clients.counters()))
			.toMatchObject({ activeHeld: 1, lateAborted: true });
		expect(await page.locator("#held").textContent()).toBe("second");
		await page.evaluate(() => window.clients.disconnect());
		await expect.poll(() => page.locator("#profile").textContent()).toBe("unavailable");
		await page.evaluate(() => window.clients.reconnect("Lee"));
		await expect.poll(() => page.locator("#profile").textContent()).toBe("Lee");
		await page.evaluate(() => window.clients.permission(false));
		await expect.poll(() => page.locator("#profile").textContent()).toBe("unavailable");
		await expect.poll(() => page.evaluate(() => window.clients.counters().activeObjects)).toBe(0);
		await page.evaluate(() => {
			window.clients.revoke();
			window.clients.reconnect("Lee");
			window.clients.permission(true);
		});
		await expect.poll(() => page.locator("#profile").textContent()).toBe("unavailable");
	});
});

it("settles rendered values after replacing client code without retaining duplicate subscriptions", async () => {
	await mounted(async (page) => {
		expect(await page.locator("#registry").textContent()).toBe("first code");
		await page.evaluate(() => window.clients.replaceCode());
		await expect.poll(() => page.locator("#registry").textContent()).toBe("replacement code");
		await expect
			.poll(() => page.evaluate(() => window.clients.counters()))
			.toMatchObject({ activeObjects: 1, activeHeld: 1, activeEvents: 1, activeWatches: 1 });
	});
});
