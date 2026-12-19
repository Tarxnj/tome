import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxProvider, fauxToolCall, fauxAssistantMessage } from "@tome/ai";
import { createTestHost, collectPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkLivePreview(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 1350, height: 840 } });
	page.setDefaultTimeout(7500);
	try {
		const model = fauxProvider({ provider: "draft-test", models: [{ id: "model", name: "Draft test" }] });
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "draft-test", defaultModel: "model" });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const request = Promise.withResolvers();
		const release = Promise.withResolvers();
		const previewRoute = `**/api/channels/${chat.id}/preview`;
		await page.route(
			previewRoute,
			async (route) => {
				const original = await route.fetch();
				request.resolve();
				await release.promise;
				await route.fulfill({ response: original });
			},
			{ times: 1 },
		);
		await fixture.open(page, `/channel/${chat.id}`);
		await page.getByLabel("Message", { exact: true }).waitFor();
		const button = (name) => page.getByRole("button", { name, exact: true });
		const pane = page.getByRole("region", { name: "Live preview" });
		const frame = pane.frameLocator("iframe");
		const generate = async (title) => {
			const fragment =
				"<h1>" +
				title +
				"</h1><button>Next</button><script>const next=document.querySelector('button');next.onclick=()=>document.querySelector('h1').textContent='Clicked';next.textContent='Next (ready)'</script>";
			const content =
				title === "First"
					? `<!doctype html><html lang="en"><head><style>
						html[lang=en] body[data-finish=gold] .silver { display: none }
					</style></head><body data-finish="gold">${fragment}<span class="silver">Silver finish</span></body></html>`
					: fragment;
			model.setResponses([
				fauxAssistantMessage([fauxToolCall("write", { path: "report.html", content }, { id: `save-${title}` })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage(`Saved ${title}`),
			]);
			await host.runtime.sendMessage(chat.id, { content: `Build ${title}` });
			await page.getByText(`Saved ${title}`, { exact: true }).first().waitFor();
		};
		const timeout = setTimeout(() => request.reject(new Error("No initial preview response")), 7500);
		try {
			await request.promise;
			await generate("First");
		} finally {
			clearTimeout(timeout);
			release.resolve();
		}
		await frame.getByText("First").waitFor();
		const oldFinish = frame.getByText("Silver finish", { exact: true });
		assert.equal(await oldFinish.count(), 1);
		assert.equal(
			await oldFinish.isVisible(),
			false,
			"The saved page selects the gold finish through its root styles",
		);
		assert.equal(await pane.locator("iframe").getAttribute("sandbox"), "");
		await frame.getByText("Next").click();
		await frame.getByText("First").waitFor();
		await button("Run interactive preview").click();
		const next = frame.getByRole("button", { name: "Next (ready)", exact: true });
		// A new sandbox can paint before Chromium routes pointer events into the frame.
		await next.hover();
		assert.equal(await oldFinish.isVisible(), false, "Interactive preview keeps the same finish");
		if (!(await next.evaluate((element) => element.matches(":hover")))) await next.hover();
		await next.click();
		await frame.getByText("Clicked").waitFor();
		// A live update already carries the revision. A failed metadata refresh must not freeze the first draft.
		const offline = (route) => route.fulfill({ status: 503, json: { error: "Preview status unavailable" } });
		await page.route(previewRoute, offline);
		await generate("Second");
		await frame.getByText("Second").waitFor();
		await page.unroute(previewRoute, offline);
		assert.equal(await pane.locator("iframe").getAttribute("sandbox"), "");
		assert.ok((await page.locator("header").first().boundingBox()).y >= 0);
		assert.equal(await button("Run as app").count(), 0);
		await page.getByText("Website options", { exact: true }).click();
		const entry = page.getByLabel("Project entry");
		await entry.fill("missing/package.json");
		await page.route(
			`${previewRoute}/app`,
			(route) => route.fulfill({ status: 400, json: { error: "Missing project entry" } }),
			{ times: 1 },
		);
		await button("Start development server").click();
		await page.getByText("Missing project entry", { exact: true }).waitFor();
		await button("Ask for a fix").click();
		const message = page.getByLabel("Message", { exact: true });
		await message.and(page.locator(":focus")).waitFor();
		assert.match(await message.inputValue(), /Missing project entry/);
		await message.fill("");
		await entry.fill("report.html");
		assert.equal(await entry.inputValue(), "report.html");
		await button("Run as app").click();
		const app = page.getByRole("region", { name: "Running app" });
		const screen = app.getByRole("button", { name: "Interact with app" });
		await screen.waitFor();
		await app.getByRole("button", { name: "Phone" }).click();
		await page.waitForFunction(
			() => document.querySelector('[aria-label="Interact with app"] img')?.naturalHeight === 844,
		);
		await app.getByRole("button", { name: "Desktop" }).click();
		await app.getByRole("button", { name: "Phone" }).waitFor();
		await app.getByRole("button", { name: "Reload" }).click();
		await screen.click();
		await screen.press("k");
		await screen.press("Enter");
		const scroll = page.waitForRequest(
			(r) => r.url().endsWith("/preview/app") && r.method() === "POST" && r.postDataJSON().action === "scroll",
		);
		await screen.hover();
		await page.mouse.wheel(0, 200);
		assert.equal((await scroll).postDataJSON().delta, 200);
		const frameUrl = (r) => r.url().includes("/preview/app?version=");
		const dropped = page.waitForResponse((r) => frameUrl(r) && r.status() === 503);
		await page.route(
			/\/preview\/app\?version=/,
			(route) => route.fulfill({ status: 503, json: { error: "Preview offline" } }),
			{ times: 1 },
		);
		await dropped;
		const resumed = await page.waitForResponse((r) => frameUrl(r) && r.status() === 200);
		assert.equal(new URL(resumed.url()).searchParams.get("version"), "-1");
		await screen.waitFor();
		await app.getByRole("button", { name: "Stop" }).click();
		await frame.getByText("Second").waitFor();
		model.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"codemode",
						{ code: 'return await tools.preview_app({entry:"report.html"})' },
						{ id: "launch-preview" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("App ready."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Run the report in preview" });
		await page.getByText("App ready.", { exact: true }).first().waitFor();
		await screen.waitFor();
		await app.getByRole("button", { name: "Stop" }).click();
		await frame.getByText("Second").waitFor();
		await button("Close preview").click();
		await button("Live draft report.html").click();
		await pane.getByRole("button", { name: "Ask for changes" }).click();
		await page.waitForFunction(() =>
			document.querySelector('textarea[aria-label="Message"]')?.value.includes("report.html"),
		);
		await button("Close preview").click();
		const column = page.locator("[data-transcript-column]");
		const atBottom = () =>
			page.waitForFunction(
				() => {
					const list = document.querySelector("[data-transcript-column]").parentElement;
					return list.scrollHeight - list.scrollTop - list.clientHeight < 2;
				},
				undefined,
				{ timeout: 2000 },
			);
		await atBottom();
		await page.setViewportSize({ width: 390, height: 470 });
		await atBottom();
		// A compact progress row can briefly replace a long message before the next paint.
		await column.evaluate((node) => {
			const list = node.parentElement;
			node.style.height = `${list.clientHeight}px`;
			node.style.overflow = "hidden";
			void list.scrollTop;
			node.style.height = "";
			node.style.overflow = "";
			node.style.paddingBottom = "240px";
		});
		await atBottom();
		await column.evaluate((node) => (node.parentElement.scrollTop = 0));
		await page.waitForFunction(
			() => document.querySelector("[data-transcript-column]").parentElement.scrollTop === 0,
		);
		await page.setViewportSize({ width: 390, height: 555 });
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		assert.equal(await column.evaluate((node) => node.parentElement.scrollTop), 0);
		await page.setViewportSize({ width: 390, height: 844 });
		await generate("Third");
		await button("Live draft report.html").waitFor();
		assert.equal(await pane.count(), 0);
		await button("Live draft report.html").click();
		await frame.getByText("Third").waitFor();
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		const agent = await host.db.getAgent("agent-tome");
		const path = "budget.xlsx";
		const bytes = Buffer.from(`PK\x03\x04${"test content".repeat(3)}`);
		await writeFile(join(agent.workspaceDir, path), bytes);
		model.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"codemode",
						{ code: `return await tools.send_file({path:${JSON.stringify(path)}})` },
						{ id: "send-copy" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Shared a copy."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Share the budget" });
		const confirmation = page.getByText("Shared a copy.", { exact: true }).first();
		await confirmation.waitFor({ state: "attached" });
		await frame.getByText("Third").waitFor();
		assert.equal(await confirmation.isVisible(), false);
		await button("Close preview").click();
		await confirmation.waitFor();
		await collectPage(page);
		await fixture.open(page, "/files");
		await button("Artifacts").click();
		const [download] = await Promise.all([page.waitForEvent("download"), button(`Download ${path}`).click()]);
		assert.deepEqual(await readFile(await download.path()), bytes);
		assert.equal(await button(`Preview ${path}`).count(), 0);
		await button("Uploads").click();
		await page.getByText("No chat files yet").waitFor();
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
