import assert from "node:assert/strict";
import { createTestHost, collectPage, expectActionFailure, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkAutomations(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage();
	page.setDefaultTimeout(4500);
	try {
		await host.db.updateSettings({ onboardingCompleted: true });
		const threads = page.getByRole("complementary", { name: "Threads" });
		const picker = page.getByRole("dialog", { name: "Automations" });
		await fixture.open(page);
		const automations = threads.getByRole("button", { name: "Automations" });
		await automations.click();
		await picker.waitFor();
		await page.keyboard.press("Escape");
		await picker.waitFor({ state: "hidden" });
		await automations.click();
		await picker.getByRole("button", { name: "New chat" }).click();
		await picker.waitFor({ state: "hidden" });
		await page.getByLabel("Message", { exact: true }).waitFor();
		await collectPage(page);
		const project = await host.db.createProject({ name: "Station", projectMachine: "" });
		const personal = await host.runtime.createChannel({ agentId: "agent-tome", opening: "Personal report" });
		const job = await host.runtime.createChannel({ agentId: project.id, opening: "Check the build" });
		const path = `/api/channels/${job.id}/inbox`;
		const at = Date.now() + 3600000;
		const personalPath = `/api/channels/${personal.id}/inbox`;
		const accepted = await fixture.request(personalPath, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ id: "monthly", content: "Review expenses", at }),
		});
		assert.equal(accepted.status, 202);
		assert.equal((await accepted.json()).status, "queued");
		await host.db.sqlite.run("UPDATE tome_app_inbox SET attempts=8, checkAt=NULL WHERE channel=?", personal.id);
		await host.db.sqlite.run(
			"INSERT INTO tome_app_moves(channel,machine,digest,receipt) VALUES(?,?,?,?)",
			personal.id,
			"Studio",
			"digest",
			"received",
		);
		for (let i = 1; i <= 101; i++) {
			const response = await fixture.request(path, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ id: `job${i}`, content: `Task ${i}`, at, everyMinutes: 60 }),
			});
			assert.equal(response.status, 202);
			await response.json();
		}
		await fixture.open(page);
		await threads.getByRole("heading", { name: "Chats", exact: true }).waitFor();
		await automations.press("Enter");
		await picker.getByRole("searchbox").fill("station");
		assert.equal(await picker.getByText("Personal report").count(), 0);
		const route = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/inbox"));
		await picker.getByText("Check the build").click();
		const schedule = page.getByRole("dialog", { name: "Scheduled work" });
		await schedule.getByLabel("Task").waitFor();
		assert.equal(new URL((await route).url()).pathname, path);
		assert.match(await schedule.innerText(), /Check the build/);
		await schedule.getByText("Task 101", { exact: true }).waitFor();
		const oldest = schedule.getByText("Task 1", { exact: true });
		assert.equal(await oldest.count(), 0);
		await schedule.getByLabel("Task").fill("Keep this draft");
		await schedule.getByRole("button", { name: "Next page" }).press("Enter");
		await oldest.waitFor();
		await schedule.getByRole("button", { name: "Cancel", exact: true }).click();
		await schedule.getByText("Cancelled", { exact: true }).waitFor();
		assert.equal((await (await fixture.request(`${path}/job1`)).json()).status, "cancelled");
		await schedule.getByRole("button", { name: "Previous page" }).click();
		await schedule.getByText("Task 101", { exact: true }).waitFor();
		assert.equal(await schedule.getByRole("button", { name: "Cancel", exact: true }).count(), 100);
		assert.equal(await schedule.getByLabel("Task").inputValue(), "Keep this draft");
		const remaining = await (await fixture.request(path)).json();
		assert.equal(remaining.length, 100);
		assert.ok(remaining.every((item) => item.status === "queued"));
		await schedule.getByRole("button", { name: "Next page" }).click();
		await oldest.waitFor();
		await schedule.getByLabel("Start").fill("2099-10-01T09:30");
		await schedule.getByRole("button", { name: "Schedule", exact: true }).click();
		await schedule.getByText("Keep this draft", { exact: true }).waitFor();
		assert.ok(await schedule.getByRole("button", { name: "Previous page" }).isDisabled());
		assert.equal(await schedule.getByLabel("Task").inputValue(), "");
		const [newest] = await (await fixture.request(path)).json();
		assert.equal(newest.content, "Keep this draft");
		assert.equal(newest.status, "queued");
		await page.keyboard.press("Escape");
		await schedule.waitFor({ state: "hidden" });
		await automations.click();
		await picker.getByRole("searchbox").fill("personal");
		const moved = picker.getByRole("button", { name: /Personal report/ });
		await moved.getByText("Moved to Studio").waitFor();
		await moved.click();
		await schedule.getByText("Review expenses", { exact: true }).waitFor();
		assert.match(await schedule.innerText(), /You can cancel them here/);
		await schedule.getByText("Needs attention", { exact: true }).waitFor();
		assert.equal(await schedule.getByLabel("Task").count(), 0);
		assert.equal(await schedule.getByRole("button", { name: /^(Schedule|Retry)$/ }).count(), 0);
		const cancel = schedule.getByRole("button", { name: "Cancel", exact: true });
		await expectActionFailure(page, cancel, `**${personalPath}/monthly/cancel`, "Cannot cancel this task.");
		await cancel.press("Enter");
		await schedule.getByText("Cancelled", { exact: true }).waitFor();
		assert.equal((await (await fixture.request(`${personalPath}/monthly`)).json()).status, "cancelled");
		await page.keyboard.press("Escape");
		await schedule.waitFor({ state: "hidden" });
		await threads.getByRole("button", { name: "Open plugins" }).click();
		await page.waitForURL("**/settings/extensions");
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
