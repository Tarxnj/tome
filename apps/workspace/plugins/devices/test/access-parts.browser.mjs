import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fauxProvider } from "@tome/ai";
import { createTomeServer, collectPage, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

function controls(label, order) {
	return `export default ({ React }) => ({ parts: ["DeviceAccess", "Share"].map(slot => ({
  slot, order: ${order}, render(props) {
    const [open, setOpen] = React.useState(false);
    return React.createElement("div", { "data-access-part": slot, "data-label": "${label}" },
      React.createElement("button", { type: "button", onClick: () => setOpen(!open) }, slot + " summary ${label}"),
      open && React.createElement("output", null, JSON.stringify(props)));
  }
})) });`;
}

export async function checkAccessParts({ page, dataDir }) {
	const server = await createTomeServer({
		dataDir: join(dataDir, "owner-access"),
		port: 0,
		useLock: false,
		webDistDir,
		phone: { origin: "https://localhost", port: 0, sharing: true },
	});
	const model = fauxProvider({ provider: "access-parts", models: [{ id: "fixture", name: "Local fixture" }] });
	server.auth.models.setProvider(model.provider);
	await server.db.updateSettings({
		onboardingCompleted: true,
		defaultProvider: "access-parts",
		defaultModel: "fixture",
	});
	const visit = (path) => visitPage(page, server.url + path);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const parts = (slot) => page.locator(`[data-access-part="${slot}"]`);
	const snapshot = async (slot) => JSON.parse(await parts(slot).first().locator("output").textContent());
	try {
		await visit("/settings/extensions");
		const { install } = workspaceModules(page);
		for (const [label, order] of [
			["A", 0],
			["B", -2],
		])
			await install(`access-${label.toLowerCase()}`, controls(label, order));
		await visit("/settings/devices");
		await button("Get pairing code").waitFor();
		await button("DeviceAccess summary B").waitFor();
		assert.deepEqual(await parts("DeviceAccess").evaluateAll((rows) => rows.map((row) => row.dataset.label)), [
			"B",
			"A",
		]);
		await button("DeviceAccess summary B").click();
		assert.deepEqual(await snapshot("DeviceAccess"), {
			connected: true,
			pairing: false,
			pairedDevices: 0,
			pendingDevices: 0,
			guestAccess: true,
		});
		await button("Get pairing code").click();
		await button("Cancel code").waitFor();
		await page.waitForFunction(() =>
			document.querySelector('[data-access-part="DeviceAccess"] output')?.textContent?.includes('"pairing":true'),
		);
		assert.deepEqual(await snapshot("DeviceAccess"), {
			connected: true,
			pairing: true,
			pairedDevices: 0,
			pendingDevices: 0,
			guestAccess: true,
		});
		assert.equal(await page.getByRole("img", { name: "Phone sign-in address" }).count(), 1);
		await button("Cancel code").click();
		await button("Get pairing code").waitFor();
		const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
		await visit(`/channel/${chat.id}`);
		await button("Share").click();
		const dialog = page.getByRole("dialog", { name: "Share", exact: true });
		await dialog.getByText("Only you have access.", { exact: true }).waitFor();
		await button("Share summary B").waitFor();
		assert.deepEqual(await parts("Share").evaluateAll((rows) => rows.map((row) => row.dataset.label)), ["B", "A"]);
		await button("Share summary B").click();
		assert.deepEqual(await snapshot("Share"), { channelId: chat.id, memberCount: 0, onlineCount: 0 });
		await dialog.getByRole("button", { name: "Invite people", exact: true }).click();
		await dialog.getByLabel("Guest name").fill("Local reviewer");
		await dialog.getByRole("button", { name: "Create link", exact: true }).click();
		await dialog.getByLabel("Invitation link").waitFor();
		await page.waitForFunction(() =>
			document.querySelector('[data-access-part="Share"] output')?.textContent?.includes('"memberCount":1'),
		);
		assert.deepEqual(await snapshot("Share"), { channelId: chat.id, memberCount: 1, onlineCount: 0 });
		const manager = await page.context().newPage();
		try {
			await visitPage(manager, `${server.url}/settings/extensions`);
			await manager.getByRole("checkbox", { name: "Enable access-a.mjs" }).uncheck();
			await button("Share summary A").waitFor({ state: "detached" });
			assert.deepEqual(await parts("Share").evaluateAll((rows) => rows.map((row) => row.dataset.label)), ["B"]);
			assert.deepEqual(await snapshot("Share"), { channelId: chat.id, memberCount: 1, onlineCount: 0 });
			await dialog.getByRole("button", { name: "Permissions for Local reviewer" }).click();
			await dialog.getByRole("button", { name: "Remove Local reviewer", exact: true }).click();
			await page.waitForFunction(() =>
				document.querySelector('[data-access-part="Share"] output')?.textContent?.includes('"memberCount":0'),
			);
			await collectPage(manager);
		} finally {
			await manager.close();
		}
		await page.evaluate(() => {
			const meta = document.createElement("meta");
			meta.name = "tome-device";
			document.head.append(meta);
		});
		await dialog.getByRole("button", { name: "Invite people", exact: true }).click();
		await button("Share summary B").waitFor({ state: "detached" });
		assert.equal(await dialog.getByRole("button", { name: "Open discussion", exact: true }).count(), 1);
		await page.evaluate(() => document.querySelector('meta[name="tome-device"]').remove());
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await visit("/settings/devices");
		await button("DeviceAccess summary B").waitFor();
		assert.equal(await button("DeviceAccess summary A").count(), 0);
		await page.setViewportSize({ width: 390, height: 810 });
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	} finally {
		await server.close();
	}
}
