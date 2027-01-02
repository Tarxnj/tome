import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { collectPage, createTestHost, webDistDir } from "../../../test/browser/browser-host.mjs";

const estimate = [
	"Try different monthly visit counts. The chart shows how the hosting bill changes.",
	"",
	"```tome-ui",
	'<panel title="Hosting estimate">',
	'<range id="traffic" label="Monthly visits" min="0" max="1000000" step="10000" value="250000"/>',
	'<choice id="plan" label="Plan" options="Starter:9|Team:29|Studio:59"/>',
	'<toggle id="annual" label="Pay annually" value="0"/>',
	'<row><stat label="Monthly cost" value="(plan + traffic * 0.00008) * (1 - annual * 0.2)" format="USD"/>',
	'<stat label="Annual cost" value="(plan + traffic * 0.00008) * (1 - annual * 0.2) * 12" format="USD"/></row>',
	'<plot label="Cost by visits" x="traffic" value="(plan + traffic * 0.00008) * (1 - annual * 0.2)" format="USD"/>',
	'<bar label="Traffic allowance" value="traffic / 1000000" max="1" format="percent"/>',
	"<text>Estimate only. Tax and storage are excluded.</text>",
	"</panel>",
	"```",
	"",
	"Annual billing saves **20%** in this example.",
].join("\n");

