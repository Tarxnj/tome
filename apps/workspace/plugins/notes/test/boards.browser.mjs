import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const surface = (page) => page.getByRole("application", { name: "Drawing board" });
const marks = (page) => surface(page).locator("[data-mark]");
const ready = (page) => page.getByText("Saved", { exact: true }).waitFor();
async function waitForCount(page, total) {
	await page.waitForFunction(
		(count) => document.querySelectorAll(".drawing-surface [data-mark]").length === count,
		total,
	);
	await ready(page);
}
async function draw(page, x, y, dx, dy) {
	const area = await surface(page).boundingBox();
	assert.ok(area);
	await page.mouse.move(x + area.x, y + area.y);
	await page.mouse.down();
	await page.mouse.move(x + area.x + dx, y + area.y + dy, { steps: 10 });
	await page.mouse.up();
}
async function inside(page) {
	const outside = await page.locator(".drawing-stage").evaluate((el) => {
		const r = el.getBoundingClientRect();
		return [...el.querySelectorAll("button")]
			.filter((button) => {
				const b = button.getBoundingClientRect();
				return b.width && (b.left < r.left - 1 || b.right > r.right + 1 || b.bottom > r.bottom + 1);
			})
			.map((button) => button.getAttribute("aria-label"));
	});
	assert.deepEqual(outside, []);
}

async function checkBoardControls(page, guest) {
	const area = surface(page);
	const tool = (name) => button(page, name);
	const selected = (name) => tool(name).and(page.locator('[aria-pressed="true"]')).waitFor();
	const text = page.getByLabel("Board text", { exact: true });
	const key = (key) => area.press(key);
	await tool("Shapes").click();
	await page.keyboard.press("Escape");
	assert.equal(await tool("Shapes").getAttribute("aria-expanded"), "false");
	await key("t");
	await selected("Text");
	await key("Enter");
	await text.fill("Discarded");
	await text.press("Escape");
	await text.waitFor({ state: "hidden" });
	await key("Enter");
	await text.fill("Unsent");
	await tool("Cancel").click();
	await text.waitFor({ state: "hidden" });
	await key("Enter");
	await text.fill("Keyboard");
	await text.press("Shift+Enter");
	await text.press("Enter");
	await waitForCount(page, 6);
	await key("v");
	await selected("Select");
	await key("PageUp");
	await tool("Edit").waitFor();
	await key("Enter");
	assert.equal((await text.inputValue()).trim(), "Keyboard");
	await text.press("Escape");
	await key("ArrowRight");
	await ready(page);
	await key("Delete");
	await waitForCount(guest, 5);
	await ready(page);
	await key("Control+z");
	await waitForCount(guest, 6);
	await ready(page);
	await key("Control+Shift+z");
	await waitForCount(guest, 5);
	await ready(page);
	await key("Control+z");
	await waitForCount(page, 6);
	await key("Control+y");
	await waitForCount(page, 5);
	await key("PageDown");
	await tool("Delete").waitFor();
	await key("End");
	await key("Home");
	await area.locator("[data-stretch]").waitFor();
	const handle = await area.locator("[data-stretch]").boundingBox();
	const frame = await area.boundingBox();
	assert.ok(handle && frame);
	await draw(page, handle.x + handle.width / 2 - frame.x, handle.y + handle.height / 2 - frame.y, 25, -16);
	await ready(page);
	await key("Tab");
	assert.equal(await area.evaluate((el) => el === document.activeElement), false);
	await key("Escape");
	await key("Shift+ArrowDown");
	await key("=");
	await key("-");
	await key("Alt+b");
	await key("Control+i");
	await key("p");
	await selected("Pen");
	await area.focus();
	await page.keyboard.down("Space");
	await draw(page, 80, 140, 18, 24);
	await page.keyboard.up("Space");
	assert.equal(await marks(page).count(), 5);
	await area.hover();
	await page.mouse.wheel(0, 16);
	await area.evaluate((el) =>
		el.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -30, clientX: 123, clientY: 165 })),
	);
	await key("0");
	await key("1");
	await key("h");
	await draw(page, 57, 150, 17, 23);
	if (guest.context().browser()?.browserType().name() === "chromium") {
		const area = await surface(guest).boundingBox();
		assert.ok(area);
		const touch = await guest.context().newCDPSession(guest);
		try {
			const start = { x: area.x + 92, y: area.y + 164, id: 1 };
			const right = { x: start.x + 68, y: start.y, id: 2 };
			await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start, right] });
			await touch.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [start, { ...right, x: right.x + 38 }],
			});
			await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await waitForCount(guest, 5);
		} finally {
			await touch.detach();
		}
	}
	await key("0");
	await key("r");
	await key("Enter");
	await waitForCount(page, 6);
	await key("Delete");
	await waitForCount(page, 5);
	await tool("Board options").click();
	const download = page.waitForEvent("download");
	await tool("Download drawing").click();
	const file = await download;
	assert.equal(file.suggestedFilename(), "Release map.svg");
	assert.equal(await file.failure(), null);
	await file.delete();
	await tool("Board options").click();
}

