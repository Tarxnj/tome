import assert from "node:assert/strict";
import { expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkWorkspaceRecovery(page, server) {
	const agentId = "agent-tome";
	const chat = await server.runtime.createChannel({ agentId });
	const profile = await server.db.createProfile({ name: "Offline review" });
	const navigate = (path) =>
		page.evaluate((to) => {
			window.history.pushState({}, "", to);
			window.dispatchEvent(new PopStateEvent("popstate"));
		}, path);
	const home = page.getByRole("button", { name: "Back to home", exact: true });
	const input = page.getByLabel("Message", { exact: true });
	await visitPage(page, `${server.url}/agent`);
	await page.getByLabel("Title", { exact: true }).waitFor();
	await navigate(`/channel/${chat.id}`);
	await input.waitFor();
	for (const [path, label] of [
		[`/agent/${profile.id}`, "Title"],
		[`/channel/${(await server.runtime.createChannel({ agentId })).id}`, "Message"],
	]) {
		await page.context().setOffline(true);
		try {
			await navigate(path);
			await page.getByText("Waiting for connection", { exact: true }).waitFor();
			assert.equal(await page.getByText(/(agent|conversation) not found/i).count(), 0);
		} finally {
			await page.context().setOffline(false);
		}
		await page.getByLabel(label, { exact: true }).waitFor();
	}
	for (const [path, message] of [
		["/agent/absent", "Agent not found"],
		["/channel/absent", "Conversation not found"],
		["/old-link", "Page unavailable"],
	]) {
		await navigate(path);
		await page.getByRole("alert").filter({ hasText: message }).waitFor();
		assert.equal(await input.count(), 0);
		assert.equal(await page.getByRole("button", { name: "Retry", exact: true }).count(), 0);
		await home.click();
		await page.waitForURL(`${server.url}/`);
		await input.waitFor();
	}

	const assets = /\/assets\/(projects-page|chat-transcript)-[^/]+\.js$/;
	await page.route(assets, (route) => route.abort());
	try {
		await visitPage(page, server.url);
		const failed = page.getByRole("button", { name: "Reload tome" });
		await input.waitFor();
		const started = await page.evaluate(() => performance.timeOrigin);
		for (const path of ["/projects", `/channel/${chat.id}`]) {
			await navigate(path);
			await failed.waitFor();
			await page.goBack();
			await input.waitFor();
			await page.goForward();
			await failed.waitFor();
			if (path === "/projects") {
				if (page.viewportSize().width < 768) await page.getByRole("button", { name: "Open navigation" }).click();
				await page.getByRole("button", { name: "Settings", exact: true }).click();
				await page.getByRole("button", { name: /^Agent settings/ }).click();
				await page.getByLabel("Title", { exact: true }).waitFor();
				await navigate("/");
			} else await home.click();
			await input.waitFor();
			assert.equal(await page.evaluate(() => performance.timeOrigin), started);
		}
	} finally {
		await page.unroute(assets);
	}
}

export async function checkDeletion(page, server) {
	const create = (opening) => server.runtime.createChannel({ agentId: "agent-tome", opening });
	const first = await create("Paper sketches"),
		next = await create("Keep these notes");
	const goto = (chat) => `${server.url}/channel/${chat.id}`;
	await visitPage(page, goto(first));
	const btn = (where, name) => where.getByRole("button", { name, exact: true });
	const rows = page.getByRole("complementary", { name: "Threads" });
	const phone = page.viewportSize().width < 768;
	const start = async (title = "Paper sketches") => {
		if (phone) {
			if (!(await rows.isVisible())) await btn(page, "Open navigation").click();
			await btn(page, `Actions for ${title}`).click();
			await btn(page, "Delete conversation").click();
		} else {
			const actions = btn(rows, `Actions for ${title}`);
			await actions.hover();
			await actions.click();
			await page.getByRole("menuitem", { name: "Delete conversation" }).click();
		}
	};
	const dialog = page.getByRole("dialog", { name: "Delete conversation?" });
	const resume = Promise.withResolvers();
	const url = `${server.url}/api/channels/${first.id}`;
	await page.route(url, async (route) => {
		if (route.request().method() === "DELETE") {
			await resume.promise;
		}
		await route.continue();
	});
	try {
		await start();
		await dialog.getByText(/Paper sketches/).waitFor();
		await btn(dialog, "Cancel").click();
		await dialog.waitFor({ state: "hidden" });
		assert.ok(await server.db.getChannel(first.id));
		await start();
		const requested = page.waitForRequest((r) => r.url() === url && r.method() === "DELETE");
		await btn(dialog, "Delete").click();
		await requested;
		await rows.getByRole("button", { name: /^Keep these notes/ }).click();
		await page.waitForURL(goto(next));
		const response = page.waitForResponse((r) => r.url() === url && r.request().method() === "DELETE");
		resume.resolve();
		assert.ok((await response).ok());
		await page.getByLabel("Message", { exact: true }).waitFor();
		await rows.getByText("Paper sketches").waitFor({ state: "hidden" });
		assert.equal(await server.db.getChannel(first.id), undefined);
		assert.equal(page.url(), goto(next));
		await start("Keep these notes");
		await btn(dialog, "Delete").click();
		await page.waitForURL(`${server.url}/`);
		assert.equal(await server.db.getChannel(next.id), undefined);
	} finally {
		resume.resolve();
		await page.unrouteAll({ behavior: "wait" });
	}
}

export async function checkDelayedCreate(page, server) {
	const project = await server.db.createProject({ name: "Winter studio", projectMachine: "" });
	await visitPage(page, `${server.url}/`);
	const nav = page.getByRole("complementary", { name: "Threads" });
	const drawer = async () => {
		if (page.viewportSize().width < 768 && !(await nav.isVisible()))
			await page.getByRole("button", { name: "Open navigation" }).click();
	};
	const link = (name) => nav.getByRole("button", { name, exact: true });
	await drawer();
	await nav.getByRole("combobox", { name: "Filter by project" }).selectOption(project.id);
	const clearFilter = link("Clear project filter for Winter studio");
	await clearFilter.click();
	await clearFilter.waitFor({ state: "hidden" });
	await nav.getByRole("combobox", { name: "Filter by project" }).selectOption(project.id);
	const url = `${server.url}/api/channels`;
	await expectActionFailure(page, link("New chat"), url, "Could not create the project chat.");
	await drawer();
	const resume = Promise.withResolvers();
	const hold = async (route) => {
		if (route.request().method() === "POST") await resume.promise;
		await route.continue();
	};
	await page.route(url, hold);
	try {
		const requested = page.waitForRequest((req) => req.url() === url && req.method() === "POST");
		await link("New chat").click();
		assert.equal((await requested).postDataJSON().agentId, project.id);
		await drawer();
		await link("Projects").click();
		await page.waitForURL(`${server.url}/projects`);
		const boot = page.waitForResponse((r) => r.url().endsWith("/api/bootstrap"));
		resume.resolve();
		await (await boot).finished();
		await drawer();
		await nav.getByText("Untitled chat", { exact: true }).first().waitFor();
		assert.equal(page.url(), `${server.url}/projects`, "Starting a chat must not interrupt a later navigation.");
	} finally {
		resume.resolve();
		await page.unroute(url, hold);
	}
	await page.keyboard.press("Alt+n");
	await page.waitForURL((url) => url.pathname !== "/projects");
	const path = new URL(page.url()).pathname;
	assert.match(path, /^\/channel\//, "Alt+N should start a chat in the filtered project.");
	assert.equal((await server.db.getChannel(path.split("/").at(-1))).projectId, project.id);
}

export async function checkDefaultModel(page, server) {
	await visitPage(page, `${server.url}/`);
	const level = page.getByRole("button", { name: /Thinking level,/ });
	const choices = page.getByRole("menu", { name: "Thinking level" });
	const other = choices.getByRole("menuitemradio", { checked: false }).first();
	await level.click();
	const url = `${server.url}/api/ai/default`;
	const problem = "Could not save the model preference.";
	const selected = await other.getAttribute("aria-label");
	await expectActionFailure(page, other, url, problem);
	await level.click();
	const saved = page.waitForResponse((r) => r.url() === url && r.ok());
	await choices.getByRole("menuitemradio", { name: selected, exact: true, checked: true }).click();
	const { thinking } = (await saved).request().postDataJSON();
	await page.getByText(problem).waitFor({ state: "hidden" });
	assert.equal((await server.db.getSettings()).defaultThinking, thinking);
	const writes = [];
	const track = (request) => {
		if (request.url() === url) writes.push(request.method());
	};
	page.on("request", track);
	try {
		await level.click();
		await choices.getByRole("menuitemradio", { checked: true }).click();
		await choices.waitFor({ state: "hidden" });
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		assert.deepEqual(writes, [], "Reselecting the saved thinking level must not write it again.");
	} finally {
		page.off("request", track);
	}
}
