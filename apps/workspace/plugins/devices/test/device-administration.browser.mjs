import assert from "node:assert/strict";

export async function checkDeviceAdministration(desktop, phone) {
	const button = (name) => desktop.getByRole("button", { name, exact: true });
	const status = phone.getByText("Workspace administrator", { exact: true });
	const tasks = () => phone.evaluate(async () => (await fetch("/api/diagnostics/tasks")).status);
	const map = phone.getByRole("region", { name: "Machine map" });
	assert.equal(await tasks(), 403);
	await button("Grant administration…").click();
	const modal = desktop.getByRole("dialog", { name: /to manage the workspace/ });
	await modal.waitFor();
	await desktop.keyboard.press("Escape");
	await modal.waitFor({ state: "hidden" });
	assert.equal(await tasks(), 403);
	await button("Grant administration…").click();
	await modal.getByRole("button", { name: "Cancel", exact: true }).click();
	assert.equal(await tasks(), 403);
	await button("Grant administration…").click();
	await modal.getByRole("button", { name: "Allow administration", exact: true }).click();
	await status.waitFor({ timeout: 7000 });
	await map.waitFor();
	assert.equal(await tasks(), 200);
	assert.equal(await phone.getByRole("button", { name: "Workspace owners" }).count(), 0);
	assert.equal(await phone.evaluate(async () => (await fetch("/api/devices")).status), 403);
	await button("Remove administration").click();
	await status.waitFor({ state: "detached", timeout: 7000 });
	await map.waitFor({ state: "detached" });
	assert.equal(await tasks(), 403);
	await phone.getByRole("button", { name: "Unpair this device" }).waitFor();
}