async function checkInterruptedEdits(owner, guest) {
	const mayLeave = () => owner.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
	const pattern = "**/notes?board=*";
	const pause = async () => {
		await owner.route(pattern, (route) => (route.request().postDataJSON().batch ? route.abort() : route.continue()));
		await button(owner, "Pen").click();
		await draw(owner, 95, 178, 35, 22);
		await owner.getByText(/Edits are not saved yet/).waitFor();
		assert.equal(await mayLeave(), false);
		owner.once("dialog", (dialog) => dialog.accept());
		await button(owner, "Back to notes").click();
		await button(owner, "Open Release map").waitFor();
		await owner.unroute(pattern);
		assert.equal(await mayLeave(), false);
	};
	await pause();
	await button(owner, "Open Release map").click();
	await waitForCount(owner, 1);
	await waitForCount(guest, 1);
	assert.equal(await mayLeave(), true);
	await button(owner, "Undo").click();
	await waitForCount(guest, 0);
	await ready(owner);
	await pause();
}

export async function checkBoards(browser, host, model) {
	const owner = await browser.newPage({ viewport: { width: 1380, height: 910 } });
	const guest = await browser.newPage({
		ignoreHTTPSErrors: true,
		hasTouch: true,
		viewport: { width: 375, height: 812 },
	});
	const errors = [];
	for (const page of [owner, guest]) {
		page.setDefaultTimeout(12000);
		page.on("pageerror", (e) => errors.push(e.message));
	}
	try {
		const agentId = "agent-tome";
		await host.db.updateAgent(agentId, { enabledTools: ["read_board", "edit_board", "create_board"] });
		const chat = await host.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const path = `${host.url}/api/channels/${chat.id}`;
		const request = async (route, change) => {
			const response = await fetch(`${path}/${route}`, {
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				method: change ? "POST" : "GET",
				body: JSON.stringify(change),
			});
			assert.ok(response.ok, `${route} returned ${response.status}`);
			return response.json();
		};
		await visitPage(owner, `${host.url}/channel/${chat.id}`);
		const input = owner.getByLabel("Message", { exact: true });
		await input.fill("Review");
		const sidebar = button(owner, "Thread sidebar");
		if ((await sidebar.getAttribute("aria-expanded")) !== "true") await sidebar.click();
		await button(owner, "Open notes").click();
		await button(owner, "New board").click();
		await owner.getByLabel("Board title", { exact: true }).fill("Release map");
		await button(owner, "Create board").click();
		await surface(owner).waitFor();
		const [group] = await request("notes");
		const id = group.documents[0].id;
		assert.equal(group.access, "private");
		assert.equal(group.documents[0].agent, "none");
		assert.equal(await button(owner, "Attach view").count(), 0);
		await button(owner, "Ink and style").click();
		await button(owner, "Mint").click();
		await button(owner, "Thin").click();
		await button(owner, "Tint").click();
		await button(owner, "Shapes").click();
		await button(owner, "Rectangle").click();
		await draw(owner, 70, 165, 141, 84);
		await waitForCount(owner, 1);
		await button(owner, "Text").click();
		await surface(owner).click({ position: { x: 98, y: 187 } });
		await owner.getByLabel("Board text", { exact: true }).fill("Design");
		await owner.keyboard.press("Enter");
		await waitForCount(owner, 2);
		await surface(owner).getByText("Design", { exact: true }).waitFor();
		await button(owner, "Select").click();
		await draw(owner, 105, 195, 7, 7);
		await ready(owner);
		await button(owner, "Edit").click();
		await owner.getByLabel("Board text", { exact: true }).fill("Start");
		await button(owner, "Apply").click();
		await surface(owner).getByText("Start", { exact: true }).waitFor();
		await ready(owner);
		await button(owner, "Board options").click();
		const access = owner.getByLabel("Agent access", { exact: true });
		await access.selectOption("edit");
		await button(owner, "Attach view").waitFor();
		await button(owner, "Board options").click();
		await button(owner, "Attach view").click();
		await button(owner, "Detach context for Release map").waitFor();
		const snapshot = await request(`notes?board=${id}`, { tab: crypto.randomUUID() });
		const label = snapshot.items.find((mark) => mark.shape.type === "text");
		assert.equal(label.shape.text, "Start");
		model.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"edit_board",
						{
							id,
							version: snapshot.version,
							replace: [{ id: label.id, shape: { ...label.shape, text: "Launch" } }],
							add: [{ type: "arrow", x: 0, y: 0, endX: 87, endY: 0, color: "blue" }],
						},
						{ id: "board-arrow" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Arrow added."),
		]);
		const indicator = surface(owner).locator(".drawing-agent").getByText("tome", { exact: true });

		const sent = owner.waitForResponse((r) => r.url().endsWith("/messages") && r.request().method() === "POST");
		await Promise.all([indicator.waitFor({ state: "visible" }), input.press("Enter")]);
		const reply = await sent;
		assert.ok(reply.ok());
		const [mention] = reply.request().postDataJSON().mentions;
		assert.equal(mention.kind, "Board");
		assert.equal(mention.id, id);
		assert.ok(mention.region.width > 150);

		await owner.getByText("Arrow added.", { exact: true }).waitFor();
		await surface(owner).getByText("Launch", { exact: true }).waitFor();
		await indicator.waitFor({ state: "hidden" });
		await button(owner, "Open Release map in Notes").waitFor();
		await waitForCount(owner, 3);
		await button(owner, "Back to notes").click();
		await owner.getByText("Group settings", { exact: true }).click();
		await owner.getByLabel("Group access").selectOption("edit");
		await owner.waitForFunction(() => document.querySelector('[aria-label="Group access"]')?.value === "edit");
		const { url } = await request("sharing", { name: "Maya", role: "collaborator" });
		await button(owner, "Open Release map").click();
		await waitForCount(owner, 3);
		await button(owner, "Attach view").waitFor({ state: "detached" });
		await guest.goto(url);
		await button(guest, "Join discussion").click();
		await guest.getByText("Shared notes", { exact: true }).click();
		// A reader can leave even when the host has not sent the first frame yet.
		const boardRoute = "**/notes?board=*";
		await guest.route(boardRoute, (route) => route.fulfill({ status: 503, json: { error: "Offline" } }));
		await button(guest, "Open Release map").click();
		await button(guest, "Retry now").waitFor();
		await guest.keyboard.press("Escape");
		await guest.getByRole("dialog").waitFor({ state: "hidden" });
		await guest.unroute(boardRoute);
		await button(guest, "Open Release map").click();
		await waitForCount(guest, 3);
		await surface(guest).getByText("Launch", { exact: true }).waitFor();
		await button(owner, "Follow Maya").waitFor();
		const camera = async (page) => {
			const sent = await page.waitForRequest(
				(request) =>
					request.method() === "POST" &&
					request.url().includes("/notes?board=") &&
					!!request.postDataJSON().camera,
			);
			return sent.postDataJSON().camera;
		};
		const ownViews = () => Promise.all([camera(owner), camera(guest)]);
		const initial = await ownViews();
		assert.notDeepEqual(initial[0], initial[1]);
		await button(guest, "Follow Owner").tap();
		await button(guest, "Stop following Owner").waitFor();
		await button(owner, "Follow Maya").click();
		await button(owner, "Stop following Maya").waitFor();
		assert.deepEqual(await ownViews(), initial);
		await button(owner, "Stop following Maya").click();
		await guest.setViewportSize({ width: 320, height: 654 });
		await button(guest, "Ink and style").tap();
		await button(guest, "Thick").tap();
		await button(guest, "Violet").tap();
		await inside(guest);
		await button(guest, "Ink and style").tap();
		await button(guest, "Zoom in").tap();
		await button(guest, "Follow Owner").waitFor();
		await button(guest, "Zoom out").tap();
		await button(guest, "Reset zoom").tap();
		await button(guest, "Fit drawing").tap();
		await inside(guest);
		await surface(guest).tap({ position: { x: 130, y: 245 } });
		await waitForCount(owner, 4);
		await ready(guest);
		await button(guest, "Undo").tap();
		await waitForCount(owner, 3);
		await button(guest, "Redo").tap();
		await waitForCount(owner, 4);
		await button(owner, "Follow Maya").click();
		await button(owner, "Stop following Maya").waitFor();
		// The server commits the stroke even when the first acknowledgement never reaches the browser.
		let lost;
		await owner.route(boardRoute, async (request) => {
			const { batch } = request.request().postDataJSON();
			if (!batch || lost) return request.continue();
			lost = batch.id;
			await request.fetch();
			await request.abort();
		});
		await button(owner, "Pen").click();
		await draw(owner, 88, 610, 95, -20);
		await owner.getByText(/Edits are not saved yet/).waitFor();
		await button(owner, "Retry now").click();
		await waitForCount(owner, 5);
		await waitForCount(guest, 5);
		await owner.unroute(boardRoute);
		assert.ok(lost);
		await button(owner, "Follow Maya").waitFor();
		await button(owner, "Eraser").click();
		await draw(owner, 88, 610, 23, -6);
		await waitForCount(guest, 4);
		await button(owner, "Undo").click();
		await waitForCount(guest, 5);
		await checkBoardControls(owner, guest);
		await button(owner, "Board options").click();
		owner.once("dialog", (dialog) => void dialog.accept());
		await button(owner, "Clear board").click();
		await waitForCount(guest, 0);
		await waitForCount(owner, 0);
		await checkInterruptedEdits(owner, guest);
		const accessGroup = owner.getByLabel("Group access", { exact: true });
		await owner.getByText("Group settings", { exact: true }).click();
		await accessGroup.selectOption("read");
		await guest.getByRole("dialog").getByText("Read only", { exact: true }).waitFor();
		assert.equal(await button(guest, "Pen").count(), 0);
		assert.equal(await button(guest, "Clear board").count(), 0);
		await accessGroup.selectOption("private");
		await surface(guest).waitFor({ state: "hidden" });
		await button(owner, "Open Release map").click();
		await waitForCount(owner, 0);
		await owner.getByText(/The board changed before your edit was saved/).waitFor();
		await button(owner, "Board options").click();
		await button(owner, "Rename board").click();
		await owner.getByLabel("Board title", { exact: true }).fill("Next steps");
		await button(owner, "Save title").click();
		await owner.getByRole("heading", { name: "Next steps", exact: true }).waitFor();
		await button(owner, "Board options").click();
		owner.once("dialog", (dialog) => void dialog.accept());
		await button(owner, "Delete board").click();
		await button(owner, "New board").waitFor();
		assert.equal(await marks(owner).count(), 0);
		assert.equal((await request("notes"))[0].documents, undefined);
		assert.deepEqual(errors, []);
	} finally {
		await collectPage(owner);
		await collectPage(guest);
		await owner.close();
		await guest.close();
	}
}
