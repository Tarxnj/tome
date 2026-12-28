import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkProjectAppearance({ page, server, faux }) {
	const project = await server.db.createProject({ name: "Design review", projectMachine: "" });
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const button = (name) => page.getByRole("button", { name, exact: true });
	const projectSettings = page.getByRole("group", { name: "Project workspace" });
	const field = (name) => projectSettings.getByRole("combobox", { name, exact: true });
	const saveLayout = async (name) => {
		await page.getByLabel("Layout name").fill(name);
		await button("Save layout").click();
	};
	await visitPage(page, `${server.url}/settings/layout`);
	await button("Pin Projects").click();
	await saveLayout("Review");
	await button("Move Chat files up").click();
	await button("Move Chat files up").click();
	await button("Move Projects up").click();
	await saveLayout("Reordered");
	await button("Move Projects down").click();
	await button("Pin Agent settings").click();
	await saveLayout("Longer");
	await button("Apply Review").click();
	await field("Project").selectOption(project.id);
	await field("Saved layout").selectOption("Review");
	const initialPins = ["chats", "activity", "files", "projects"];
	const appliedPins = ["files", "chats", "activity", "projects"];
	const devicePins = () => page.evaluate(() => JSON.parse(localStorage.getItem("tome.layout")).current.pinned);
	assert.deepEqual(await devicePins(), initialPins);
	faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall(
					"codemode",
					{ code: 'return await tools.propose_appearance({font:"Serif",pinFirst:["files","chats"]})' },
					{ id: "project-appearance" },
				),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Review this appearance."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Suggest a serif font and put Files first." });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.getByText("Review this appearance.", { exact: true }).waitFor();
	const card = page.getByRole("region", { name: "Appearance changes" });
	const undo = card.getByRole("button", { name: "Undo", exact: true });
	const checkFont = (font) =>
		page.waitForFunction((value) => document.documentElement.dataset.chatFont === value, font);
	const checkPins = (pins) =>
		page.waitForFunction(
			({ id, pins }) =>
				JSON.stringify(JSON.parse(localStorage.getItem(`tome.project.view.${id}`)).adjustments?.pinned) ===
				JSON.stringify(pins),
			{ id: project.id, pins },
		);
	const apply = async () => {
		await card.getByRole("button", { name: "Preview changes", exact: true }).click();
		await button("Keep changes").click();
		await checkFont("Serif");
		await checkPins(appliedPins);
		await undo.waitFor();
	};
	const chooseLayout = async (name) => {
		await button("Settings").click();
		await button("Layout").click();
		await field("Saved layout").selectOption(name);
		await button("Close settings").click();
	};
	await checkFont("Sans");
	await apply();
	await button("Settings").click();
	await button("Layout").click();
	await field("Open beside chat").selectOption("files");
	await button("Close settings").click();
	await undo.waitFor();
	await undo.click();
	await checkFont("Sans");
	await checkPins(initialPins);
	assert.equal(
		await page.evaluate((id) => JSON.parse(localStorage.getItem(`tome.project.view.${id}`)).panel, project.id),
		"files",
		"Undo must preserve a newer project opening panel",
	);
	assert.deepEqual(await devicePins(), initialPins);
	await apply();
	await chooseLayout("Reordered");
	await card.getByText("Active on this device", { exact: true }).waitFor();
	assert.equal(await undo.count(), 0, "Undo must preserve a newer order after the proposed first pins");
	await checkFont("Serif");
	await chooseLayout("Review");
	await apply();
	await chooseLayout("Longer");
	await card.getByText("Active on this device", { exact: true }).waitFor();
	assert.equal(await undo.count(), 0, "Undo must preserve a newer number of pinned destinations");
	await checkFont("Serif");
	assert.deepEqual(await devicePins(), initialPins);
}
