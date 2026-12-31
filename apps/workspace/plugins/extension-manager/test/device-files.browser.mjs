import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export function rejectNextWrite(page, storageKey) {
	return page.evaluate((target) => {
		const save = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (key === target) {
				Storage.prototype.setItem = save;
				throw new DOMException("Device full", "QuotaExceededError");
			}
			save.call(this, key, value);
		};
	}, storageKey);
}

export async function checkWorkspaceFiles(page, server) {
	const manager = `${server.url}/settings/extensions`;
	await visitPage(page, manager);
	const picker = page.getByLabel("Workspace module file");
	const file = (name, title = "Installed workspace") => ({
		name,
		mimeType: "text/javascript",
		buffer: Buffer.from(`export default ({ React: { createElement: h, memo, forwardRef, lazy }, MessageInput }) => ({
			Home: memo(() => h("h1", null, ${JSON.stringify(title)})),
			MessageInput: lazy(async () => ({ default: MessageInput })),
			Navigation: forwardRef(({ children, navigate }, ref) => h("main", { ref },
				h("input", { "aria-label": "Workspace draft" }),
				h("button", { onClick: () => navigate("/skills") }, "Open skills"),
				h("button", { onClick: () => navigate("/settings/extensions") }, "Manage workspace"),
				children)),
		})`),
	});
	const button = (name) => page.getByRole("button", { name, exact: true });
	await picker.waitFor({ state: "attached" });
	await page.evaluate(() => {
		const read = File.prototype.text;
		File.prototype.text = function () {
			if (this.name === "broken.mjs") return Promise.reject(new Error("Read error"));
			if (this.name !== "early.mjs") return read.call(this);
			return new Promise((resolve) =>
				window.addEventListener("release-first", () => resolve("export default () => ({})"), { once: true }),
			);
		};
	});
	const [dialog] = await Promise.all([page.waitForEvent("filechooser"), button("Load workspace module").click()]);
	await dialog.setFiles(file("early.mjs"));
	await picker.setInputFiles(file("latest.mjs"));
	const pending = page.getByRole("heading", { name: "Install latest.mjs?" });
	await pending.waitFor();
	await page.evaluate(async () => {
		window.dispatchEvent(new Event("release-first"));
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
	});
	assert.equal(await pending.count(), 1, "A slow first read must never replace the workspace the owner chose last.");
	await button("Cancel installation").click();
	await picker.setInputFiles(file("broken.mjs"));
	await page.getByText("Could not read this file.").waitFor();
	await picker.setInputFiles(file("latest.mjs"));
	await rejectNextWrite(page, "tome.workspace");
	await button("Trust and install").click();
	await page.getByText(/Could not save the workspace/).waitFor();
	assert.equal(
		await page.evaluate(() => localStorage.getItem("tome.workspace.module.latest")),
		null,
		"Activation failed and should leave no installed module.",
	);
	await button("Trust and install").click();
	const selected = page.getByRole("combobox", { name: "Chat workspace" });
	await selected.waitFor();
	assert.equal(await selected.inputValue(), "local:latest");
	const close = () => button("Close settings").or(button("Done")).click();
	const opened = await page.evaluate(() => performance.timeOrigin);
	await close();
	const home = page.getByRole("heading", { name: "Installed workspace" });
	await home.waitFor();
	const draft = page.getByLabel("Workspace draft");
	await draft.fill("Unsaved text");
	await button("Open skills").click();
	await button("New skill").waitFor();
	assert.equal(await draft.inputValue(), "Unsaved text");
	await page.goBack();
	await home.waitFor();
	await button("Manage workspace").click();
	await selected.selectOption("");
	await picker.setInputFiles({ ...file("latest.mjs"), buffer: Buffer.from("export default () => ({})") });
	const apply = page.getByRole("combobox", { name: "Apply workspace to" });
	await apply.waitFor();
	assert.equal(await apply.inputValue(), "$keep");
	await apply.selectOption({ label: "Device default" });
	await rejectNextWrite(page, "tome.workspace");
	await button("Trust and install").click();
	await page.getByText(/Could not save the workspace/).waitFor();
	assert.equal(
		await page.evaluate(() => localStorage.getItem("tome.workspace.module.latest")),
		file("latest.mjs").buffer.toString(),
	);
	await button("Cancel installation").click();
	await selected.selectOption("local:latest");
	await picker.setInputFiles(file("latest.mjs", "Updated workspace"));
	await button("Trust and install").click();
	await close();
	await page.getByRole("heading", { name: "Updated workspace" }).waitFor();
	await button("Manage workspace").click();
	await button("Remove workspace").click();
	await selected.waitFor({ state: "hidden" });
	await close();
	await page.getByLabel("Message", { exact: true }).waitFor();
	assert.equal(await page.evaluate(() => performance.timeOrigin), opened);

	await visitPage(page, manager);
	await picker.setInputFiles({ ...file("missing.mjs"), buffer: Buffer.from("export const apiVersion = 1") });
	await button("Trust and install").click();
	await close();
	await page.getByText("Export a default function from the workspace module.").waitFor();
	await visitPage(page, manager);
	await button("Remove workspace").click();
	await selected.waitFor({ state: "hidden" });
}

