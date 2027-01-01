import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { visitPage, waitForResult, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkOfflinePhone(page, paired) {
	const context = page.context();
	const html = await readFile(join(webDistDir, "index.html"), "utf8");
	const startup = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), (match) => match[1]);
	assert.ok(startup.some((path) => path.endsWith(".js")));
	assert.ok(startup.some((path) => path.endsWith(".css")));
	const required = ["/offline.css", "/offline.html", "/offline.js", "/tome-icon.png"];
	const permitted = [...required, ...startup].sort();
	// Await each cache read. A promise itself satisfies the browser's synchronous polling check.
	const paths = await waitForResult("the activated phone worker and its offline files", () =>
		page.evaluate(
			async (count) => {
				const worker = navigator.serviceWorker.controller;
				if (worker?.state !== "activated") return;
				const active = await navigator.serviceWorker.getRegistration();
				if (active?.active !== worker || active.installing || active.waiting) return;
				const endpoints = [];
				for (const name of await caches.keys()) {
					if (!name.startsWith("tome-phone-shell-")) continue;
					const cache = await caches.open(name);
					for (const request of await cache.keys()) {
						const response = await cache.match(request);
						if (response?.headers.get("x-tome-offline") !== "1")
							throw new Error("Unexpected private cache entry");
						endpoints.push(new URL(request.url).pathname);
					}
				}
				if (endpoints.length >= count) return endpoints.sort();
			},
			paired ? permitted.length : required.length,
		),
	);
	// Unpair requests site data removal. Browsers can retain a verified public file during cleanup.
	if (paired) assert.deepEqual(paths, permitted);
	else {
		assert.deepEqual(
			paths.filter((path) => !startup.includes(path)),
			required,
		);
	}
	const original = page.url();
	const radio = (name) => page.getByRole("radio", { name, exact: true });
	await context.setOffline(true);
	try {
		await visitPage(page);
		await page.getByRole("heading", { name: "You’re offline" }).waitFor({ timeout: 5000 });
		assert.equal(page.url(), original);
		if (paired) {
			const reopened = await context.newPage();
			try {
				await visitPage(reopened, original);
				await reopened.getByRole("heading", { name: "You’re offline" }).waitFor({ timeout: 5000 });
				assert.equal(
					await reopened.evaluate(async (files) => {
						const responses = await Promise.all(files.map((path) => fetch(path, { cache: "no-store" })));
						return responses.every(
							(r) => r.ok && r.headers.get("x-tome-offline") === "1" && !r.headers.has("set-cookie"),
						);
					}, startup),
					true,
				);
			} finally {
				await reopened.close();
			}
		}
		assert.equal(await page.locator("meta[name=tome-device],meta[name=tome-token]").count(), 0);
		assert.doesNotMatch(await page.locator("body").innerText(), /approved brief|Meeting confirmed|Pairing code/);
		assert.ok(await page.evaluate(() => Array.from(document.images).every((img) => img.naturalWidth > 0)));
		await page.getByRole("navigation", { name: "Open when connected" }).waitFor();
		await radio("Files").tap();
		assert.equal(await radio("Files").isChecked(), true);
		await radio("Files").press("ArrowLeft");
		assert.equal(await radio("Activity").isChecked(), true);
		assert.equal(page.url(), original);
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByText(/host is still unavailable/).waitFor();
		if (paired) {
			const choice = await page.evaluate(() => localStorage.getItem("tome.language"));
			try {
				await page.evaluate(() => localStorage.setItem("tome.language", "ar"));
				await visitPage(page);
				await page.getByRole("button", { name: "إعادة المحاولة" }).waitFor();
				assert.equal(await radio("هذه الصفحة").isChecked(), true);
				assert.equal(await page.locator("html").getAttribute("lang"), "ar");
				assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
				assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
			} finally {
				await page.evaluate((saved) => {
					if (saved === null) localStorage.removeItem("tome.language");
					else localStorage.setItem("tome.language", saved);
				}, choice);
			}
		}
	} catch (error) {
		await context.setOffline(false);
		throw error;
	}
	const checks = [];
	const record = (request) => {
		const path = new URL(request.url()).pathname;
		if (request.isNavigationRequest() || path === "/api/device-session" || request.method() !== "GET")
			checks.push([request.method(), path]);
	};
	page.on("request", record);
	try {
		await context.setOffline(false);
		if (paired) await page.locator('meta[name="tome-device"]').waitFor({ state: "attached" });
		else await page.getByLabel("Pairing code").waitFor();
		assert.equal(page.url(), original);
		assert.deepEqual(checks, [
			["HEAD", "/api/device-session"],
			["GET", new URL(original).pathname],
		]);
	} finally {
		page.off("request", record);
	}
	console.log("Disconnected startup and reconnection passed", paired ? "paired" : "unpaired");
}
