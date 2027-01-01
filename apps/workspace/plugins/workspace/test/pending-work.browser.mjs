import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { defineExtension, defineTool } from "@tome/agent";
import { Type } from "typebox";
import { visitPage } from "../../../test/browser/browser-host.mjs";

async function narrow(page) {
	await page.setViewportSize({ width: 320, height: 700 });
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

export async function checkPendingWork({ page, server, faux }) {
	const endpoint = `${server.url}/api/diagnostics/tasks`;
	let requests = 0;
	page.on("request", (request) => {
		if (request.url() === endpoint) requests++;
	});
	await visitPage(page, `${server.url}/settings/data`);
	const toggle = page.getByRole("button", { name: "Live worker activity", exact: true });
	await toggle.waitFor();
	assert.equal(requests, 0, "Closed inspection must not poll.");
	const gate = Promise.withResolvers();
	await page.route(
		endpoint,
		async (route) => {
			await gate.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	await toggle.focus();
	await page.keyboard.press("Enter");
	const region = page.getByRole("region", { name: "Live chat tasks", exact: true });
	await region.getByText("Loading tasks…", { exact: true }).waitFor();
	gate.resolve();
	await region.getByText("No active chat tasks.", { exact: true }).waitFor();
	const profile = await server.db.createProfile({ name: "Inspection", enabledTools: ["write"] });
	const chat = await server.runtime.createChannel({ agentId: profile.id, approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage(
			[fauxToolCall("write", { path: "private-file.txt", content: "private-value" }, { id: "private-call" })],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Finished."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "private-prompt" });
	const list = region.getByRole("list", { name: "Live chat tasks", exact: true });
	await list.getByText("Needs approval", { exact: true }).first().waitFor({ timeout: 8000 });
	const summary = list.locator("summary").filter({ hasText: "Needs approval" }).first();
	await summary.focus();
	await page.keyboard.press("Enter");
	const detail = summary.locator("..");
	await detail.getByText(profile.id, { exact: true }).first().waitFor();
	await detail.getByText(/^Waiting step #/).waitFor();
	await detail.getByText("Last saved step", { exact: true }).waitFor();
	assert.doesNotMatch(await region.innerText(), /private-|approval\.response|write|checkpoint/);
	assert.equal(await detail.getByRole("link", { name: "Open chat" }).getAttribute("href"), `/channel/${chat.id}`);
	await narrow(page);
	assert.ok(await region.evaluate((node) => node.scrollWidth <= node.clientWidth));
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	await detail.getByRole("button", { name: "Inspect saved steps" }).click();
	const journal = region.getByRole("list", { name: "Saved steps", exact: true });
	await journal.getByRole("listitem").first().waitFor();
	assert.doesNotMatch(await journal.innerText(), /private-|approval\.response|write/);
	assert.ok(await region.evaluate((node) => node.scrollWidth <= node.clientWidth));
	await region.getByRole("button", { name: "Back", exact: true }).click();
	await list.getByText("Needs approval", { exact: true }).first().waitFor();
	const [pending] = await server.db.approvals.list({ channelId: chat.id, status: "pending" });
	assert.ok(pending);
	await server.runtime.decideApproval(pending.id, "deny");
	await region.getByText("No active chat tasks.", { exact: true }).waitFor({ timeout: 6500 });
	assert.ok(requests >= 3, "Active inspection must refresh as durable work changes.");
	await page.route(endpoint, (route) => route.fulfill({ status: 503, json: { error: "private-path-and-secret" } }));
	await region.getByRole("button", { name: "Refresh tasks", exact: true }).click();
	await region.getByRole("alert").filter({ hasText: "Task inspection unavailable." }).waitFor();
	assert.doesNotMatch(await region.innerText(), /private-path|No active chat tasks/);
	await page.unroute(endpoint);
	await region.getByRole("button", { name: "Retry tasks", exact: true }).click();
	await region.getByText("No active chat tasks.", { exact: true }).waitFor();
	await toggle.click();
	const closedCount = requests;
	await page.waitForTimeout(2200);
	assert.equal(requests, closedCount, "Collapsing inspection must stop its requests.");
	await toggle.click();
	await region.getByText("No active chat tasks.", { exact: true }).waitFor();
	const task = {
		channelId: chat.id,
		profileId: profile.id,
		agentId: profile.id,
		status: "running",
		steps: 2,
		reclaims: 0,
		hasMoreLinks: false,
		children: [],
		dependencies: [],
		waits: [],
		updatedAt: Date.now(),
	};
	const parent = "aaaaaaaaaaaaaaaa";
	const child = "bbbbbbbbbbbbbbbb";
	const tasks = [
		{ ...task, id: parent, children: [child], nextWait: "8", hasMoreLinks: true, dependencies: ["cccccccccccccccc"] },
		{ ...task, id: child, parent, steps: 16, checkpointWarning: { firstStep: 10, lastStep: 13 } },
	];
	const summaryStats = { queued: 0, running: 3, suspended: 0, completing: 0 };
	const remote = { ...task, id: "cccccccccccccccc", parent, reclaims: 1, leaseUntil: Date.now() + 5000 };
	await page.route(`${endpoint}*`, (route) => {
		const params = new URL(route.request().url()).searchParams;
		const report = { summary: summaryStats, at: Date.now() };
		if (params.has("stepBefore")) {
			assert.equal(params.get("focus"), remote.id);
			assert.equal(params.get("stepBefore"), "2");
			return route.fulfill({
				json: {
					...report,
					tasks: [
						{
							...remote,
							journal: {
								entries: [{ id: "1212121212121212", activity: "Tool", outcome: "error", at: report.at }],
							},
						},
					],
					truncated: false,
				},
			});
		}
		if (params.has("waitFrom")) {
			assert.equal(params.get("focus"), parent);
			assert.equal(params.get("waitFrom"), "8");
			return route.fulfill({
				json: {
					...report,
					tasks: [{ ...task, id: parent, waits: [{ kind: "signal", step: "dddddddddddddddd" }] }],
					truncated: false,
				},
			});
		}
		return route.fulfill({
			json:
				params.get("focus") === parent
					? { ...report, tasks: [tasks[0]], truncated: false }
					: params.size
						? {
								...report,
								tasks: [
									{
										...remote,
										journal: {
											entries: [{ id: "3434343434343434", activity: "Model", outcome: "ok", at: report.at }],
											nextBefore: "2",
										},
									},
								],
								truncated: false,
							}
						: { ...report, tasks, truncated: true, nextAfter: child },
		});
	});
	await region.getByRole("button", { name: "Refresh tasks", exact: true }).click();
	const more = region.getByRole("button", { name: "More tasks" });
	await more.click();
	await list.getByText(`Task #${remote.id}`).waitFor();
	const back = region.getByRole("button", { name: "Back", exact: true });
	await back.click();
	await more.waitFor();
	const entry = list.locator("details").filter({ has: page.locator("summary").filter({ hasText: parent }) });
	await entry.locator("summary").click();
	await entry.getByText("Child tasks", { exact: true }).waitFor();
	await entry.getByText("Waiting on tasks", { exact: true }).waitFor();
	await entry.getByRole("button", { name: new RegExp(child) }).click();
	const target = list.locator("summary").filter({ hasText: child });
	assert.ok(await target.evaluate((el) => document.activeElement === el));
	await target.getByText("Possible loop", { exact: true }).waitFor();
	const warning = list.getByText("Steps 10 to 13 saved the same checkpoint. The task is still running.");
	await warning.waitFor();
	await page.keyboard.press("Enter");
	await warning.waitFor({ state: "hidden" });
	await target.click();
	await warning.waitFor();
	assert.ok(await region.evaluate((node) => node.scrollWidth <= node.clientWidth));
	await entry.getByRole("button", { name: /Inspect task/ }).click();
	await list.getByText("Lease expires").waitFor();
	await list.getByText("Recoveries").waitFor();
	await list.getByText("#3434343434343434", { exact: true }).waitFor();
	await list.getByRole("button", { name: "Earlier steps", exact: true }).click();
	await list.getByText("#1212121212121212", { exact: true }).waitFor();
	assert.equal(await list.getByRole("button", { name: "Earlier steps", exact: true }).count(), 0);
	await back.click();
	await list.getByText("#3434343434343434", { exact: true }).waitFor();
	await back.click();
	await entry.locator("summary").click();
	await entry.getByRole("button", { name: "More waits" }).click();
	await list.getByText("Waiting step #dddddddddddddddd").waitFor();
	await back.click();
	await entry.locator("summary").click();
	await entry.getByRole("button", { name: "See all linked tasks" }).click();
	await list.getByText(`Task #${remote.id}`).waitFor();
	assert.ok(await region.evaluate((node) => node.scrollWidth <= node.clientWidth));
	await list.locator("summary").click();
	await list.getByRole("button", { name: /Inspect task/ }).click();
	await list.getByText(`Task #${parent}`).waitFor();
	await region.getByRole("button", { name: "All tasks", exact: true }).click();
	await more.waitFor();
	await back.waitFor({ state: "hidden" });
	await page.unroute(`${endpoint}*`);
}

export async function checkPendingDependencies({ page, server, faux }) {
	const deadline = Date.now() + 10000;
	server.runtime.reloadExtensions([
		defineExtension({
			name: "inspection-wait",
			tools: [
				defineTool({
					name: "inspection_wait",
					description: "Wait during inspection",
					replay: "safe",
					parameters: Type.Object({}),
					execute: async (_args, api) =>
						api.wake
							? { output: [{ type: "text", text: "Done." }] }
							: {
									kind: "sleep",
									until: deadline,
									signals: [{ signal: "private-signal", key: "private-key" }],
									checkpoint: "private-checkpoint",
								},
				}),
			],
		}),
	]);
	await server.db.updateAgent("agent-tome", { enabledTools: ["codemode", "inspection_wait"] });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	await visitPage(page, `${server.url}/settings/data`);
	await page.getByRole("button", { name: "Live worker activity", exact: true }).click();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return await tools.inspection_wait({})" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Finished."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "private-request" });
	const region = page.getByRole("region", { name: "Live chat tasks", exact: true });
	const parent = region
		.locator("details")
		.filter({ has: page.locator("summary").filter({ hasText: "Waiting for tasks" }) });
	const child = region
		.locator("details")
		.filter({ has: page.locator("summary").filter({ hasText: "Waiting for a signal" }) });
	await parent.locator("summary").waitFor({ timeout: 6000 });
	await parent.locator("summary").click();
	await parent.getByText("Waiting on tasks", { exact: true }).waitFor();
	const waiting = parent.getByRole("button", { name: /Waiting for a signal/ }).first();
	await waiting.waitFor({ timeout: 1500 });
	await waiting.focus();
	await page.keyboard.press("Enter");
	assert.equal(await child.locator("summary").evaluate((el) => el === document.activeElement), true);
	await child.getByText("Parent task", { exact: true }).waitFor();
	await child.getByRole("button", { name: /Waiting for tasks/ }).click();
	assert.equal(await parent.locator("summary").evaluate((el) => el === document.activeElement), true);
	await child.getByText(/^Waiting step #/).waitFor();
	await child.getByText(/^Signal deadline /).waitFor();
	assert.equal(await child.getByText(/^Timer at /).count(), 0);
	assert.doesNotMatch(await region.innerText(), /private-|codemode|inspection_wait/);
	await narrow(page);
	assert.ok(await region.evaluate((node) => node.scrollWidth <= node.clientWidth));
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	await region.getByText("No active chat tasks.", { exact: true }).waitFor({ timeout: 15000 });
}

export async function checkPendingWithoutTimings({ page, server }) {
	await page.route(`${server.url}/api/diagnostics`, (route) =>
		route.fulfill({ status: 503, json: { error: "Local diagnostics unavailable." } }),
	);
	await visitPage(page, `${server.url}/settings/data`);
	await page.getByRole("button", { name: "Live worker activity", exact: true }).click({ timeout: 2500 });
	await page
		.getByRole("region", { name: "Live worker activity", exact: true })
		.getByText("Host process", { exact: true })
		.waitFor();
	await page
		.getByRole("region", { name: "Live chat tasks", exact: true })
		.getByText("No active chat tasks.", { exact: true })
		.waitFor();
}