export async function checkDevicePanels(page, server) {
	await visitPage(page, `${server.url}/settings/extensions`);
	await page.getByLabel("Plugin file").waitFor({ state: "attached" });
	await page.evaluate(() => {
		const panel = {
			id: "logbook",
			name: "My logbook",
			html: `<p>From this device</p>
		<button onclick='parent.postMessage({type:"tome.save",json:"?"},"*")'>Invalid</button>
		<button onclick='parent.postMessage({type:"tome.save",json:JSON.stringify("a".repeat(17000))},"*")'>Large</button>
		<button onclick='try { tome.save("a".repeat(17000)) } catch (error) { this.title = error.message }'>Too big</button>
		<button onclick="tome.save({kept:true,count:(tome.state.count ?? 0)+1})">Save</button>`,
			views: ["panel"],
		};
		localStorage.setItem("tome.uiExtensions.file.logbook", JSON.stringify(panel));
		localStorage.setItem("tome.uiState.device/logbook", "incomplete");
		localStorage.setItem(
			"tome.uiExtensions",
			JSON.stringify({
				installed: [
					{ ...panel, html: "<p>From earlier</p>", name: "Old logbook" },
					{ ...panel, id: "retired", name: "Other entry" },
				],
				disabled: ["device/retired"],
			}),
		);
	});
	await visitPage(page);
	await page.getByRole("region", { name: "Other entry", exact: true }).waitFor();
	assert.equal(
		await page.getByRole("region", { name: "My logbook", exact: true }).count(),
		1,
		"Importing old settings must not overwrite an installed panel.",
	);
	assert.equal(await page.evaluate(() => localStorage.getItem("tome.uiExtensions")), null);

	assert.equal(await page.getByRole("switch", { name: "Enable Other entry" }).isChecked(), false);
	await page.keyboard.press("Control+k");
	const search = page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox");
	await search.fill("My logbook");
	await search.press("Enter");
	const frame = page.frameLocator('iframe[title="My logbook panel"]');
	await frame.getByText("From this device").waitFor();
	const failed = page.getByText("Could not save changes for My logbook on this device.");
	const state = () => page.evaluate(() => localStorage.getItem("tome.uiState.device/logbook"));
	const button = (name) => frame.getByRole("button", { name, exact: true });
	let previous = "incomplete";
	let count = 0;
	const rejectThenRetry = async (name) => {
		await button(name).press("Enter");
		if (name === "Too big") assert.match(await button(name).getAttribute("title"), /16384/);
		await failed.waitFor();
		assert.equal(await state(), previous);
		await button("Save").click();
		await failed.waitFor({ state: "hidden" });
		previous = JSON.stringify({ kept: true, count: ++count });
		assert.equal(await state(), previous);
	};
	for (const bad of ["Too big", "Large", "Invalid"]) await rejectThenRetry(bad);
	await rejectNextWrite(page, "tome.uiState.device/logbook");
	await rejectThenRetry("Save");
	await page.getByRole("button", { name: "Plugins", exact: true }).click();
	await page.getByRole("region", { name: "My logbook", exact: true }).waitFor();
	await page.goBack();
	assert.deepEqual(await button("Save").evaluate(() => window.tome.state), JSON.parse(previous));
	const gate = Promise.withResolvers();
	await page.route("**/api/extension-views*", async (route) => {
		await gate.promise;
		await route.continue();
	});
	try {
		await visitPage(page, `${server.url}/panels/host/retired`);
		await page.getByText("Loading panel…").waitFor();
	} finally {
		gate.resolve();
	}
	await page.getByRole("button", { name: "Go home" }).click();
	await page.waitForURL(`${server.url}/`);
	await page.unroute("**/api/extension-views*");
}

export async function blockStorageListing(page) {
	await page.evaluate(() => {
		const keys = Object.keys;
		Object.keys = (target) => {
			if (target === localStorage) throw new DOMException("Storage unavailable", "SecurityError");
			return keys(target);
		};
		window.dispatchEvent(new StorageEvent("storage", { key: null }));
	});
}

