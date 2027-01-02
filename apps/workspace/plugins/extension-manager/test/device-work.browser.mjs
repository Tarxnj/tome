import { strict as assert } from "node:assert";
import { contentText, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { clickToReload, expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkProjectContribution({ page, server }) {
	const project = await server.db.createProject({ name: "Studio", projectMachine: "" });
	const chat = await server.runtime.createChannel({ agentId: project.id, opening: "Test the heading" });
	const url = `${server.url}/channel/${chat.id}`;
	const input = page.getByLabel("Message", { exact: true });
	const heading = page.getByText("Studio only", { exact: true });
	const opened = () => page.evaluate(() => localStorage.getItem("studio-loaded"));
	const publish = (body) =>
		server.runtime.reloadExtensions([
			{
				name: "studio",
				workspace: {
					apiVersion: 1,
					projectId: project.id,
					source: `localStorage.setItem("studio-loaded", "yes"); export default ({React}) => (${body});`,
				},
			},
		]);
	publish('{ AbovePrompt: () => "Studio only" }');
	await visitPage(page, `${server.url}/`);
	await input.waitFor();
	assert.equal(await opened(), null);
	await visitPage(page, url);
	await heading.waitFor();
	assert.equal(await opened(), "yes");
	await input.fill("Draft during a failed update");
	const failure = (phase) =>
		page.waitForResponse(
			(response) => {
				const req = response.request();
				if (!req.url().endsWith("/api/host-modules/workspace") || !response.ok()) return false;
				const report = req.postDataJSON();
				return report.name === "studio" && report.state === "failed" && report.phase === phase;
			},
			{ timeout: 10000 },
		);
	const invalid = failure("contract");
	publish('{ AbovePrompt: "invalid component" }');
	await page.getByRole("alert").filter({ hasText: "Could not load controls from studio" }).waitFor();
	assert.equal(await input.inputValue(), "Draft during a failed update");
	await invalid;
	const broken = failure("render");
	publish('{ TitleBar() { throw new Error("Heading failed") } }');
	await page.getByRole("alert").filter({ hasText: "Heading failed" }).waitFor();
	assert.ok(!(await broken).request().postData().includes("Heading failed"));
	publish('{ AbovePrompt: () => React.createElement("strong", null, "Studio repaired") }');
	await page.getByText("Studio repaired", { exact: true }).waitFor();
	assert.equal(await input.inputValue(), "Draft during a failed update");
	publish('{ TitleBar() { throw new Error("Another failure") } }');
	await page.getByRole("alert").filter({ hasText: "Another failure" }).waitFor();
	await clickToReload(page, page.getByRole("button", { name: "Use standard workspace" }));
	await input.waitFor();
	await visitPage(page, `${server.url}/settings/extensions`);
	const toggle = page.getByRole("switch", { name: "Enable studio", exact: true });
	assert.equal(await toggle.isChecked(), false);
}

export async function checkLiveWorkspace(page, host) {
	const draft = page.getByLabel("Message", { exact: true });
	const pending = await draft.inputValue();
	const text = (label) => page.getByText(label, { exact: true });
	const status = (label) => ({
		name: "status-strip",
		workspace: {
			apiVersion: 1,
			source: `export default ({ React }) => ({
			  TitleBar: ({children}) => React.createElement("div", null, children, React.createElement("small", null, "${label}"))
			})`,
		},
	});
	host.runtime.reloadExtensions([status("First status")]);
	await text("First status").waitFor();
	host.runtime.reloadExtensions([status("Revised status")]);
	await text("Revised status").waitFor();
	assert.equal(await text("First status").count(), 0);
	host.runtime.reloadExtensions([]);
	await text("Revised status").waitFor({ state: "detached" });
	assert.equal(await draft.inputValue(), pending);
}

export async function checkLivePluginRepair({ page, server, faux }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const access = await page.request.post(`${server.url}/api/channels/${chat.id}/device-work`, {
		headers: { "x-tome-token": server.token },
		data: { action: "grant" },
	});
	assert.ok(access.ok());
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const input = page.getByLabel("Message", { exact: true });
	await input.fill("Keep this unsent message");
	const reports = [];
	page.on("request", (req) => {
		if (req.url().endsWith("/api/host-modules/workspace")) reports.push(req.postDataJSON());
	});
	const invoke = (id, name, args) =>
		fauxAssistantMessage([fauxToolCall(name, args, { id })], { stopReason: "toolUse" });
	const results = [];
	function capture(context) {
		const last = context.messages.findLast(
			(m) => m.role === "toolResult" && ["manage_plugin", "inspect_tome"].includes(m.toolName),
		);
		const value = contentText(last?.content ?? []);
		results.push(value);
		return value.startsWith("{") ? JSON.parse(value) : {};
	}
	let moduleId;
	faux.setResponses([
		invoke("draft", "manage_plugin", {
			action: "create",
			plugin: "day-label",
			workspace: {
				source: 'export default () => ({ AbovePrompt(){throw new TypeError("do not report the draft")}})',
			},
		}),
		(context) => {
			moduleId = capture(context).moduleId;
			return invoke("read", "inspect_tome", { plugin: moduleId });
		},
		(context) => {
			capture(context);
			return invoke("fix", "manage_plugin", {
				action: "update",
				plugin: moduleId,
				workspace: {
					source: "export default ({React}) => ({ AbovePrompt:()=> <b>Day label restored</b> })",
				},
			});
		},
		(context) => {
			capture(context);
			return invoke("verify", "inspect_tome", { plugin: moduleId });
		},
		(context) => {
			capture(context);
			return fauxAssistantMessage("Repair finished.");
		},
	]);
	await server.runtime.sendMessage(chat.id, { content: "Make a day label and fix any rendering errors." });
	await page.getByText("Repair finished.", { exact: true }).waitFor();
	assert.equal(results.length, 4);
	const [created, broken, repaired, checked] = results.map((text) => JSON.parse(text));
	assert.equal(created.state, "applied");
	assert.equal(broken.workspaceCheck?.phase, "render", JSON.stringify(reports));
	assert.equal(broken.workspaceCheck.kind, "TypeError");
	assert.doesNotMatch(JSON.stringify(reports), /do not report|Keep this unsent/);
	assert.equal(repaired.state, "applied");
	assert.notEqual(repaired.revision, created.revision);
	assert.equal(checked.workspaceCheck?.state, "loaded");
	await page.getByText("Day label restored", { exact: true }).waitFor();
	assert.equal(await input.inputValue(), "Keep this unsent message");
}

export async function checkDeviceWork({ page, server, faux }) {
	const author = await server.db.createProfile({ name: "Panel author", enabledTools: ["read", "bash"] });
	const chat = await server.runtime.createChannel({ agentId: author.id });
	const url = `${server.url}/channel/${chat.id}`;
	const source = `const label: string = "Morning brief";
export default {
  name: "morning-brief",
  documentation: "A short summary to start your day.",
  workspace: {
    apiVersion: 1,
    source: 'export default ({React}) => ({AbovePrompt: () => React.createElement("strong", null, "Your morning agenda")})'
  },
  ui: {
    id: "morning-brief", name: label,
    views: ["panel"],
    html: "<h2>Today’s priorities</h2>"
  }
};`;
	const button = (name) => page.getByRole("button", { name, exact: true });
	const access = `${server.url}/api/channels/${chat.id}/device-work`;
	const failCheck = () =>
		page.route(access, (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
	const location = button("Work location, This computer");
	const dialog = page.getByRole("dialog", { name: "Work location" });
	const error = dialog.getByRole("alert").filter({ hasText: "Couldn’t check device access." });
	await failCheck();
	await visitPage(page, url);
	await location.click();
	await error.waitFor();
	assert.equal(await button("Allow access").count(), 0);
	await page.unroute(access);
	await button("Try again").click();
	await button("Allow access").click();
	await button("Revoke access").waitFor();
	await page.keyboard.press("Escape");
	await visitPage(page);
	await page.locator('button[aria-description="Work on this device is allowed"]').waitFor();
	const resume = Promise.withResolvers();
	faux.setResponses([
		fauxAssistantMessage(
			[fauxToolCall("manage_plugin", { action: "disable", plugin: "preview" }, { id: "disable" })],
			{ stopReason: "toolUse" },
		),
		async () => {
			await resume.promise;
			return fauxAssistantMessage(
				[fauxToolCall("manage_plugin", { action: "create", plugin: "morning-brief", source }, { id: "draft" })],
				{ stopReason: "toolUse" },
			);
		},
		fauxAssistantMessage(
			[
				fauxToolCall(
					"manage_plugin",
					{ action: "create", plugin: "afternoon", source: 'export default {name:"another"}' },
					{ id: "bad-name" },
				),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("I added your morning brief panel."),
	]);
	const input = page.getByLabel("Message", { exact: true });
	try {
		await failCheck();
		await input.fill("Disable Preview and add a morning brief panel with my agenda above the message box.");
		await input.press("Enter");
		await location.click();
		await error.waitFor();
		assert.ok(await button("Revoke access").isEnabled());
		await page.unroute(access);
		await button("Try again").click();
		await dialog.getByText("Disable preview", { exact: true }).waitFor();
		assert.equal(await error.count(), 0);
		await dialog.getByText("Waiting for agents to finish", { exact: true }).waitFor();
		const cancel = button("Cancel change");
		assert.equal(await cancel.getAttribute("aria-description"), "preview");
		await expectActionFailure(page, cancel, access, "Cancellation unavailable");
		await cancel.click();
		await dialog.getByText("Cancelled", { exact: true }).waitFor();
		assert.equal(await cancel.count(), 0);
		assert.equal(await dialog.getByRole("alert").count(), 0);
		await page.keyboard.press("Escape");
		await input.fill("Keep this draft during the update");
	} finally {
		resume.resolve();
	}
	await page.getByText("I added your morning brief panel.", { exact: true }).waitFor();
	const agenda = page.getByText("Your morning agenda", { exact: true });
	await agenda.waitFor();
	assert.equal(await input.inputValue(), "Keep this draft during the update");
	await location.click();
	await dialog.getByText("Applied", { exact: true }).waitFor();
	assert.equal(await dialog.getByText("Cancelled", { exact: true }).count(), 1);
	assert.equal(await dialog.getByText("Install morning-brief").count(), 1);
	await dialog
		.getByText("Export one extension whose name exactly matches the requested plugin name.", { exact: true })
		.waitFor();
	await button("Revoke access").click();
	await button("Allow access").waitFor();
	await page.keyboard.press("Escape");
	await visitPage(page, `${server.url}/settings/extensions`);
	assert.equal(await agenda.count(), 0);
	const toggle = page.getByRole("switch", { name: "Enable morning-brief", exact: true });
	await toggle.uncheck();
	await visitPage(page, url);
	await input.waitFor();
	assert.equal(await agenda.count(), 0);
	await visitPage(page, `${server.url}/panels/host/morning-brief`);
	await page.frameLocator('iframe[title="Morning brief panel"]').getByText("Today’s priorities").waitFor();
	await visitPage(page, `${server.url}/settings/extensions`);
	await toggle.check();
	await visitPage(page, url);
	await agenda.waitFor();
}
