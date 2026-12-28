import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

const worksheet = [
	"```tome-ui",
	'<panel title="Service worksheet">',
	'<number id="hours" label="Hours" value="8" min="0" max="168" step="0.5"/>',
	'<number id="rate" label="Hourly rate" value="20" step="0.1"/>',
	'<stat label="Work cost" value="hours*rate" format="USD"/>',
	'<table label="Plan comparison" rowlabel="Plan" columns="Monthly|Annual|Tax|After tax">',
	'<tr label="Standard"><cell value="hours*rate" format="USD"/><cell value="hours*rate*12" format="USD"/><cell value="0.1" format="percent"/><cell value="hours*rate*1.1" format="USD"/></tr>',
	'<tr label="With support"><cell value="hours*rate+10" format="USD"/><cell value="(hours*rate+10)*12" format="USD"/><cell value="0.1" format="percent"/><cell value="(hours*rate+10)*1.1" format="USD"/></tr>',
	"</table>",
	"</panel>",
	"```",
	"",
	"Change hours or hourly rate to compare the two plans. Your entries only change this worksheet. ".repeat(14),
].join("\n");

export async function checkInteractiveWorksheet({ page, server }) {
	const model = fauxProvider({
		provider: "worksheet",
		models: [{ id: "estimate", name: "Estimate" }],
		tokenSize: { min: 16, max: 16 },
		tokensPerSecond: 80,
	});
	server.auth.models.setProvider(model.provider);
	const chat = await server.runtime.createChannel({
		agentId: "agent-tome",
		provider: "worksheet",
		modelId: "estimate",
	});
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
	model.setResponses([fauxAssistantMessage(worksheet)]);
	await server.runtime.sendMessage(chat.id, { content: "Compare the service plans." });
	const panel = page.getByRole("group", { name: "Service worksheet", exact: true });
	const hours = panel.getByRole("spinbutton", { name: "Hours", exact: true });
	const rate = panel.getByRole("spinbutton", { name: "Hourly rate", exact: true });
	await hours.waitFor();
	assert.equal(await server.runtime.isChannelRunning(chat.id), true, "numeric inputs must appear before completion");
	await hours.fill("10.5");
	const table = panel.getByRole("table", { name: "Plan comparison", exact: true });
	const standard = table.getByRole("row", { name: /^Standard / });
	await standard.getByRole("cell", { name: "$210.00", exact: true }).waitFor();
	assert.equal(await server.runtime.isChannelRunning(chat.id), true, "comparison cells must update mid-stream");
	assert.equal(await table.getByRole("columnheader").count(), 5);
	assert.equal(await table.getByRole("rowheader", { name: "Standard", exact: true }).count(), 1);
	await hours.fill("");
	await panel.getByText("Enter a number to update.", { exact: true }).waitFor();
	await standard.getByRole("cell", { name: "$210.00", exact: true }).waitFor();
	await page.getByRole("button", { name: "Copy reply", exact: true }).waitFor();
	assert.equal(await hours.inputValue(), "", "finalization must preserve an intentionally empty edit");
	assert.equal(
		await hours.evaluate((input) => input === document.activeElement),
		true,
		"finalization must preserve numeric focus",
	);
	await page.keyboard.type("12.5");
	await standard.getByRole("cell", { name: "$250.00", exact: true }).waitFor();
	await hours.press("ArrowUp");
	assert.equal(await hours.inputValue(), "13");
	await standard.getByRole("cell", { name: "$260.00", exact: true }).waitFor();
	await hours.fill("200");
	assert.equal(await hours.getAttribute("aria-invalid"), "true");
	assert.ok(await hours.getAttribute("aria-describedby"), "invalid edits need an accessible explanation");
	await standard.getByRole("cell", { name: "$260.00", exact: true }).waitFor();
	await hours.fill("13");
	await rate.fill("25");
	await standard.getByRole("cell", { name: "$325.00", exact: true }).waitFor();
	await rate.fill("0.001");
	assert.equal(
		await rate.getAttribute("aria-invalid"),
		"true",
		"native decimal step validity must remain authoritative even with distant bounds",
	);
	await standard.getByRole("cell", { name: "$325.00", exact: true }).waitFor();
	await rate.fill("25");
	assert.equal(model.state.callCount, 1, "worksheet edits must not start another agent call");
	await panel.getByRole("button", { name: "Reset values" }).click();
	assert.equal(await hours.inputValue(), "8");
	assert.equal(await rate.inputValue(), "20");
	await standard.getByRole("cell", { name: "$160.00", exact: true }).waitFor();
	await hours.fill("");
	await panel.getByRole("button", { name: "Reset values" }).click();
	assert.equal(await hours.inputValue(), "8", "Reset must also clear a raw empty edit with no numeric change");
	for (const width of [320, 390, 768, 1024]) {
		await page.setViewportSize({ width, height: 830 });
		await page.evaluate(() => document.fonts.ready);
		assert.ok(
			await panel.evaluate(
				(node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth,
			),
			`worksheet overflow at ${width}`,
		);
		const scroller = panel.locator(".answer-table-scroll");
		const right = panel.getByRole("button", { name: "Scroll table right", exact: true });
		const wide = await scroller.evaluate((node) => node.scrollWidth > node.clientWidth);
		await right.waitFor({ state: wide ? "visible" : "hidden" });
		assert.equal(
			await scroller.getAttribute("tabindex"),
			wide ? "0" : null,
			"Only overflowing tables need a keyboard stop",
		);
		if (width === 320) {
			await scroller.focus();
			assert.equal(await scroller.evaluate((node) => node === document.activeElement), true);
			await page.keyboard.press("ArrowRight");
			await page.waitForFunction(() => document.activeElement?.scrollLeft > 0, undefined, { timeout: 3000 });
			await scroller.evaluate((node) => {
				node.scrollLeft = 0;
			});
			assert.ok(
				await scroller.evaluate((node) => node.scrollWidth > node.clientWidth),
				"wide comparisons should scroll inside the answer",
			);
			await right.focus();
			await right.press("Enter");
			assert.ok(
				await scroller.evaluate((node) => node.scrollLeft > 0),
				"keyboard users can reveal more comparison columns",
			);
			await panel.getByRole("button", { name: "Scroll table left", exact: true }).click();
		}
	}
	await page.setViewportSize({ width: 390, height: 830 });
	await panel.getByRole("button", { name: "Scroll table right", exact: true }).waitFor();
	await page.evaluate(async () => {
		document.documentElement.style.fontSize = "200%";
		await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
	});
	assert.ok(
		await panel.evaluate((node) => node.scrollWidth <= node.clientWidth),
		"worksheet must contain 200% text without page overflow",
	);
	assert.ok(
		await hours.evaluate((input) => input.getBoundingClientRect().height >= 44),
		"numeric targets must remain usable with enlarged text",
	);
	await page.evaluate(async () => {
		document.documentElement.style.fontSize = "100%";
		await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
	});
	await page.emulateMedia({ colorScheme: "dark" });
	await hours.focus();
	assert.ok(
		await hours.evaluate((input) => getComputedStyle(input).outlineStyle !== "none"),
		"keyboard focus must remain visible",
	);
	await page.emulateMedia({ forcedColors: "active" });
	assert.equal(await hours.isVisible(), true);
	await page.emulateMedia({ colorScheme: "light", forcedColors: "none" });
	await visitPage(page);
	await hours.waitFor();
	assert.equal(await hours.inputValue(), "8", "local edits must not modify saved reply defaults");
	const requests = [];
	page.on("request", (request) => {
		if (request.url().includes("invalid.invalid")) requests.push(request.url());
	});
	model.setResponses([
		fauxAssistantMessage(
			'```tome-ui\n<panel title="Unsafe worksheet"><number id="n" label="Unsafe" onchange="fetch(1)"/><table label="Unsafe" columns="A"><tr label="X"><cell value="window.location"/></tr></table><script src="https://invalid.invalid/script"/></panel>\n```',
		),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Show another worksheet." });
	await page.locator(".answer-source").filter({ hasText: "Unsafe worksheet" }).waitFor();
	assert.equal(await page.getByRole("group", { name: "Unsafe worksheet", exact: true }).count(), 0);
	assert.deepEqual(requests, []);
}
