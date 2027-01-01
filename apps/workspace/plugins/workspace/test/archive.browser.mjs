import assert from "node:assert/strict";
import { collectPage, createTestHost, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkSharedArchive(browser) {
	const fixture = await createTestHost({ webDistDir });
	const desktop = await browser.newPage({ viewport: { width: 1300, height: 850 } });
	const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
	for (const page of [desktop, phone]) page.setDefaultTimeout(5000);
	try {
		const { db, runtime } = fixture.host;
		await db.updateSettings({ onboardingCompleted: true });
		const first = await runtime.createChannel({ agentId: "agent-tome", opening: "Week one" });
		const second = await runtime.createChannel({ agentId: "agent-tome", opening: "Week two" });
		const stale = await runtime.createChannel({ agentId: "agent-tome", opening: "Already edited" });
		await desktop.addInitScript(() => localStorage.setItem("tome.archived", "[]"));
		await phone.addInitScript(
			({ first, second, stale }) => {
				if (sessionStorage.getItem("seeded")) return;
				sessionStorage.setItem("seeded", "yes");
				localStorage.setItem(
					"tome.archived",
					JSON.stringify({ [first.id]: first.updatedAt, [second.id]: "older", [stale.id]: stale.updatedAt }),
				);
			},
			{ first, second, stale },
		);
		const group = (page) => page.getByText("Archived · 1", { exact: true });
		const menu = phone.getByRole("button", { name: "Open navigation", exact: true });
		await fixture.open(desktop);
		await desktop.getByText("Week one", { exact: true }).waitFor();
		await desktop.waitForFunction(() => !localStorage.getItem("tome.archived"));
		for (const [chat, status] of [
			[first, 503],
			[stale, 409],
		]) {
			await phone.route(
				`**/api/channels/${chat.id}`,
				(route) => route.fulfill({ status, json: { error: "Archive failed" } }),
				{ times: 1 },
			);
		}
		await fixture.open(phone);
		await phone.waitForFunction(
			(first) => localStorage.getItem("tome.archived") === JSON.stringify({ [first.id]: first.updatedAt }),
			first,
		);
		assert.ok(!(await db.getChannel(first.id)).archived);
		await visitPage(phone);
		await menu.click();
		await group(phone).waitFor();
		await group(desktop).waitFor();
		assert.ok(!(await db.getChannel(second.id)).archived);
		assert.ok(!(await db.getChannel(stale.id)).archived);
		await group(phone).click();
		await phone.getByRole("button", { name: "Actions for Week one" }).click();
		await phone.getByRole("button", { name: "Restore thread", exact: true }).click();
		await group(desktop).waitFor({ state: "hidden" });
		await visitPage(phone);
		await menu.click();
		await phone.waitForFunction(() => !localStorage.getItem("tome.archived"));
		assert.equal(await group(phone).count(), 0);
		assert.ok(!(await db.getChannel(first.id)).archived);
	} finally {
		for (const page of [desktop, phone]) {
			await collectPage(page);
			await page.close();
		}
		await fixture.dispose();
	}
}
