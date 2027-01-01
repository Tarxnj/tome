import assert from "node:assert/strict";
import { visitPage, selectPanel, useSshFixture } from "../../../test/browser/browser-host.mjs";

export async function checkForwardedApp(page, host) {
	const project = await host.db.createProject({ name: "Site", projectMachine: "studio" });
	const chat = await host.runtime.createChannel({ agentId: project.id });
	const restore = useSshFixture("studio");
	const button = (name) => page.getByRole("button", { name, exact: true });
	const machinePath = "**/api/machines";
	let ended = false;
	const machines = (route) =>
		route.fulfill({
			json: {
				machines: ["studio", "kitchen"],
				work: {},
				workspaces: ["studio"],
				forwards: ended
					? []
					: [
							{ machine: "kitchen", remote: 3000, port: 4001, name: "Other site" },
							{ machine: "studio", remote: 3000, port: 4002, name: "Gallery" },
						],
			},
		});
	try {
		await visitPage(page, `${host.url}/channel/${chat.id}`);
		await button("Computer").click();
		await selectPanel(page, "Preview");
		await page.getByText(/Choose a port forwarded/).waitFor();
		const url = new URL("/api/machines", host.url);
		const headers = { "x-tome-token": host.token, "content-type": "application/json" };
		const opened = await fetch(url, {
			method: "POST",
			headers,
			body: JSON.stringify({ machine: "studio", port: 5173, name: "Live project" }),
		});
		assert.equal(opened.status, 201);
		const item = button("Open Live project");
		await item.waitFor();
		await page.route(machinePath, machines);
		url.searchParams.set("port", String((await opened.json()).port));
		assert.equal((await fetch(url, { method: "DELETE", headers })).status, 200);
		await item.waitFor({ state: "hidden" });
		const open = button("Open Gallery");
		await open.waitFor();
		assert.equal(await button("Open Other site").count(), 0);
		await page.route(machinePath, (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }), {
			times: 1,
		});
		const action = page.waitForRequest(
			(request) => request.url().endsWith("/preview/app") && request.method() === "POST",
		);
		ended = true;
		await open.click();
		const expected = { action: "forward", port: 4002 };
		assert.deepEqual(
			(await action).postDataJSON(),
			page.viewportSize().width === 390 ? { ...expected, viewport: "phone" } : expected,
		);
		await page
			.getByRole("alert")
			.filter({ hasText: /preview has ended/ })
			.waitFor();
		const offline = page.getByRole("alert").filter({ hasText: "SSH targets unavailable." });
		await offline.waitFor();
		assert.equal(await open.count(), 0, "An unavailable list must not offer a stale port");
		await offline.getByRole("button", { name: "Retry" }).click();
		await offline.waitFor({ state: "hidden" });
		await open.waitFor({ state: "hidden" });
		await visitPage(page, `${host.url}/settings/extensions`);
		const machine = page.getByLabel("Machine", { exact: true });
		const port = page.getByLabel("Remote port");
		await machine.selectOption("kitchen");
		await port.fill("8000");
		await page.getByLabel("Forward name").fill("Docs");
		const pending = Promise.withResolvers();
		await page.route(
			machinePath,
			async (route) => {
				await pending.promise;
				await route.fulfill({ status: 503, json: { error: "Remote host is offline." } });
			},
			{ times: 1 },
		);
		try {
			const opened = page.waitForRequest((r) => r.url().endsWith("/api/machines") && r.method() === "POST");
			await button("Forward port").click();
			assert.deepEqual((await opened).postDataJSON(), { machine: "kitchen", port: 8000, name: "Docs" });
			await machine.and(page.locator(":disabled")).waitFor();
			assert.equal(await port.isDisabled(), true);
		} finally {
			pending.resolve();
			await page.getByText("Remote host is offline.").waitFor();
		}
		assert.equal(await port.inputValue(), "8000");
		assert.equal(await page.getByLabel("Forward name").inputValue(), "Docs");
		await machine.selectOption("studio");
		assert.equal(await page.getByText("Remote host is offline.").count(), 0);
	} finally {
		restore();
		await page.unroute(machinePath, machines);
	}
}
