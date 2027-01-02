import assert from "node:assert/strict";
import { loseQueueReceipt } from "./lost-receipt.mjs";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { collectPage, createTestHost, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

async function attach(page, name) {
	await page
		.locator('[data-slot="message-input"] input[type=file]')
		.setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(name) });
	await page.getByRole("button", { name: `Remove ${name}`, exact: true }).waitFor();
}

export async function checkMessageQueue(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const model = fauxProvider({ provider: "queue", models: [{ id: "studio", name: "Studio" }] });
	const page = await browser.newPage();
	const observer = await browser.newPage();
	for (const tab of [page, observer]) tab.setDefaultTimeout(8000);
	try {
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "queue", defaultModel: "studio" });
		const agentId = "agent-tome";
		const parent = await host.runtime.createChannel({ agentId, opening: "Site review" });
		const child = await host.runtime.createChannel({ agentId, startedBy: "subagent", parentChannelId: parent.id });
		await host.db.createSubagent({
			parentChannelId: parent.id,
			childChannelId: child.id,
			parentAgentId: agentId,
			targetAgentId: agentId,
			kind: "subagent",
			role: "Researcher",
			task: "Check the studio listings",
			readOnly: true,
		});
		await fixture.open(observer, `/channel/${parent.id}`);
		await observer.getByRole("button", { name: /^Subagents \d+$/ }).click();
		const item = "Include the ticket prices.";
		const update = "Use the latest set times.";
		for (const chat of [parent, child]) {
			const helper = chat === child;
			const gate = Promise.withResolvers();
			model.setResponses([
				async () => {
					await gate.promise;
					return fauxAssistantMessage("I checked the schedule.");
				},
				fauxAssistantMessage("The revised list is ready."),
			]);
			await page.setViewportSize({ width: helper ? 390 : 1280, height: 820 });
			const helpers = page.getByRole("button", { name: /^Subagents \d+$/ });
			const pendingCount = (count) => helpers.getByText(`${count} pending`, { exact: true });
			const openHelper = async () => {
				await helpers.click();
				const panel = page.getByRole("region", { name: "Subagent threads" });
				await panel.getByText("Researcher", { exact: true }).waitFor();
				await panel.getByRole("button", { name: "Open thread" }).click();
			};
			const back = page.getByRole("button", { name: "Back to parent conversation" });
			if (helper) {
				await openHelper();
				await back.waitFor();
			} else await fixture.open(page, `/channel/${chat.id}`);
			const field = page.getByLabel("Message", { exact: true });
			const send = async (text) => {
				await field.fill(text);
				await field.press("Enter");
			};
			const waiting = page.getByRole("region", { name: "Waiting messages" });
			const elsewhere = observer.getByRole("region", {
				name: helper ? "Waiting messages for Researcher" : "Waiting messages",
				exact: true,
			});
			try {
				await send("Check the listings.");
				const steer = page.getByRole("button", { name: "Steer now", exact: true });
				await steer.waitFor();
				const url = `${host.url}/api/channels/${chat.id}`;
				const path = `${url}/messages`;
				const oldSchedule = waiting.getByText("Check the old schedule.", { exact: true });
				const sending = page.getByRole("status").filter({ hasText: "Sending correction…" });
				const post = Promise.withResolvers();
				const receipt = Promise.withResolvers();
				await page.route(
					path,
					async (route) => {
						await post.promise;
						const response = await route.fetch();
						await receipt.promise;
						await route.fulfill({ response });
					},
					{ times: 1 },
				);
				try {
					await send("Check the old schedule.");
					await sending.getByText("Check the old schedule.", { exact: true }).waitFor();
					assert.equal(await waiting.count(), 0, "Do not report a queued message before the host receives it.");
					post.resolve();
					await oldSchedule.waitFor();
					await sending.waitFor({ state: "hidden" });
					await field.fill("Next while the first receipt is late.");
					await field.press("Alt+Enter");
					const next = waiting.getByText("Next while the first receipt is late.", { exact: true });
					await next.waitFor();
					await next.click();
					await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
					await next.waitFor({ state: "hidden" });
					await oldSchedule.click();
					await waiting.getByRole("button", { name: "Edit", exact: true }).click();
					await oldSchedule.waitFor({ state: "hidden" });
				} finally {
					post.resolve();
					receipt.resolve();
				}
				await page.getByRole("button", { name: "Send message", exact: true }).waitFor({ timeout: 3000 });
				assert.equal(await field.inputValue(), "Check the old schedule.");
				const failSend = ({ accepted, delay }) =>
					page.route(
						path,
						async (route) => {
							if (accepted) assert.ok((await route.fetch()).ok());
							await delay;
							const error = accepted ? "Queue acknowledgement lost." : "Delivery interrupted.";
							await route.fulfill({ status: 503, json: { error } });
						},
						{ times: 1 },
					);
				const lost = page.waitForRequest(path);
				await loseQueueReceipt(page, url, () => field.press("Enter"));
				await oldSchedule.click();
				await waiting.getByRole("button", { name: "Edit", exact: true }).click();
				await oldSchedule.waitFor({ state: "hidden" });
				assert.equal(await field.inputValue(), "Check the old schedule.");
				const edited = page.waitForRequest(path);
				await field.press("Enter");
				assert.notEqual(
					(await edited).postDataJSON().requestId,
					(await lost).postDataJSON().requestId,
					"Resending a withdrawn message must start a new request, even with identical text.",
				);
				await oldSchedule.click();
				await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
				await oldSchedule.waitFor({ state: "hidden" });
				if (!helper) {
					const canceled = Promise.withResolvers();
					await failSend({ accepted: true, delay: canceled.promise });
					const rejected = page.waitForResponse(path);
					try {
						await attach(page, "old.txt");
						await send("Cancel the first draft.");
						await waiting.getByText("Cancel the first draft.").click();
						await field.fill("Keep this draft.");
						const withdrawn = page.waitForResponse(`${host.url}/api/channels/${chat.id}/submissions/*`);
						await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
						assert.ok((await withdrawn).ok());
						await waiting.waitFor({ state: "hidden" });
					} finally {
						canceled.resolve();
					}
					await (await rejected).finished();
					await page.getByRole("button", { name: "Send message", exact: true }).waitFor();
					assert.deepEqual(
						{
							text: await field.inputValue(),
							files: await page.getByRole("button", { name: "Remove old.txt" }).count(),
							errors: await page.getByText("Queue acknowledgement lost.").count(),
						},
						{ text: "Keep this draft.", files: 0, errors: 0 },
					);
					await visitPage(page);
					assert.equal(await field.inputValue(), "Keep this draft.");
					assert.equal(await waiting.count(), 0);
					assert.equal(await page.getByRole("button", { name: "Remove old.txt" }).count(), 0);

					await send("Earlier draft.");
					await waiting.getByText("Earlier draft.").click();
					const delayed = Promise.withResolvers();
					await failSend({ accepted: false, delay: delayed.promise });
					try {
						const posted = page.waitForRequest(path);
						await field.fill("New request.");
						await page.getByRole("button", { name: "Send message", exact: true }).click();
						await posted;
						await waiting.getByRole("button", { name: "Edit", exact: true }).click();
						await waiting.waitFor({ state: "hidden" });
					} finally {
						delayed.resolve();
					}
					await page.getByText("Delivery interrupted.").waitFor();
					assert.equal(await field.inputValue(), "New request.\n\nEarlier draft.");
				}
				const original = page.waitForRequest(path);
				await loseQueueReceipt(page, url, async () => {
					await field.fill(item);
					await field.press("Alt+Enter");
					await page
						.getByRole("status")
						.filter({ hasText: "Sending follow-up…" })
						.getByText(item, { exact: true })
						.waitFor();
				});
				await waiting.getByText(item, { exact: true }).waitFor();
				if (helper) await visitPage(page);
				else {
					const details = `${url}?history=page`;
					const release = Promise.withResolvers();
					const hold = async (route) => {
						await release.promise;
						await route.continue();
					};
					await page.route(details, hold, { times: 1 });
					try {
						const requested = page.waitForRequest(details);
						await visitPage(page);
						await requested;
						await page.getByText("Loading conversation…", { exact: true }).waitFor();
						await page.getByRole("button", { name: "New chat", exact: true }).click();
						assert.equal(await field.inputValue(), "", "Home never receives the conversation draft.");
					} finally {
						release.resolve();
					}
					await visitPage(page, `${host.url}/channel/${chat.id}`);
				}
				await waiting.getByText(item, { exact: true }).waitFor();
				assert.equal(await field.inputValue(), item, "Keep the unconfirmed request in this tab.");
				const retry = page.waitForRequest(path);
				await field.press("Enter");
				assert.deepEqual(
					(await retry).postDataJSON(),
					(await original).postDataJSON(),
					"Retry the same follow-up after losing a receipt.",
				);
				await page.getByText("Queue acknowledgement lost.").waitFor({ state: "hidden" });
				await page.getByRole("button", { name: "Queue", exact: true }).click();
				await send(update);
				await steer.click();
				await send("Remove this request.");
				await waiting.getByText("Remove this request.", { exact: true }).click();
				await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
				await waiting.getByText("Remove this request.", { exact: true }).waitFor({ state: "hidden" });
				await waiting.getByText(update, { exact: true }).waitFor();
				await elsewhere.getByText(item, { exact: true }).waitFor();
				await elsewhere.getByText(update, { exact: true }).waitFor();
				if (helper) {
					const extra = Array.from({ length: 5 }, (_, i) => `Check section ${i + 1}`);
					for (const text of extra) {
						await field.fill(text);
						await page.getByRole("button", { name: "Send message", exact: true }).click();
						await waiting.getByText(text, { exact: true }).waitFor();
					}
					// The row can exist before ResizeObserver aligns the queue.
					await page.waitForFunction(
						function latestWaitingMessageVisible(queue) {
							return (
								queue.scrollHeight > queue.clientHeight &&
								queue.scrollHeight - queue.scrollTop - queue.clientHeight <= 1
							);
						},
						await waiting.elementHandle(),
					);
					for (const text of extra) {
						await waiting.getByText(text, { exact: true }).click();
						await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
						await waiting.getByText(text, { exact: true }).waitFor({ state: "hidden" });
					}
				}
				if (helper) {
					const upload = Promise.withResolvers();
					const uploading = page.waitForRequest("**/api/attachments");
					await page.route(
						"**/api/attachments",
						async (route) => {
							await upload.promise;
							await route.continue();
						},
						{ times: 1 },
					);
					try {
						await page.locator('[data-slot="message-input"] input[type=file]').setInputFiles({
							name: "itinerary.txt",
							mimeType: "text/plain",
							buffer: Buffer.from("Route notes"),
						});
						await uploading;
						await back.click();
						await openHelper();
						await back.waitFor();
						assert.ok(
							await page.getByRole("button", { name: "Attach files", exact: true }).isDisabled(),
							"The original upload still belongs to the helper after navigation.",
						);
					} finally {
						upload.resolve();
					}
					await page.getByRole("button", { name: "Remove itinerary.txt", exact: true }).click();
					const pending = Promise.withResolvers();
					await failSend({ accepted: false, delay: pending.promise });
					const failed = page.waitForResponse(path);
					try {
						await attach(page, "plan.txt");
						const posted = page.waitForRequest(path);
						await send("Check this plan.");
						await posted;
						await field.fill("Add the map.");
						await attach(page, "map.txt");
						await back.click();
						await pendingCount(2).waitFor();
					} finally {
						pending.resolve();
					}
					await (await failed).finished();
					assert.equal(await field.inputValue(), "", "Keep the failed message out of the parent.");
					await openHelper();
					await back.waitFor();
					assert.equal(await field.inputValue(), "Check this plan.\n\nAdd the map.");
					await page.getByRole("button", { name: "Remove plan.txt" }).click();
					await page.getByRole("button", { name: "Remove map.txt" }).click();
					await field.fill("");

					// The socket can confirm delivery before a slow POST returns.
					const ack = Promise.withResolvers();
					const sent = "Confirmed before navigation.";
					await page.route(
						path,
						async (route) => {
							const response = await route.fetch();
							await ack.promise;
							await route.fulfill({ response });
						},
						{ times: 1 },
					);
					try {
						await send(sent);
						await waiting.getByText(sent, { exact: true }).waitFor();
						await back.click();
						await pendingCount(3).waitFor();
						await openHelper();
						await back.waitFor();
						await waiting.getByText(sent, { exact: true }).click();
						assert.equal(await field.inputValue(), "", "A confirmed submission is not a new draft.");
						await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
						await waiting.getByText(sent, { exact: true }).waitFor({ state: "hidden" });
					} finally {
						ack.resolve();
					}
					// The host can withdraw an edit after the person has switched threads.
					const releaseEdit = Promise.withResolvers();
					const delayed = "Review again after the break.";
					const cancelPath = `${host.url}/api/channels/${chat.id}/submissions/*`;
					const requested = page.waitForRequest(cancelPath);
					const handled = page.waitForResponse(cancelPath);
					await page.route(
						cancelPath,
						async (route) => {
							await releaseEdit.promise;
							await route.continue();
						},
						{ times: 1 },
					);
					try {
						await send(delayed);
						await waiting.getByText(delayed, { exact: true }).click();
						await waiting.getByRole("button", { name: "Edit", exact: true }).click();
						await requested;
						await back.click();
						await pendingCount(3).waitFor();
					} finally {
						releaseEdit.resolve();
					}
					assert.ok((await handled).ok());
					await openHelper();
					await back.waitFor();
					assert.equal(await field.inputValue(), delayed, "A late edit returns to the helper that sent it.");
					// Switching in the same window must not leave the parent on its cached, empty queue.
					const draft = "Review the last change before publishing.";
					await field.fill(draft);
					await back.click();
					await pendingCount(2).waitFor();
					assert.equal(await field.inputValue(), "", "The parent never receives a helper draft.");
					await openHelper();
					await back.waitFor();
					await waiting.getByText(update, { exact: true }).waitFor();
					assert.equal(await field.inputValue(), draft, "Restore a helper draft when its conversation reopens.");
					await visitPage(page);
					await back.waitFor();
					assert.equal(await field.inputValue(), draft, "Keep this tab's draft on refresh.");
					await field.fill("");
					await observer
						.getByRole("button", { name: /^Subagents \d+$/ })
						.getByText("2 pending", { exact: true })
						.waitFor();
				}
				await visitPage(page);
				await waiting.getByText("Queued", { exact: true }).waitFor();
				await waiting.getByText("Steering", { exact: true }).waitFor();
				assert.equal(await field.inputValue(), "", "A cleared draft must stay cleared.");
				assert.equal(await waiting.getByText(item, { exact: true }).count(), 1);
				assert.equal(await waiting.getByText(update, { exact: true }).count(), 1);
				assert.ok(await waiting.evaluate((el) => el.scrollWidth <= el.clientWidth));
			} finally {
				gate.resolve();
			}
			await page.getByText("The revised list is ready.", { exact: true }).first().waitFor();
			await waiting.waitFor({ state: "hidden" });
			assert.equal(await page.getByText("Check the old schedule.", { exact: true }).count(), 0);
			assert.equal(await page.getByText("Remove this request.", { exact: true }).count(), 0);
			await elsewhere.waitFor({ state: "hidden" });
			for (const text of [item, update]) assert.equal(await page.getByText(text, { exact: true }).count(), 1);
			await collectPage(page);
		}
		const stopped = Promise.withResolvers();
		try {
			model.setResponses([
				async () => {
					await stopped.promise;
					return fauxAssistantMessage("Done.");
				},
			]);
			await page.setViewportSize({ width: 320, height: 640 });
			await fixture.open(page, `/channel/${child.id}`);
			const input = page.getByLabel("Message", { exact: true });
			await input.fill("Draft a separate itinerary.");
			await input.press("Enter");
			await page.getByRole("button", { name: "Steer now", exact: true }).waitFor();
			const extra = `Check these dates first. ${"12/04 ".repeat(40).trim()}`;
			await input.fill(extra);
			await input.press("Enter");
			const queue = page.getByRole("region", { name: "Waiting messages", exact: true });
			await queue.getByText(extra, { exact: true }).waitFor();
			await page.setViewportSize({ width: 320, height: 410 });
			await input.fill(extra);
			const picker = page.getByRole("button", { name: /^Choose model/ });
			assert.ok(
				await picker.evaluate((button) => button.getBoundingClientRect().bottom <= window.innerHeight),
				"Keep the model picker on screen above the keyboard with a queued message and a long draft.",
			);
			assert.ok((await page.getByRole("region", { name: "Conversation history" }).boundingBox())?.height);
			await page.setViewportSize({ width: 320, height: 300 });
			await picker.click({ trial: true });
			await input.fill("");
			await page.setViewportSize({ width: 320, height: 640 });
			await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
			await input.press("Escape");
			const recover = page.getByRole("region", { name: "Unsent messages" });
			await recover.getByText("Not sent", { exact: true }).waitFor();
			await page.waitForFunction(
				(text) => document.querySelector('textarea[aria-label="Message"]')?.value === text,
				extra,
			);
			await observer.getByRole("region", { name: "Waiting messages for Researcher" }).waitFor({ state: "hidden" });
			await visitPage(page);
			await recover.getByText(extra, { exact: true }).click();
			await recover.getByRole("button", { name: "Copy unsent message" }).waitFor();
			await input.fill("My existing draft");
			await recover.getByRole("button", { name: "Add to draft" }).click();
			assert.equal(await input.inputValue(), `My existing draft\n\n${extra}`);
			assert.ok(await recover.evaluate((el) => el.scrollWidth <= el.clientWidth));
			model.setResponses([fauxAssistantMessage("A fresh start.")]);
			await input.fill("Start again.");
			await input.press("Enter");
			await page.getByText("A fresh start.", { exact: true }).first().waitFor();
			await recover.waitFor({ state: "hidden" });
			assert.equal(await page.getByText(extra, { exact: true }).count(), 0);
			await collectPage(page);
		} finally {
			stopped.resolve();
		}
		const field = page.getByLabel("Message", { exact: true });
		const ending = Promise.withResolvers();
		try {
			model.setResponses([
				async () => {
					await ending.promise;
					return fauxAssistantMessage("Finished.");
				},
			]);
			await field.fill("Confirm the set times.");
			await field.press("Enter");
			await page.getByRole("button", { name: "Steer now", exact: true }).waitFor();
			const note = "Review with the venue tomorrow.";
			await field.fill(note);
			await field.press("Alt+Enter");
			await page.getByRole("region", { name: "Waiting messages" }).getByText(note, { exact: true }).waitFor();
			await field.fill("/stop");
			await field.press("Enter");
			await page.getByRole("region", { name: "Unsent messages" }).waitFor();
			await page.waitForFunction(
				(text) => document.querySelector('textarea[aria-label="Message"]')?.value === text,
				note,
				{ timeout: 2500 },
			);
			await field.fill("");
		} finally {
			ending.resolve();
		}
		const backToParent = page.getByRole("button", { name: "Back to parent conversation" });
		async function openStoppedThread(tab) {
			const panel = tab.getByRole("region", { name: "Subagent threads" });
			await panel.getByText("1 thread · 1 cancelled", { exact: true }).click();
			await panel.getByRole("button", { name: "Open thread", exact: true }).click();
		}
		await host.db.skills.upsert({
			slug: "concise",
			title: "Short",
			instructions: "Keep it brief",
			agentIds: [agentId],
			summary: "Brief",
		});
		await visitPage(page);
		await field.fill("/concise");
		await field.press("Enter");
		await page.getByRole("button", { name: "Remove skill" }).waitFor();
		await field.fill("Review before sending.");
		await host.db.skills.delete("concise");
		await visitPage(page);
		await page.getByText("/concise is no longer available. Review the draft before sending.").waitFor();
		assert.equal(await field.inputValue(), "Review before sending.");
		await field.fill("Only in this tab.");
		await backToParent.click();
		await openStoppedThread(observer);
		const otherField = observer.getByLabel("Message", { exact: true });
		await observer.getByRole("button", { name: "Back to parent conversation" }).waitFor();
		assert.equal(await otherField.inputValue(), "", "The other tab has an independent draft.");
		await page.getByRole("button", { name: /^Subagents \d+$/ }).click();
		await openStoppedThread(page);
		await backToParent.waitFor();
		assert.equal(await field.inputValue(), "Only in this tab.");
		await backToParent.click();
		await host.runtime.deleteChannel(child.id);
		await page.waitForFunction(() => !Object.values(sessionStorage).join("").includes("Only in this tab."));
		await page.addInitScript(() => {
			Object.defineProperty(window, "sessionStorage", {
				get() {
					throw new DOMException("Storage denied", "SecurityError");
				},
			});
		});
		await visitPage(page);
		await field.waitFor({ timeout: 4500 });
		await field.fill("Usable without browser storage.");
		await collectPage(page);
		await collectPage(observer);
	} finally {
		await page.unrouteAll({ behavior: "wait" });
		await page.close();
		await observer.close();
		await fixture.dispose();
	}
}