export async function checkInteractiveAnswer(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage();
	page.setDefaultTimeout(9000);
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	try {
		const faux = fauxProvider({
			provider: "studio",
			models: [{ id: "atlas", name: "Atlas 4", reasoning: true }],
			tokenSize: { min: 16, max: 16 },
			tokensPerSecond: 95,
		});
		host.auth.models.setProvider(faux.provider);
		await host.db.updateSettings({ defaultProvider: "studio", defaultModel: "atlas", onboardingCompleted: true });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		const path = `/channel/${chat.id}`;
		await fixture.open(page, path);
		await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
		faux.setResponses([fauxAssistantMessage(estimate)]);
		await host.runtime.sendMessage(chat.id, { content: "How does our hosting cost change as traffic grows?" });
		const panel = page.getByRole("group", { name: "Hosting estimate", exact: true });
		const slider = panel.getByRole("slider", { name: "Monthly visits" });
		await slider.waitFor();
		assert.equal(await host.runtime.isChannelRunning(chat.id), true, "control must work mid-stream");
		await slider.press("ArrowRight");
		assert.equal(await slider.inputValue(), "260000");
		await page.getByText("Annual billing saves", { exact: false }).waitFor();
		await page.getByRole("button", { name: "Copy reply", exact: true }).waitFor();
		assert.equal(await slider.inputValue(), "260000", "the saved reply must retain the live input");
		await page.keyboard.press("ArrowRight");
		assert.equal(
			await slider.inputValue(),
			"270000",
			"the same control must keep keyboard focus when the reply saves",
		);
		await page.keyboard.press("ArrowLeft");
		await panel.getByText("$29.80", { exact: true }).first().waitFor();
		await panel.getByRole("button", { name: "Team", exact: true }).click();
		await panel.getByRole("checkbox", { name: "Pay annually" }).check();
		await panel.getByText("$39.84", { exact: true }).first().waitFor();
		await panel.getByText("$478.08", { exact: true }).waitFor();
		await panel.getByRole("button", { name: "Reset values" }).click();
		assert.equal(await slider.inputValue(), "250000");
		await panel.getByText("25%", { exact: true }).waitFor();
		const plot = panel.getByRole("slider", { name: "Cost by visits", exact: true });
		assert.equal(await plot.count(), 1, "chart lets the reader explore the curve");
		await plot.press("End");
		assert.equal(await slider.inputValue(), "1000000");
		assert.equal(await plot.getAttribute("aria-valuetext"), "Monthly visits 1,000,000, $89.00");
		await plot.click({ position: { x: 3, y: 18 } });
		assert.equal(await slider.inputValue(), "0");
		await slider.press("ArrowRight");
		assert.equal(await plot.inputValue(), "10000");
		assert.equal(await plot.getAttribute("aria-valuetext"), "Monthly visits 10,000, $9.80");
		await panel.getByRole("button", { name: "Reset values" }).click();
		for (const width of [320, 390, 768, 1024]) {
			await page.setViewportSize({ width, height: 830 });
			await page.evaluate(() => document.fonts.ready);
			assert.ok(
				await panel.evaluate(
					(node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth,
				),
				String(width),
			);
		}
		await page.setViewportSize({ width: 320, height: 640 });
		const input = page.getByRole("textbox", { name: "Message", exact: true });
		const height = await input.evaluate((node) => node.closest('[data-slot="message-input"]').clientHeight);
		assert.ok(height < 125, `the prompt occupied ${height}px on a narrow phone`);
		const column = page.locator("[data-transcript-column]");
		const jump = page.getByRole("button", { name: "Jump to latest", exact: true });
		for (const fontSize of ["200%", "100%"]) {
			await page.evaluate(async (size) => {
				document.documentElement.style.fontSize = size;
				await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
			}, fontSize);
			await column.evaluate((node) => {
				node.parentElement.scrollTop = 0;
			});
			await jump.waitFor();
			const bounds = await jump.boundingBox();
			const end = await column.evaluate((node) => node.parentElement.getBoundingClientRect().bottom);
			assert.ok(bounds && bounds.y >= end - 1, `Jump to latest covers the answer at ${fontSize} text`);
			await jump.click();
			await jump.waitFor({ state: "hidden" });
			assert.ok(
				await column.evaluate((node) => {
					const scroller = node.parentElement;
					return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2;
				}),
			);
		}
		await page.getByRole("button", { name: "Message actions", exact: true }).click();
		await page.getByRole("button", { name: "Quote reply", exact: true }).click();
		assert.equal(
			await input.inputValue(),
			[
				"> Try different monthly visit counts. The chart shows how the hosting bill changes.",
				"> ",
				"> [Interactive answer]",
				"> ",
				"> Annual billing saves **20%** in this example.",
				"",
				"",
			].join("\n"),
			"Quoting keeps the prose and leaves panel markup out of the draft.",
		);
		await input.fill("");
		await slider.press("End");
		await panel.getByText("$89.00", { exact: true }).first().waitFor();
		assert.equal(faux.state.callCount, 1);
		await collectPage(page);
		await host.db.skills.upsert({
			slug: "estimate",
			title: "Estimate",
			summary: "Estimate cost",
			instructions: "Estimate cost.",
			agentIds: [],
		});
		await fixture.open(page, path);
		await slider.waitFor();
		await page.getByRole("button", { name: "Use a skill" }).waitFor();
		const effort = await page.getByRole("button", { name: /Thinking level,/ }).boundingBox();
		const send = await page.getByRole("button", { name: "Send message" }).boundingBox();
		assert.ok(effort.x + effort.width <= send.x || effort.y >= send.y + send.height, "Keep Send clear of effort");
		assert.equal(await slider.inputValue(), "250000", "local choices should not change stored history");
		const invalid =
			'```tome-ui\n<panel title="Do not mount"><text>hello</text><img src="https://invalid.invalid/leak"/></panel>\n```';
		const external = [];
		page.on("request", (req) => {
			if (req.url().includes("invalid.invalid")) external.push(req.url());
		});
		faux.setResponses([fauxAssistantMessage(invalid)]);
		await host.runtime.sendMessage(chat.id, { content: estimate });
		await page.getByText("<img src=", { exact: false }).first().waitFor();
		assert.equal(await page.getByRole("group", { name: "Do not mount" }).count(), 0);
		assert.equal(await panel.count(), 1, "a user's code sample should stay plain text");
		assert.deepEqual(external, []);
		const geometry = [
			"```tome-ui",
			'<panel title="Lever"><range id="a" label="Inclination" min="0" max="90" step="5"/>',
			'<diagram label="Arm rotation"><circle x="160" y="90" r="70" tone="muted"/><line x1="160" y1="90" x2="160+70*cos(a*pi/180)" y2="90-70*sin(a*pi/180)"/><dot x="160" y="90" r="4"/><label x="235" y="25" text="Arm"/></diagram>',
			'<stat label="Vertical distance" value="70*sin(a*pi/180)"/>',
			'<diagram label="Scaled arm"><circle x="100" y="90" r="12*a"/></diagram>',
			'<plot label="Relative speed" x="a" value="1/(90-a)"/></panel>',
			"```",
			"",
			"```tome-ui",
			'<panel title="Comparison"><row><box><range id="n" label="Price" min="1" max="2" step=".00001"/>',
			'<plot label="Revenue by price" x="n" value="n*600000000" format="USD"/></box>',
			'<bar label="Monthly costs" value="n*10000000" format="USD"/></row></panel>',
			"```",
			"",
			"```tome-ui",
			'<panel title="Free fall"><diagram label="Starting point"><dot x="160" y="20" r="5"/></diagram>',
			'<plot label="Distance fallen" x="s" axis="Seconds" min="0" max="4" value="5*s**2"/></panel>',
			"```",
			"",
			"```typescript",
			"const angle = 45;",
			"```",
		].join("\n");
		faux.setResponses([fauxAssistantMessage(geometry)]);
		await host.runtime.sendMessage(chat.id, { content: "Show the arm." });
		const arm = page.getByRole("figure", { name: "Arm rotation" });
		await arm.waitFor();
		await page.getByRole("figure", { name: "Scaled arm" }).waitFor({ timeout: 4000 });
		await page.getByText("Relative speed is undefined over this range.").waitFor({ timeout: 4000 });
		assert.equal(await arm.locator("line").getAttribute("x2"), "230");
		await page.getByRole("slider", { name: "Inclination" }).press("End");
		assert.equal(await arm.locator("line").getAttribute("y2"), "20");
		assert.equal(await arm.locator("text").textContent(), "Arm");
		await page.getByText("Scaled arm is out of range.").waitFor({ timeout: 3200 });
		await page.getByRole("slider", { name: "Inclination" }).press("Home");
		await page.getByRole("figure", { name: "Scaled arm" }).waitFor({ timeout: 3500 });
		const prices = page.getByRole("group", { name: "Comparison", exact: true });
		const revenue = prices.getByRole("slider", { name: "Revenue by price" });
		await revenue.waitFor();
		await revenue.press("ArrowRight");
		await prices.getByText("1.00001", { exact: true }).waitFor();
		assert.match(await revenue.getAttribute("aria-valuetext"), /Price 1\.00001,/);
		const bounds = await revenue.boundingBox();
		assert.ok(bounds && bounds.width >= 100, "a graph in a row must remain usable on a narrow phone");
		const fixed = page.getByRole("group", { name: "Free fall", exact: true });
		await fixed.getByRole("figure", { name: "Starting point" }).waitFor();
		await fixed.getByRole("figure", { name: "Distance fallen" }).getByText("Seconds").waitFor();
		assert.equal(await fixed.locator("input, button").count(), 0);
		assert.equal(await fixed.evaluate((element) => element.scrollWidth > element.clientWidth), false);
		const code = page.locator('[data-message] [data-streamdown="code-block"]').filter({ hasText: "const angle" });
		await code.locator("code span[style]").first().waitFor();
		await page.evaluate(() => {
			document.documentElement.style.fontSize = "200%";
		});
		const language = await code.getByText("typescript", { exact: true }).boundingBox();
		const controls = await code.locator('[data-streamdown="code-block-actions"]').boundingBox();
		assert.ok(
			language.x + language.width <= controls.x || language.y + language.height <= controls.y,
			"Code controls must leave the language readable",
		);
		assert.deepEqual(errors, []);
	} finally {
		await collectPage(page);
		await page.close();
		await fixture.dispose();
	}
}
