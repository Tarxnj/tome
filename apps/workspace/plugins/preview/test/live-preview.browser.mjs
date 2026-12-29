import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxProvider, fauxToolCall, fauxAssistantMessage } from "@tome/ai";
import { createTestHost, collectPage, swipeScreen, webDistDir } from "../../../test/browser/browser-host.mjs";

async function waitForPreviewFit(screen) {
	await screen.page().waitForFunction(
		() => {
			const image = document.querySelector('[aria-label="Interact with app"] img');
			const box = image?.parentElement?.parentElement;
			if (!box || !image?.complete) return false;
			const pad = getComputedStyle(box);
			const width = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
			const height = box.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
			return Math.abs(image.naturalWidth - width) <= 1 && Math.abs(image.naturalHeight - height) <= 1;
		},
		undefined,
		{ timeout: 4500 },
	);
}

export async function checkLivePreview(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 1350, height: 840 } });
	const timeoutMs = 7500;
	page.setDefaultTimeout(timeoutMs);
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
		let starts = 0;
		const initialStatus = Promise.withResolvers();
		const active = `${previewRoute}/app?active=1`;
		const checking = page.waitForRequest(active);
		await page.route(active, async (route) => {
			if (starts) return route.continue();
			await initialStatus.promise;
			return route.fulfill({ json: { active: false } });
		});
		await fixture.open(page, `/channel/${chat.id}`);
		await page.getByLabel("Message", { exact: true }).waitFor();
		const button = (name) => page.getByRole("button", { name, exact: true });
		const pane = page.getByRole("region", { name: "Live preview" });
		const frame = pane.frameLocator("iframe");
		const runCopy = async (name) => {
			await button("Run this copy").click();
			const target = pane.frameLocator('iframe[sandbox="allow-scripts"]').getByRole("button", { name, exact: true });
			// A new sandbox can paint before Chromium routes pointer events into the frame.
			const deadline = performance.now() + timeoutMs;
			do {
				await target.hover();
				assert.ok(performance.now() < deadline, "The interactive copy must receive pointer events");
			} while (!(await target.evaluate((element) => element.matches(":hover"))));
			await target.click();
		};
		const generate = async (title, path = "report.html") => {
			const fragment =
				"<h1>" +
				title +
				"</h1><button>Next</button><script>const next=document.querySelector('button');next.onclick=()=>document.querySelector('h1').textContent='Clicked';next.textContent='Next (ready)'</script>";
			const content =
				title === "First"
					? `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><style>
						body { min-height: 200vh }
						html[lang=en] body[data-finish=gold] .silver { display: none }
					</style></head><body data-finish="gold" onscroll="this.onscroll=null;document.title='Scrolling the report'" onclick="document.title='Tapped the report'">${fragment}<span class="silver">Silver finish</span><a href="/outside">Link</a><svg><a xlink:href="/outside"></a></svg><map><area href="/outside"></map></body></html>`
					: fragment;
			model.setResponses([
				fauxAssistantMessage([fauxToolCall("write", { path, content }, { id: `save-${title}` })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage(`Saved ${title}`),
			]);
			await host.runtime.sendMessage(chat.id, { content: `Build ${title}` });
			await page.getByText(`Saved ${title}`, { exact: true }).first().waitFor();
		};
		const timeout = setTimeout(() => request.reject(new Error("No initial preview response")), timeoutMs);
		try {
			await request.promise;
			await generate("First");
		} finally {
			clearTimeout(timeout);
			release.resolve();
		}
		await frame.getByText("First").waitFor();
		assert.equal(await frame.locator("a,area").count(), 3);
		assert.deepEqual(
			await frame
				.locator("a,area")
				.evaluateAll((links) => links.map((link) => [link.getAttribute("href"), link.getAttribute("xlink:href")])),
			Array(3).fill([null, null]),
		);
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
		const entry = page.getByLabel("Project entry");
		await button("Run preview").waitFor();
		assert.equal(await entry.count(), 0, "A draft takes the whole preview until its entry settings are opened");
		assert.equal(await button("Run this copy").count(), 0);
		await page.setViewportSize({ width: 390, height: 844 });
		await checking;
		const lostReply = async (route) => {
			if (route.request().postDataJSON().action !== "start") return route.continue();
			starts++;
			const opened = await route.fetch();
			assert.ok(opened.ok());
			return route.fulfill({ status: 503, json: { error: "Startup reply lost" } });
		};
		await page.route(`${previewRoute}/app`, lostReply);
		const screen = button("Interact with app");
		try {
			await button("Run preview").click();
			await screen.waitFor();
		} finally {
			initialStatus.resolve();
			await page.unroute(active);
			await page.unroute(`${previewRoute}/app`, lostReply);
		}
		assert.equal(starts, 1, "Rejoin an app after losing the start reply without running it again");
		assert.equal(await pane.count(), 0);
		await button("Desktop").waitFor();
		await page.waitForFunction(
			() => document.querySelector('[aria-label="Interact with app"] img')?.naturalWidth === 390,
		);
		const box = await screen.boundingBox();
		const bar = await page.getByLabel("Text for preview").boundingBox();
		assert.ok(box && bar && box.height > box.width && box.y + box.height <= bar.y);
		await swipeScreen(screen);
		await page.getByText("Scrolling the report", { exact: true }).waitFor();
		await page.setViewportSize({ width: 1350, height: 840 });
		await button("Desktop").waitFor();
		await screen.click();
		await page.getByText("Tapped the report", { exact: true }).waitFor();
		await button("Stop").click();
		await frame.getByText("First").waitFor();
		assert.equal(await pane.getByRole("alert").count(), 0, "An intentional stop is not a preview failure");
		assert.equal(await pane.locator("iframe").getAttribute("sandbox"), "");
		model.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"codemode",
						{ code: 'return await tools.send_file({path:"report.html"})' },
						{ id: "attach-report" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Sent the report."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Share this copy" });
		await pane.getByText("Shared in chat").waitFor();
		assert.equal(await entry.count(), 0);
		await runCopy("Next (ready)");
		assert.equal(await oldFinish.isVisible(), false, "Interactive preview keeps the same finish");
		await frame.getByText("Clicked").waitFor();
		const downloadDraft = pane.getByRole("button", { name: "Download", exact: true });
		await page.route(
			/\/attachments\/[^/]+$/,
			(route) => route.fulfill({ status: 409, json: { error: "Stale revision" } }),
			{ times: 1 },
		);
		await downloadDraft.click();
		await pane.getByRole("alert").waitFor();
		// A live update already carries the revision. A failed metadata refresh must not freeze the first draft.
		const offline = (route) => route.fulfill({ status: 503, json: { error: "Preview status unavailable" } });
		await page.route(previewRoute, offline);
		await generate("Second");
		await frame.getByText("Second").waitFor();
		await page.unroute(previewRoute, offline);
		assert.equal(await pane.getByRole("alert").count(), 0, "A failed download belongs to its draft revision");
		const [report] = await Promise.all([page.waitForEvent("download"), downloadDraft.click()]);
		assert.equal(report.suggestedFilename(), "report.html");
		assert.match(await readFile(await report.path(), "utf8"), /<h1>Second<\/h1>/);
		assert.equal(await pane.locator("iframe").getAttribute("sandbox"), "");
		assert.ok((await page.locator("header").first().boundingBox()).y >= 0);
		assert.equal(await button("Start preview").count(), 0);
		await button("Run preview").waitFor();
		assert.equal(await button("Run this copy").count(), 0);
		const changeEntry = button("Choose preview source, report.html");
		await changeEntry.click();
		assert.equal(await entry.inputValue(), "report.html");
		await entry.fill("missing/package.json");
		await page.getByText("npm run dev", { exact: true }).waitFor();
		await page.route(
			`${previewRoute}/app`,
			(route) => route.fulfill({ status: 400, json: { error: "Missing project entry" } }),
			{ times: 1 },
		);
		await button("Start preview").click();
		await page.getByText("Missing project entry", { exact: true }).waitFor();
		await button("Ask for a fix").click();
		const message = page.getByLabel("Message", { exact: true });
		await message.and(page.locator(":focus")).waitFor();
		assert.match(await message.inputValue(), /Missing project entry/);
		await message.fill("");
		const agent = await host.db.getAgent("agent-tome");
		await writeFile(
			join(agent.workspaceDir, "chosen.html"),
			'<title>Chosen app</title><input autofocus oninput="document.title=this.value">',
		);
		await entry.fill("chosen.html");
		await button("Start preview").click();
		const app = page.getByRole("region", { name: "Running app" });

		await app.getByText("Chosen app").waitFor();
		await waitForPreviewFit(screen);
		const frameUrl = (r) => r.url().includes("/preview/app?version=");
		const paused = /\/preview\/app\?version=\d+&wait=1$/;
		const aborted = page.waitForEvent("requestfailed", (request) => paused.test(request.url()));
		// Hold the request while the tab hides so an animation cannot answer it first.
		await page.route(
			paused,
			async (route) => {
				await page.evaluate(() => {
					Object.defineProperty(document, "hidden", { configurable: true, value: true });
					document.dispatchEvent(new Event("visibilitychange"));
				});
				await route.continue();
			},
			{ times: 1 },
		);
		await aborted;
		// A resize can be accepted while the last visible frame is still the old size.
		const fitReply = () =>
			page.waitForResponse(
				(response) =>
					response.url().endsWith("/preview/app") &&
					response.request().method() === "POST" &&
					response.request().postDataJSON().action === "fit" &&
					response.ok(),
			);
		const expanded = fitReply();
		await button("Expand workspace").click();
		await expanded;
		const restored = fitReply();
		await button("Restore workspace").click();
		await restored;
		const freshFrame = page.waitForResponse((r) => frameUrl(r) && r.ok());
		await page.evaluate(() => {
			delete document.hidden;
			document.dispatchEvent(new Event("visibilitychange"));
		});
		const version = new URL((await freshFrame).url()).searchParams.get("version");
		assert.ok(Number(version) > 0, "Returning to a visible tab reuses the previous frame");
		await waitForPreviewFit(screen);
		const resumeTyping = Promise.withResolvers();
		const actions = [];
		const viewports = [];
		const intercept = async (route) => {
			const { action, text, delta, viewportId } = route.request().postDataJSON();
			if (action === "scroll" || action === "text") viewports.push(viewportId);
			if (action === "scroll") actions.push(delta);
			if (action === "text") {
				if (text === "a") await resumeTyping.promise;
				actions.push(text);
			}
			await route.continue();
		};
		await page.route(`${previewRoute}/app`, intercept);
		// Simulate a resize whose dimensions arrive before its picture while the first key is in flight.
		const initial = await (await freshFrame).json();
		const resumePicture = Promise.withResolvers();
		try {
			await screen.press("a");
			await screen.press("b");
			await screen.press("c");
			let waiting = false;
			await page.route(
				/\/preview\/app\?version=/,
				async (route) => {
					if (waiting) {
						await resumePicture.promise;
						return route.continue();
					}
					waiting = true;
					return route.fulfill({ json: { ...initial, version: 0, image: "", width: initial.width + 4 } });
				},
				{ times: 2 },
			);
			await app.getByText("Loading preview…", { exact: true }).waitFor();
			assert.equal(await screen.and(page.locator(":focus")).count(), 1);
		} finally {
			resumePicture.resolve();
			resumeTyping.resolve();
		}
		await page.waitForFunction(
			() => document.querySelector('[aria-label="Interact with app"] img')?.alt.length === 3,
		);
		assert.deepEqual(actions, ["a", "b", "c"]);
		await app.getByText("abc", { exact: true }).waitFor();
		let sizingAttempts = 0;
		const interruptedFit = async (route) => {
			if (route.request().postDataJSON().action === "fit" && ++sizingAttempts === 1)
				return route.fulfill({ status: 503, json: { error: "Interrupted resize" } });
			return route.fallback();
		};
		await page.route(`${previewRoute}/app`, interruptedFit);
		await button("Expand workspace").click();
		await waitForPreviewFit(screen);
		assert.equal(sizingAttempts, 2);
		assert.equal(await app.getByRole("alert").count(), 0);
		await page.unroute(`${previewRoute}/app`, interruptedFit);
		await page.route(
			`${previewRoute}/app`,
			(route) => route.fulfill({ status: 409, json: { error: "Stale sizing" } }),
			{ times: 1 },
		);
		await button("Restore workspace").click();
		await app.getByRole("button", { name: "Retry resize" }).click();
		await waitForPreviewFit(screen);
		assert.equal(await app.getByRole("button", { name: "Retry resize" }).count(), 0);
		await screen.evaluate((element) => {
			const { x, y } = element.getBoundingClientRect();
			for (const deltaY of [100, 50, 30])
				element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, clientX: x + 8, clientY: y + 8, deltaY }));
		});
		await screen.press("d");
		await app.getByText("abcd", { exact: true }).waitFor();
		assert.deepEqual(actions, ["a", "b", "c", 100, 80, "d"]);
		const wheel = await screen.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			function scroll(ctrlKey) {
				return element.dispatchEvent(
					new WheelEvent("wheel", {
						bubbles: true,
						cancelable: true,
						clientX: rect.left + 8,
						clientY: rect.top + 8,
						ctrlKey,
						deltaMode: WheelEvent.DOM_DELTA_LINE,
						deltaY: 3,
					}),
				);
			}
			return [scroll(true), scroll(false)];
		});
		assert.deepEqual(wheel, [true, false], "Keep browser zoom and consume scroll over the running app");
		await screen.press("e");
		await app.getByText("abcde", { exact: true }).waitFor();
		assert.deepEqual(actions.slice(6), [48, "e"]);
		const { viewportId } = initial;
		assert.ok(viewportId > 0);
		assert.deepEqual(
			viewports,
			actions.map(() => viewportId),
		);
		await page.unroute(`${previewRoute}/app`, intercept);
		await button("Reload").click();
		await app.getByText("Chosen app").waitFor();
		await generate("Updated");
		await app.getByText("Chosen app").waitFor();
		await app.getByRole("button", { name: "Phone" }).click();
		await page.waitForFunction(
			() => document.querySelector('[aria-label="Interact with app"] img')?.naturalHeight === 844,
		);
		await page.setViewportSize({ width: 390, height: 844 });
		const text = app.getByLabel("Text for preview");
		await text.fill("Lime");
		await page.route(
			`${previewRoute}/app`,
			(route) => route.fulfill({ status: 503, json: { error: "Could not insert text." } }),
			{ times: 1 },
		);
		await button("Insert").click();
		await app.getByRole("alert").waitFor();
		assert.equal(await text.inputValue(), "Lime");
		await button("Insert").click();
		await app.getByText("Lime", { exact: true }).waitFor();
		assert.equal(await text.inputValue(), "");
		await page.setViewportSize({ width: 1350, height: 840 });
		await app.getByRole("button", { name: "Desktop" }).click();
		await app.getByRole("button", { name: "Phone" }).waitFor();
		await waitForPreviewFit(screen);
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
		await page.setViewportSize({ width: 390, height: 844 });
		await waitForPreviewFit(screen);
		await text.fill("Unsent");
		// A reachable host can keep an app open while its frames are delayed.
		let lostAt;
		let retriedAfter;
		await page.route(
			/\/preview\/app\?version=/,
			(route) => {
				if (lostAt === undefined) {
					lostAt = performance.now();
					return route.fulfill({ status: 503, json: { error: "Temporary frame failure" } });
				}
				retriedAfter = performance.now() - lostAt;
				return route.continue();
			},
			{ times: 2 },
		);
		await page.getByText("Could not reach the preview. Retrying…").waitFor();
		assert.equal(await text.and(page.locator(":focus")).count(), 1, "A frame gap must not dismiss the keyboard");
		assert.ok(await button("Insert").isDisabled());
		await screen.waitFor();
		assert.equal(await text.inputValue(), "Unsent");
		await page.setViewportSize({ width: 1350, height: 840 });
		await waitForPreviewFit(screen);
		assert.ok(retriedAfter >= 2000, "Frame failures must not cause a tight loop");
		const dropped = page.waitForResponse((r) => frameUrl(r) && r.status() === 503);
		await page.route(/\/preview\/app\?active=/, offline, { times: 1 });
		await page.route(
			/\/preview\/app\?version=/,
			(route) => route.fulfill({ status: 503, json: { error: "Preview offline" } }),
			{ times: 1 },
		);
		await dropped;
		await page.getByText("Could not reach the preview. Retrying…").waitFor();
		const resumed = await page.waitForResponse((r) => frameUrl(r) && r.status() === 200);
		assert.equal(new URL(resumed.url()).searchParams.get("version"), "-1");
		await screen.waitFor();
		await app.getByRole("button", { name: "Stop" }).click();
		await frame.getByText("Updated").waitFor();
		await button("Run preview").waitFor();
		assert.equal(await entry.count(), 0);
		await changeEntry.click();
		assert.equal(await entry.inputValue(), "chosen.html");
		await changeEntry.click();
		await button("Run preview").waitFor();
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
		await waitForPreviewFit(screen);
		const stopped = await fixture.request(`/api/channels/${chat.id}/preview/app`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ action: "stop" }),
		});
		assert.ok(stopped.ok);
		await frame.getByText("Updated").waitFor();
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
		await page.setViewportSize({ width: 1350, height: 840 });
		await button("Preview report.html").click();
		await page.frameLocator('iframe[title="Preview report.html"]').getByText("First").waitFor();
		await button("Close preview").click();
		await generate("Fourth");
		await frame.getByText("Fourth").waitFor();

		// Retain content across revisions of one page, never across files with the same name.
		await mkdir(join(agent.workspaceDir, "drafts"));
		for (const [title, filename] of [
			["Fifth", "report.html"],
			["Sixth", "drafts/report.html"],
		]) {
			const nextRevision = Promise.withResolvers();
			await page.route(
				/\/preview\/[^/?]+$/,
				async (route) => {
					await nextRevision.promise;
					await route.continue();
				},
				{ times: 1 },
			);
			try {
				await generate(title, filename);
				if (filename === "report.html") {
					await pane.getByText("Refreshing…").waitFor();
					await frame.getByText("Fourth").waitFor();
				} else {
					await pane.getByText(/Opening preview…|Refreshing…/).waitFor();
					assert.equal(
						await pane.locator("iframe").count(),
						0,
						"The previous folder’s page stays out of the new preview",
					);
				}
				assert.equal(await button("Run preview").isDisabled(), true);
			} finally {
				nextRevision.resolve();
			}
			await frame.getByText(title).waitFor();
		}
		await writeFile(
			join(agent.workspaceDir, "button.html"),
			`<button
				onclick = "this.textContent='Selected'">Select</button>`,
		);
		model.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"codemode",
						{ code: 'return await tools.send_file({path:"button.html"})' },
						{ id: "share-button" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Shared the button."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Share the button" });
		await frame.getByRole("button", { name: "Select" }).waitFor();
		await runCopy("Select");
		await frame.getByText("Selected").waitFor();
		await collectPage(page);
		await fixture.open(page, "/files");
		await button("Artifacts").click();
		await page.route("**/api/attachments/*", (route) => route.fulfill({ status: 503, json: { error: "Offline" } }), {
			times: 1,
		});
		await button(`Download ${path}`).click();
		const failed = page.getByRole("alert").filter({ hasText: "Download failed" });
		await failed.waitFor();
		await button("Uploads").click();
		await page.getByText("No chat files yet").waitFor();
		assert.equal(await failed.count(), 0, "Do not attach an artifact error to the uploads list");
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