export async function checkBlockedStorage(page, server) {
	await visitPage(page, `${server.url}/settings/extensions`);
	const htmlFile = page.getByLabel("Plugin file", { exact: true });
	await htmlFile.waitFor({ state: "attached" });
	await htmlFile.setInputFiles({ name: "panel.html", mimeType: "text/html", buffer: Buffer.alloc(1024 * 1024 + 1) });
	await page.getByText("Choose an HTML file up to 1 MiB.").waitFor();
	await visitPage(page);
	const services = page.getByText("Application services", { exact: true });
	await services.click();
	await page.getByText(/Services run with host access/).waitFor();
	await services.click();
	const giveBadFile = async (bad) => {
		await page.evaluate((bad) => {
			const key = "tome.uiExtensions.file.broken";
			const value = bad
				? "{"
				: JSON.stringify({ id: "other", name: "Bad identifier", views: ["panel"], html: "<b>Do not show</b>" });
			localStorage.setItem(key, value);
			window.dispatchEvent(new StorageEvent("storage", { key }));
		}, bad);
	};
	await giveBadFile(true);
	await page.getByText("A saved plugin could not be read.").waitFor();
	await giveBadFile(false);
	await page.getByText("A saved plugin is invalid.").waitFor();
	await blockStorageListing(page);
	await page.getByText("Could not load plugins. Check this device’s browser storage.").waitFor();
	await page.evaluate(() => {
		localStorage.removeItem("tome.uiExtensions.file.broken");
		localStorage.setItem("tome.uiExtensions", "{");
		window.dispatchEvent(new StorageEvent("storage", { key: null }));
	});
	await page.getByText("Could not load plugin settings. Check this device’s browser storage.").waitFor();
	await page.evaluate(() => localStorage.removeItem("tome.uiExtensions"));
}

export async function checkHostRecovery(page, server) {
	const endpoint = `${server.url}/api/host-modules`;
	let phase = "offline";
	let acknowledged = false;
	let generation = 2;
	let revision = "a".repeat(64);
	const plugin = {
		id: "b".repeat(64),
		// A prebuilt module relies on worker reports to refresh its catalog entry.
		name: "schedule.mjs",
		installed: false,
		available: false,
		enabled: false,
		update: false,
	};
	const retry = page.getByRole("button", { name: "Check again", exact: true });
	const action = (name) => page.getByRole("button", { name, exact: true });
	let installs = 0;
	const status = `${endpoint}/status`;
	await page.route(status, (route) =>
		route.fulfill({
			json: [
				{
					id: plugin.id,
					selected: revision,
					active: revision,
					lastChange: acknowledged ? generation : 0,
					decision: { state: "settled" },
					workers: [
						{ id: 7, state: "running", active: revision },
						{ id: 8, state: "unreported" },
					],
				},
			],
		}),
	);
	await page.route(endpoint, async (route) => {
		if (phase === "offline") return route.fulfill({ status: 503, json: { error: "Host offline" } });
		if (phase === "broken") return route.fulfill({ json: [{ ...plugin, buildError: "No entry point." }] });
		if (route.request().method() === "POST") {
			installs++;
			assert.equal(route.request().postDataJSON().action, "install");
			if (installs === 1) {
				phase = "changed";
				return route.fulfill({ status: 409, json: { error: "This plugin changed. Review it again." } });
			}
			assert.equal(route.request().postDataJSON().sourceRevision, "fresh");
			phase = "active";
		}
		return route.fulfill({
			json: [
				{
					...plugin,
					available: true,
					sourceRevision: phase === "changed" ? "fresh" : "old",
					installed: phase === "active",
					enabled: phase === "active",
					...(phase === "active" && { revision, lastChange: generation, version: `1.0.${generation}` }),
				},
			],
		});
	});
	try {
		await visitPage(page, `${server.url}/settings/extensions`);
		await page.getByText(/Could not read trusted host plugins/).waitFor();
		phase = "broken";
		await retry.click({ timeout: 1800 });
		await page.getByText(/No entry point/).waitFor();
		phase = "available";
		await retry.click();
		await action("Install").click();
		await page.getByText("This plugin changed. Review it again.").waitFor();
		await action("Install").click();
		await page.getByText("schedule.mjs · Enabled · 1.0.2", { exact: true }).waitFor();
		assert.equal(await page.getByText("Running versions", { exact: true }).count(), 0);
		acknowledged = true;
		await page.getByText("schedule.mjs · Active · 1.0.2", { exact: true }).waitFor();
		await page.getByText("Running versions", { exact: true }).click();
		await page.getByText("Selected revision", { exact: true }).waitFor();
		const worker = page.getByText("Worker 7", { exact: true }).locator("xpath=following-sibling::dd[1]");
		await worker.getByText("1.0.2").waitFor();
		await page
			.getByText("Worker 8", { exact: true })
			.locator("xpath=following-sibling::dd[1]")
			.getByText("Not reported", { exact: true })
			.waitFor();
		generation++;
		revision = "c".repeat(64);
		await worker.getByText("1.0.3").waitFor();
		assert.equal(await worker.locator("code").getAttribute("title"), revision);
		await page.getByText("schedule.mjs · Active · 1.0.3", { exact: true }).waitFor();
		assert.equal(installs, 2);
	} finally {
		await page.unroute(status);
		await page.unroute(endpoint);
	}
}
