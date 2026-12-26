import assert from "node:assert/strict";
import { AssistantEntry, UserEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { chromium } from "playwright-core";
import { chromiumOptions, createTestHost, webDistDir } from "./browser-host.mjs";

const viewport = { width: 1360, height: 870 };
const question = "What changes should I make?";
const draft = "what about deployment";
const answer =
	"Checked each release note. Keep the upgrade guide near the top and follow it with a short list of fixes. Then list the sections that need an example. Include the migration details and give readers one way to confirm that the update worked.";
const entries = Array.from({ length: 1000 }, (_, i) => {
	const timestamp = Date.UTC(2026, 0, 1) + i * 60000;
	if (i % 2 === 0)
		return { kind: UserEntry.kind, timestamp, model: [{ role: "user", content: `Review version ${i}.`, timestamp }] };
	const text = i % 10 === 1 ? `**Version ${i}** with updated docs.` : `Version ${i} is ready.`;
	return { kind: AssistantEntry.kind, timestamp, model: [fauxAssistantMessage(text, { timestamp })] };
});

function observePage(answer) {
	const sample = { keys: [], frames: [], updates: 0, longTasks: 0, keysDuringReply: 0 };
	window.chatSample = sample;
	const latest = () => {
		const replies = document.querySelectorAll("[data-reply-prose]");
		return replies[replies.length - 1];
	};
	const onScreen = (node) => {
		if (!node?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
		const { x, y, width, height } = node.getBoundingClientRect();
		return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
	};
	function mark(name, start) {
		requestAnimationFrame(() => {
			sample[name] = performance.now() - start;
		});
	}
	function rendered(name, start, ready) {
		function check() {
			if (ready()) mark(name, start);
			else requestAnimationFrame(check);
		}
		requestAnimationFrame(check);
	}
	rendered("homeMs", 0, () => onScreen(document.querySelector('[data-intro="box"] textarea:enabled')));
	function onClick({ timeStamp }) {
		if (!sample.openMs) {
			rendered("openMs", timeStamp, () => {
				const last = latest();
				return last?.textContent === "Version 999 is ready." && onScreen(last);
			});
		} else {
			document.removeEventListener("click", onClick, true);
			rendered(
				"earlierMs",
				timeStamp,
				() => document.querySelector("[data-reply-prose]")?.textContent === "Version 841 with updated docs.",
			);
		}
	}
	document.addEventListener("click", onClick, true);

	function onKey({ key, target, timeStamp }) {
		if (!(target instanceof HTMLTextAreaElement)) return;
		if (key === "Enter") return observeReply(timeStamp);
		if (sample.firstTextMs && !sample.completeMs) sample.keysDuringReply++;
		const value = target.value + key;
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				if (target.value.startsWith(value)) sample.keys.push(performance.now() - timeStamp);
			}),
		);
	}
	document.addEventListener("keydown", onKey, true);

	function observeReply(start) {
		const tasks = new PerformanceObserver((list) => {
			sample.longTasks += list.getEntries().length;
		});
		tasks.observe({ type: "longtask" });
		let previous;
		let length = 0;
		function frame(now) {
			if (previous !== undefined) sample.frames.push(now - previous);
			previous = now;
			const node = latest();
			const text = node?.textContent;
			if (text && answer.startsWith(text) && onScreen(node)) {
				if (!length) mark("firstTextMs", start);
				if (text.length > length) sample.updates++;
				length = text.length;
				if (text === answer && node.closest("[data-message]")?.querySelector("[data-reply-actions]")) {
					mark("completeMs", start);
					sample.longTasks += tasks.takeRecords().length;
					tasks.disconnect();
					return;
				}
			}
			requestAnimationFrame(frame);
		}
		requestAnimationFrame(frame);
	}
}

