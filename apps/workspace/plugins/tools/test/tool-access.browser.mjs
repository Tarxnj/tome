import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import assert from "node:assert/strict";
import {
	collectPage,
	createTestHost,
	webDistDir,
	expectActionFailure,
	visitPage,
} from "../../../test/browser/browser-host.mjs";

export async function checkShellPermissions({ page, server }) {
	await page.route("**/api/bootstrap", async (route) => {
		const response = await route.fetch();
		const json = await response.json();
		json.shellTools = ["bash", "powershell", "preview_app"];
		await route.fulfill({ response, json });
	});
	await visitPage(page, `${server.url}/agent`);
	await page.getByRole("button", { name: "Manage tools" }).click();
	const dialog = page.getByRole("dialog", { name: "Tool access" });
	const search = dialog.getByLabel("Find a tool");
	const warning = dialog.getByText("Commands can read and change files even when file tools are off.");
	const bash = dialog.getByRole("switch", { name: "Run commands", exact: true });
	const powershell = dialog.getByRole("switch", { name: "Run PowerShell", exact: true });
	await powershell.waitFor();
	const viewport = page.viewportSize();
	await page.setViewportSize({ width: 320, height: 760 });
	const preview = dialog.getByText("Run apps in Live Preview", { exact: true });
	assert.ok(await preview.evaluate((node) => node.clientWidth >= node.scrollWidth), "Clipped tool label");
	await page.setViewportSize(viewport);
	assert.equal(await warning.count(), 1);
	const description = await warning.getAttribute("id");
	assert.ok(description);
	for (const control of [bash, powershell]) {
		assert.equal(await control.getAttribute("aria-describedby"), description);
	}
	for (const term of ["bash", "powershell"]) {
		await search.fill(term);
		await warning.waitFor();
		assert.equal(await dialog.getByRole("switch").count(), 1);
	}
	await search.fill("read files");
	await dialog.getByRole("switch", { name: "Read files", exact: true }).waitFor();
	assert.equal(await warning.count(), 0);
	await collectPage(page);
}

export async function checkToolAccess(page, server, model) {
	const agentId = "agent-tome";
	const name = "custom_total";
	assert.ok(await server.runtime.importSavedTool({ name, agentId, description: "Total the rows", code: "return 8" }));
	const { id } = await server.runtime.createChannel({ agentId });
	await visitPage(page, `${server.url}/channel/${id}`);
	const input = page.getByLabel("Message", { exact: true });
	await input.fill("/tools");
	await input.press("Enter");
	const dialog = page.getByRole("dialog", { name: "Tool access" });
	await dialog.getByLabel("Find a tool").fill(name);
	const permission = dialog.getByRole("switch");
	await permission.click();
	const save = dialog.getByRole("button", { name: "Save tools" });
	const path = `${server.url}/api/agents/${agentId}/tools`;
	await expectActionFailure(page, save, path, "Could not change access.");
	await dialog.getByText("View definition").click();
	const remove = dialog.getByRole("button", { name: "Remove tool" });
	page.once("dialog", (question) => question.accept());
	await expectActionFailure(page, remove, `${path}/${name}`, "Tool still in use.");
	assert.ok(server.runtime.savedTools.some((tool) => tool.name === name));
	page.once("dialog", (question) => question.accept());
	await remove.click();
	await remove.waitFor({ state: "detached" });
	assert.ok(!server.runtime.savedTools.some((tool) => tool.name === name));
	assert.ok(await save.isDisabled(), "A removed tool should not leave pending permission changes");
	assert.equal(await dialog.getByRole("alert").count(), 0, "Old save errors must clear with the removed tool");
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "hidden" });

	const project = await server.db.createProject({ name: "Folders", enabledTools: ["ls"] });
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	model.setResponses([
		fauxAssistantMessage([
			fauxToolCall("ls", {}, { id: "first-list" }),
			fauxToolCall("ls", { path: "." }, { id: "next-list" }),
		]),
		fauxAssistantMessage("I checked the project."),
	]);
	await input.fill("What files are here?");
	await input.press("Enter");
	await page.getByText("I checked the project.", { exact: true }).waitFor();
	const summary = page.locator("details.tool-line > summary").first();
	await summary.filter({ hasText: /2 directory listings/ }).waitFor();
	assert.match(await summary.innerText(), /2 directory listings/);
	const group = summary.locator("..");
	if ((await group.getAttribute("open")) === null) await summary.click();
	const steps = group.getByText("Listed directory", { exact: true });
	await steps.last().waitFor();
	assert.equal(await steps.count(), 2);
	await summary.click();
	await steps.first().waitFor({ state: "hidden" });
}

export async function checkPreviewAccess(browser) {
	for (const disabled of ["computer", "preview"]) {
		const fixture = await createTestHost({ webDistDir, disabledApps: [disabled] });
		const server = fixture.host;
		const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
		page.setDefaultTimeout(4000);
		try {
			const provider = fauxProvider();
			server.auth.models.setProvider(provider.provider);
			const model = provider.getModel();
			await server.db.updateSettings({
				defaultProvider: model.provider,
				defaultModel: model.id,
				onboardingCompleted: true,
			});
			const agentId = "agent-tome";
			const agent = await server.db.getAgent(agentId);
			assert.ok(!(await server.runtime.availableTools(agent, false, true)).includes("preview_app"), disabled);
			const chat = await server.runtime.createChannel({ agentId });
			await fixture.open(page, `/channel/${chat.id}`);
			const input = page.getByLabel("Message", { exact: true });
			await input.fill("/tools");
			await input.press("Enter");
			const dialog = page.getByRole("dialog", { name: "Tool access" });
			const search = dialog.getByLabel("Find a tool");
			await search.fill("preview_app");
			assert.equal(await dialog.getByRole("switch").count(), 0);
			await search.fill("bash");
			await dialog.getByRole("switch").first().waitFor();
			await collectPage(page);
		} finally {
			await page.close();
			await fixture.dispose();
		}
	}
}
