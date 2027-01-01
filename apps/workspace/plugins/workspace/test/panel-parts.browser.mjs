import assert from "node:assert/strict";
import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";
import { join } from "node:path";
import { createTomeServer, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

function controls(label) {
	return `export default function({ React, ui }) {
		const el = React.createElement;
		return { parts: [
			{ slot: "PanelActions", render({ panels, show }) {
				return el("div", { "data-panel-actions": "${label}", style: { display: "flex", flexWrap: "wrap", gap: 4 } },
					...panels.map(({ id, label }) => el(ui.Button, { key: id, type: "button",
						"data-panel-target": id, onClick: () => show(id) }, "${label}: " + label)),
					el(ui.Button, { type: "button", onClick: () => show("notes") }, "${label}: Try notes"),
					el(ui.Button, { type: "button", onClick: () => show("missing") }, "${label}: Try missing"));
			} },
			{ slot: "PanelHeader", render({ channelId, active, panels }) {
				return el("p", { "data-panel-header": "${label}", "data-panel-active": active,
					"data-panel-channel": channelId, "data-panel-options": panels.map(p => p.id).join(",") },
					"${label} panel: " + active);
			} }
		] };
	}`;
}

export async function checkPanelParts({ page, server, dataDir, faux }) {
	const project = await server.db.createProject({ name: "Drafting", projectMachine: "" });
	const chat = await server.runtime.createChannel({ agentId: project.id, opening: "Review this draft" });
	const button = (name) => page.getByRole("button", { name, exact: true });
	const { install, example } = workspaceModules(page);
	const open = (origin, channel) => visitPage(page, `${origin}/channel/${channel}/settings`);
	const pane = page.locator("[data-workspace-pane]");
	const active = async (id) => {
		await pane.locator(`[data-panel-active="${id}"]`).nth(1).waitFor();
		assert.equal(await pane.locator(`[data-panel-active="${id}"]`).count(), 2);
	};
	const fits = async () => {
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
		assert.ok(
			await pane.evaluate((node) => {
				const box = node.getBoundingClientRect();
				return box.width <= innerWidth + 1 && node.scrollWidth <= box.width + 1;
			}),
			"Contributions must not widen the pane",
		);
	};
	await visitPage(page, `${server.url}/settings/extensions`);
	await example("studio.mjs", { projectId: project.id });
	await install("zulu", controls("Z"));
	await install("alfa", controls("A"));
	await page.addInitScript(() => {
		window.addEventListener("resize", () => {
			const pane = document.querySelector("[data-workspace-pane]");
			if (innerWidth === 320 && pane) window.firstNarrowPane ??= pane.getBoundingClientRect().width;
		});
	});
	await open(server.url, chat.id);
	await pane.getByRole("button", { name: "A: Steps", exact: true }).waitFor();
	await active("settings");
	assert.deepEqual(
		await pane.locator("[data-panel-actions]").evaluateAll((nodes) => nodes.map((n) => n.dataset.panelActions)),
		["A", "Z"],
	);
	assert.deepEqual(
		await pane.locator("[data-panel-header]").evaluateAll((nodes) => nodes.map((n) => n.dataset.panelChannel)),
		[chat.id, chat.id],
	);
	const draft = page.getByPlaceholder("Write a draft…");
	await draft.fill("Keep this draft");
	await pane.getByRole("button", { name: "A: Steps", exact: true }).press("Enter");
	await active("steps");
	await pane.getByRole("region", { name: "Conversation steps", exact: true }).waitFor();
	await pane.locator(".workspace-tabs").getByRole("button", { name: "Steps", pressed: true, exact: true }).waitFor();
	await pane.getByRole("button", { name: "Z: Try missing", exact: true }).click();
	await active("steps");
	await pane.getByRole("button", { name: "Z: Notes", exact: true }).click();
	await active("notes");
	await fits();
	await button("Split workspace").click();
	await page.getByLabel("Lower panel").selectOption("steps");
	await pane.getByRole("button", { name: "A: Steps", exact: true }).click();
	await active("steps");
	assert.equal(
		await page.getByLabel("Lower panel").inputValue(),
		"notes",
		"Selecting an open view swaps it into the main pane",
	);
	await page.setViewportSize({ width: 320, height: 844 });
	await page.waitForFunction(() => window.firstNarrowPane !== undefined);
	assert.equal(
		await page.evaluate(() => window.firstNarrowPane),
		320,
		"The workspace must fit on the first phone frame",
	);
	await active("steps");
	await fits();
	await pane.getByRole("button", { name: "Z: Chat settings", exact: true }).click();
	await active("settings");
	await pane.getByRole("button", { name: "A: Steps", exact: true }).click();
	await active("steps");
	assert.equal(await draft.inputValue(), "Keep this draft");
	await button("Close steps panel").press("Enter");
	await pane.waitFor({ state: "detached" });

	const limited = await createTomeServer({
		port: 0,
		dataDir: join(dataDir, "limited-panels"),
		webDistDir,
		disabledApps: ["computer", "notes"],
	});
	try {
		limited.auth.models.setProvider(faux.provider);
		await limited.db.updateSettings({
			defaultProvider: "browser-fixture",
			defaultModel: "reasoning",
			onboardingCompleted: true,
		});
		const channel = await limited.runtime.createChannel({ agentId: "agent-tome", opening: "Check available views" });
		await visitPage(page, `${limited.url}/settings/extensions`);
		await install("alfa", controls("A"));
		await install("zulu", controls("Z"));
		await open(limited.url, channel.id);
		await active("settings");
		const options = (await pane.locator("[data-panel-header]").first().getAttribute("data-panel-options")).split(",");
		for (const id of ["activity", "files", "screen", "terminal", "preview", "notes"]) {
			assert.equal(options.includes(id), false, `${id} must stay unavailable`);
			assert.equal(await pane.locator(`[data-panel-target="${id}"]`).count(), 0);
		}
		await pane.getByRole("button", { name: "A: Try notes", exact: true }).click();
		await active("settings");
		await pane.getByRole("button", { name: "Z: Steps", exact: true }).click();
		await active("steps");
		await fits();
		await button("Close steps panel").click();
		await pane.waitFor({ state: "detached" });
	} finally {
		await limited.close();
	}
}
