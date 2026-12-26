import assert from "node:assert/strict";

async function blockDraftStorage(page, operation) {
	await page.evaluate((method) => {
		const original = Storage.prototype[method];
		Storage.prototype[method] = function (key, ...args) {
			if (key.startsWith("tome.edit.")) {
				Storage.prototype[method] = original;
				throw new DOMException("Storage denied.", "SecurityError");
			}
			return original.call(this, key, ...args);
		};
	}, operation);
}

export async function checkOfflineNotes(page, host, channelId) {
	const panel = page.getByRole("region", { name: "Notes", exact: true });
	const button = (name) => panel.getByRole("button", { name, exact: true });
	const endpoint = `${host.url}/api/channels/${channelId}/notes`;
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	const load = async () => (await (await fetch(endpoint, { headers })).json())[0];
	const ctx = page.context();
	const text = panel.getByLabel("Note text");
	await ctx.setOffline(true);
	try {
		await text.fill("Offline note");
		await blockDraftStorage(page, "setItem");
		await button("Save on this device").click();
		await panel.getByText(/Could not save on this device/).waitFor();
		assert.equal(await text.inputValue(), "Offline note");
		await button("Save on this device").click();
		await panel.getByText("Saved on this device", { exact: true }).waitFor();
		assert.equal((await load()).notes.length, 1);
		await page.route(endpoint, (r) => r.fulfill({ status: 503, json: { error: "Notes offline" } }), { times: 1 });
	} finally {
		await ctx.setOffline(false);
	}
	await panel.getByText(/Could not sync local drafts/).waitFor();
	assert.equal((await load()).notes.length, 1);
	await button("Retry").click();
	const item = panel.getByRole("article").filter({ hasText: "Offline note" });
	await item.waitFor();
	const group = await load();
	assert.equal(group.notes.length, 2);
	await item.getByRole("button", { name: "Edit note" }).click();
	await ctx.setOffline(true);
	try {
		await text.fill("My conflicting change");
		await button("Save on this device").click();
		await panel.getByText("Saved on this device", { exact: true }).waitFor();
		const result = await fetch(endpoint, {
			headers,
			method: "POST",
			body: JSON.stringify({
				action: "edit",
				id: group.id,
				revision: group.revision,
				note: group.notes[1].id,
				text: "Changed on another device",
			}),
		});
		assert.equal(result.status, 200);
	} finally {
		await ctx.setOffline(false);
	}
	await panel.getByText(/Notes changed. Review your draft/).waitFor();
	assert.equal((await load()).notes[1].text, "Changed on another device");
	await button("Review draft").click();
	assert.equal(await text.inputValue(), "My conflicting change");
	await text.fill("Reviewed both versions");
	await page.route(endpoint, (r) => r.fulfill({ status: 503, json: { error: "Notes rejected" } }), { times: 1 });
	await button("Save note").click();
	await panel.getByText("Notes rejected").waitFor();
	assert.equal(await text.inputValue(), "Reviewed both versions");
	await blockDraftStorage(page, "removeItem");
	await button("Save note").click();
	const resolved = panel.getByRole("article").filter({ hasText: "Reviewed both versions" });
	await resolved.waitFor();
	await panel.getByText(/Note saved.*could not remove the local draft/).waitFor();
	assert.equal(await text.inputValue(), "", "A confirmed save must not be offered a second time.");
	page.once("dialog", (d) => d.accept());
	await blockDraftStorage(page, "removeItem");
	await button("Discard").click();
	await panel.getByText(/Could not discard this local draft/).waitFor();
	page.once("dialog", (d) => d.accept());
	await button("Discard").click();
	await panel.getByRole("region", { name: "Local draft" }).waitFor({ state: "hidden" });
	page.once("dialog", (d) => d.accept());
	await resolved.getByRole("button", { name: "Remove", exact: true }).click();
	await resolved.waitFor({ state: "hidden" });
	assert.equal((await load()).notes.length, 1);

	await ctx.setOffline(true);
	try {
		await text.fill("Recovered addition");
		await button("Save on this device").click();
		await panel.getByText("Saved on this device", { exact: true }).waitFor();
		await page.route(endpoint, (r) => r.fulfill({ status: 503, json: { error: "Server busy" } }), { times: 1 });
	} finally {
		await ctx.setOffline(false);
	}
	await panel.getByText(/Could not sync local drafts/).waitFor();
	await button("Review draft").click();
	await blockDraftStorage(page, "removeItem");
	await button("Add note").click();
	await panel.getByText(/Note saved.*could not remove the local draft/).waitFor();
	await button("Retry").click();
	await panel.getByRole("region", { name: "Local draft" }).waitFor({ state: "hidden" });
	const recovered = panel.getByRole("article").filter({ hasText: "Recovered addition" });
	assert.equal(await recovered.count(), 1);
	assert.equal((await load()).notes.length, 2);
	page.once("dialog", (d) => d.accept());
	await recovered.getByRole("button", { name: "Remove", exact: true }).click();
	await recovered.waitFor({ state: "hidden" });
	assert.equal((await load()).notes.length, 1);

	await text.fill("Accepted before disconnect");
	await page.route(
		endpoint,
		async (route) => {
			const saved = await route.fetch();
			assert.ok(saved.ok());
			await route.abort();
		},
		{ times: 1 },
	);
	await button("Add note").click();
	const added = panel.getByRole("article").filter({ hasText: "Accepted before disconnect" });
	await added.waitFor();
	await panel.getByText(/Check whether your note was saved/).waitFor();
	assert.ok(await button("Add note").isDisabled());
	assert.equal(await text.inputValue(), "Accepted before disconnect");
	assert.equal((await load()).notes.filter((n) => n.text === "Accepted before disconnect").length, 1);
	await button("Keep as a new note").click();
	assert.ok(await button("Add note").isEnabled());
	await button("Cancel").click();
	assert.equal(await text.inputValue(), "");
	page.once("dialog", (d) => d.accept());
	await added.getByRole("button", { name: "Remove", exact: true }).click();
	await added.waitFor({ state: "hidden" });
}
