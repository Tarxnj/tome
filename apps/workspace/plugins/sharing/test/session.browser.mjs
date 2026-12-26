import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@tome/ai";

export async function checkSessionAccess({ owner, guest, model, host, chat }) {
	const button = (page, name) => page.getByRole("button", { name, exact: true });
	const steer = owner.getByLabel("Allow Maya to steer");
	const agent = button(guest, "Agent");
	assert.equal(await agent.count(), 0);
	assert.equal(await steer.isEnabled(), false);
	model.setResponses([fauxAssistantMessage("Review the last change.")]);
	await host.runtime.sendMessage(chat.id, { content: "First version.\n".repeat(60) });
	await owner.getByLabel("Chat history for Maya").selectOption("conversation");
	await steer.check();
	await agent.click();
	const log = guest.getByRole("region", { name: "Shared agent" }).getByRole("log");
	await log.getByText(/Review the last change/).waitFor();
	await guest.waitForFunction(() => {
		const el = document.querySelector('[aria-label="Shared agent"] [role="log"]');
		return el.scrollTop > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < 2;
	});
	await log.evaluate((el) => {
		// Hold the scroll notification until the next message to simulate a delayed frame.
		el.addEventListener("scroll", (event) => event.stopImmediatePropagation(), { capture: true, once: true });
		el.scrollTop = 0;
	});
	model.setResponses([fauxAssistantMessage("Follow-up ready.")]);
	await host.runtime.sendMessage(chat.id, { content: "One more change" });
	await log.getByText(/Follow-up ready/).waitFor();
	assert.equal(await log.evaluate((el) => el.scrollTop), 0, "Reading older messages should not jump to the reply");
	await log.evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	const input = guest.getByLabel("Message the agent");
	const waiting = Promise.withResolvers();
	model.setResponses([
		async () => {
			await waiting.promise;
			return fauxAssistantMessage("First answer");
		},
		fauxAssistantMessage("New title applied."),
	]);
	try {
		await input.fill("Check the page");
		await guest.route("**/agent", (route) => route.fulfill({ status: 409, json: { error: "Agent is switching" } }), {
			times: 1,
		});
		await button(guest, "Send").click();
		await guest.getByText("Agent is switching").waitFor();
		assert.equal(await input.inputValue(), "Check the page");
		await button(guest, "Send").click();
		await button(guest, "Steer now").waitFor();
		const waitingList = guest.getByRole("region", { name: "Waiting messages" });
		await guest.route(
			"**/agent",
			async (route) => {
				const result = await route.fetch();
				assert.ok(result.ok());
				await route.fulfill({ status: 503, json: { error: "Guest receipt lost." } });
			},
			{ times: 1 },
		);
		const lost = guest.waitForRequest("**/agent");
		await input.fill("Change the old title");
		await button(guest, "Queue").click();
		await guest.getByText("Guest receipt lost.").waitFor();
		await waitingList.getByText("Change the old title").click();
		await waitingList.getByRole("button", { name: "Edit", exact: true }).click();
		await guest.getByText("Returned to your draft.").waitFor();
		assert.equal(await input.inputValue(), "Change the old title");
		await waitingList.waitFor({ state: "hidden" });
		const edited = guest.waitForRequest("**/agent");
		await button(guest, "Queue").click();
		assert.notEqual((await edited).postDataJSON().nonce, (await lost).postDataJSON().nonce);
		await guest.getByText("Follow-up queued.").waitFor();
		let queued = "Change the old title";
		for (const editFirst of [false, true]) {
			const next = editFirst ? "Check the font" : "Check the subtitle";
			await waitingList.getByText(queued).click();
			await input.fill(next);
			const sending = Promise.withResolvers();
			const editing = Promise.withResolvers();
			const path = /\/agent(?:\/withdraw)?$/;
			await guest.route(path, async (route) => {
				await (route.request().url().endsWith("/withdraw") ? editing : sending).promise;
				await route.continue();
			});
			try {
				if (editFirst) await button(waitingList, "Edit").click();
				await button(guest, "Queue").click();
				if (!editFirst) await button(waitingList, "Edit").click();
				editing.resolve();
				await guest.getByText("Returned to your draft.").waitFor();
				await waitingList.getByText(queued).waitFor({ state: "hidden" });
				sending.resolve();
				await guest.getByText("Follow-up queued.").waitFor();
			} finally {
				editing.resolve();
				sending.resolve();
				await guest.unroute(path);
			}
			assert.equal(await input.inputValue(), queued, "A later send receipt must keep the recovered draft.");
			queued = next;
		}
		await waitingList.getByText(queued).click();
		await waitingList.getByRole("button", { name: "Cancel", exact: true }).click();
		await guest.getByText("Message cancelled.").waitFor();
		await input.fill("Use a new title");
		await button(guest, "Steer now").click();
		await guest.getByText("Instruction sent.").waitFor();
		await waitingList.getByText("Use a new title", { exact: true }).waitFor();
		await owner.getByText("Last guest instruction · Maya", { exact: true }).waitFor({ timeout: 5500 });
	} finally {
		waiting.resolve();
	}
	await guest.getByText("Maya · Steer", { exact: true }).waitFor();
	await guest.getByText(/New title applied/).waitFor();
	await owner.getByText("Last guest instruction · Maya", { exact: true }).waitFor();
	const stopPermission = owner.getByLabel("Task access for Maya");
	await stopPermission.selectOption("stop");
	const pending = Promise.withResolvers();
	model.setResponses([() => pending.promise]);
	try {
		await input.fill("Check with the client");
		await button(guest, "Send").click();
		const stop = button(guest, "Stop task");
		await stop.waitFor();
		const path = "**/stop?runId=*";
		const release = Promise.withResolvers();
		await guest.route(
			path,
			async (route) => {
				await release.promise;
				await route.fulfill({ status: 503, json: { error: "Offline" } });
			},
			{ times: 1 },
		);
		try {
			const stopping = guest.waitForRequest(path);
			await stop.click();
			const stale = new URL((await stopping).url());
			assert.ok(stale.searchParams.get("runId"));
			stale.searchParams.set("runId", "earlier-turn");
			assert.equal((await guest.request.post(stale.href, { headers: { origin: stale.origin } })).status(), 409);
			assert.ok(await host.runtime.isChannelRunning(chat.id));
			assert.equal(
				await stop.isEnabled(),
				false,
				"A guest cannot stop the same run twice while awaiting its receipt",
			);
		} finally {
			release.resolve();
		}
		await guest.getByText("Could not stop this task.").waitFor();
		await stop.click();
		await stop.waitFor({ state: "detached" });
	} finally {
		pending.resolve(fauxAssistantMessage("Review complete"));
	}
	await stopPermission.selectOption("none");
	await steer.uncheck();
	await agent.waitFor({ state: "detached" });
	const workspace = (await host.db.getAgent(chat.agentId)).workspaceDir;
	await writeFile(
		join(workspace, "apply.html"),
		'<title>Try me</title><button style="width:100vw;height:100vh" onclick="document.title=\'Clicked\'">Try</button>',
	);
	const action = async (input) =>
		fetch(`${host.url}/api/channels/${chat.id}/preview/app`, {
			method: "POST",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify(input),
		});
	assert.equal((await action({ action: "start", entry: "apply.html" })).status, 200);
	const preview = owner.getByLabel("Preview for Maya");
	await preview.selectOption("read");
	await guest.route(/\/preview\/[a-f0-9-]+\?version=/, (route) => route.fulfill({ status: 503, json: {} }), {
		times: 1,
	});
	await button(guest, "Preview").click();
	await button(guest, "Reconnect preview").press("Enter");
	const image = guest.getByRole("img", { name: "Try me" });
	await image.waitFor();
	await image.evaluate((img) => img.decode());
	assert.ok(await image.evaluate((img) => img.naturalWidth > 0));
	assert.equal(await button(guest, "Interact with app").count(), 0);
	const frameRequest = /\/preview\/[a-f0-9-]+\?version=/;
	await guest.route(frameRequest, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
	const reconnect = button(guest, "Reconnect preview");
	await reconnect.waitFor();
	const freshFrame = guest.waitForRequest(frameRequest);
	await guest.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
	assert.equal(new URL((await freshFrame).url()).searchParams.get("version"), "-1");
	await image.waitFor();
	await reconnect.waitFor({ state: "hidden" });
	assert.ok(
		await image.evaluate(async (img) => {
			await img.decode();
			return img.naturalWidth > 0;
		}),
	);
	await preview.selectOption("edit");
	await button(guest, "Interact with app").click();
	await guest.getByRole("img", { name: "Clicked" }).waitFor();
	assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	const text = guest.getByLabel("Text for preview");
	await text.fill("Keep this");
	await guest.route(/\/preview\/[a-f0-9-]+$/, (route) => route.fulfill({ status: 403, json: {} }), { times: 1 });
	await button(guest, "Insert").click();
	await guest.getByText(/Could not send input/).waitFor();
	assert.equal(await text.inputValue(), "Keep this");
	await preview.selectOption("none");
	await button(guest, "Preview").waitFor({ state: "detached" });
	assert.equal(await guest.getByRole("img", { name: "Clicked" }).count(), 0);
	await action({ action: "stop" });
}