function percentile(values, fraction) {
	assert.ok(values.length && values.every(Number.isFinite));
	return values.toSorted((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];
}

async function repeatNavigation(page, open, cycles) {
	const cdp = await page.context().newCDPSession(page);
	const memory = [];
	const home = page.getByRole("button", { name: "Home", exact: true });
	const saved = page.locator("[data-reply-prose]").getByText(answer, { exact: true });
	for (let round = 0; round <= cycles; round++) {
		await home.click();
		await page.locator('[data-intro="box"] textarea').waitFor();
		await open.click();
		await saved.waitFor();
		assert.equal(await saved.count(), 1);
		assert.ok((await page.locator("[data-message]").count()) <= 80);
		if (round % (cycles / 2) === 0) {
			assert.ok(await page.evaluate(() => window.chatSample.completeMs), "The tab reloaded during navigation");
			await cdp.send("HeapProfiler.collectGarbage");
			const { usedSize } = await cdp.send("Runtime.getHeapUsage");
			const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
			assert.ok(usedSize > 0 && nodes > 0 && jsEventListeners > 0, "Missing renderer counters");
			memory.push({ round, heapBytes: usedSize, nodes, jsEventListeners });
		}
	}
	return memory;
}

async function trial(browser, cycles) {
	const start = performance.now();
	const fixture = await createTestHost({ webDistDir });
	const hostMs = performance.now() - start;
	const { host } = fixture;
	try {
		const model = fauxProvider({
			provider: "timings",
			models: [{ id: "timings" }],
			tokenSize: { min: 3, max: 3 },
			tokensPerSecond: 80,
		});
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ defaultProvider: "timings", defaultModel: "timings", onboardingCompleted: true });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", opening: "Release notes" });
		const seeded = await host.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), entries);
		assert.equal(seeded.length, entries.length);
		const page = await browser.newPage({ viewport, reducedMotion: "no-preference" });
		page.setDefaultTimeout(15000);
		const errors = [];
		const deltas = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("response", (r) => {
			if (r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`);
		});
		page.on("websocket", (socket) => {
			if (!socket.url().includes("/ws/events")) return;
			socket.on("framereceived", ({ payload }) => {
				const { event } = JSON.parse(String(payload));
				if (event?.type === "stream.text_delta" && event.channelId === chat.id) deltas.push(event.delta);
			});
		});
		await page.addInitScript(observePage, answer);
		await fixture.open(page);
		await page.waitForFunction(() => window.chatSample.homeMs);
		const open = page.getByRole("complementary", { name: "Threads" }).getByRole("button", { name: /^Release notes/ });
		await open.click();
		await page.waitForFunction(() => window.chatSample.openMs);
		const rows = page.locator("[data-message]");
		assert.equal(await rows.count(), 80);
		await page.getByRole("button", { name: /Show earlier messages/ }).click();
		await page.waitForFunction(() => window.chatSample.earlierMs);
		assert.equal(await rows.count(), 160);
		await page.getByText("Review version 840.", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Jump to latest" }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-message]").length === 80);
		model.setResponses([fauxAssistantMessage(answer)]);
		const input = page.getByLabel("Message", { exact: true });
		await input.fill(question);
		await input.press("Enter");
		await page.waitForFunction(() => window.chatSample.firstTextMs);
		await input.pressSequentially(draft, { delay: 10 });
		await page.waitForFunction(
			(n) => window.chatSample.completeMs && window.chatSample.keys.length === n,
			draft.length,
		);
		const { keys, frames, ...sample } = await page.evaluate(() => window.chatSample);
		assert.equal(await input.inputValue(), draft);
		assert.equal(model.state.callCount, 1);
		assert.ok(deltas.length > 1, "Expected a streamed reply over the event socket");
		assert.equal(deltas.join(""), answer);
		assert.ok(sample.keysDuringReply > 0, "Expected typing to overlap the reply");
		assert.ok(sample.updates > 1, "Expected a partial answer before the saved reply");
		const saved = await host.runtime.getChannelDetail(chat.id, "page");
		assert.deepEqual(
			saved.messages.slice(-2).map((m) => m.content),
			[question, answer],
		);
		const memory = cycles ? await repeatNavigation(page, open, cycles) : undefined;
		await page.close();
		assert.deepEqual(errors, []);
		return {
			timings: {
				hostMs,
				...sample,
				keyP50Ms: percentile(keys, 0.5),
				keyP95Ms: percentile(keys, 0.95),
				frameP95Ms: percentile(frames, 0.95),
				frameMaxMs: Math.max(...frames),
				intervals: frames.length,
				deltas: deltas.length,
			},
			memory,
		};
	} finally {
		await fixture.dispose();
	}
}

assert.ok(!process.env.TOME_TEST_COVERAGE, "Run the benchmark against the production build");
const browser = await chromium.launch(chromiumOptions);
try {
	const trials = 5;
	const samples = [];
	const cycles = process.argv.includes("--soak") ? 200 : 20;
	let memory;
	for (let i = 0; i < trials; i++) {
		const result = await trial(browser, i === trials - 1 ? cycles : 0);
		samples.push(result.timings);
		memory = result.memory;
	}
	const metrics = {};
	for (const name of Object.keys(samples[0])) {
		const values = samples.map((row) => Number(row[name].toFixed(1)));
		metrics[name] = { median: percentile(values, 0.5), samples: values };
	}
	console.log(
		JSON.stringify({
			node: process.version,
			chromium: browser.version(),
			viewport,
			entries: entries.length,
			metrics,
			memory,
		}),
	);
} finally {
	await browser.close();
}
