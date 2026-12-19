import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { chromium } from "playwright-core";
import { createTomeServer } from "../../../server/dist/src/http/http-server.js";

const [file, phrase] = process.argv.slice(2);
const twice = process.argv.includes("--two-turns");
assert(
	file && phrase && process.env.TOME_WHISPER_MODEL,
	"Set TOME_WHISPER_MODEL and pass a short WAV and a word to listen for.",
);
const dir = await mkdtemp(join(tmpdir(), "tome-voice-"));
let server;
try {
	server = await createTomeServer({
		port: 0,
		dataDir: dir,
		webDistDir: fileURLToPath(new URL("../../../web/dist", import.meta.url)),
	});
	const model = fauxProvider();
	server.auth.models.setProvider(model.provider);
	const { provider, id } = model.getModel();
	await server.db.updateSettings({ defaultProvider: provider, defaultModel: id, onboardingCompleted: true });
	for (const action of ["Dictate a draft", "Start voice call"]) {
		const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
		const browser = await chromium.launch({
			executablePath: process.env.CHROMIUM_BIN || "/usr/bin/chromium",
			args: [
				"--use-fake-device-for-media-stream",
				"--use-fake-ui-for-media-stream",
				`--use-file-for-fake-audio-capture=${resolve(file)}%noloop`,
				"--autoplay-policy=no-user-gesture-required",
			],
		});
		try {
			const page = await browser.newPage({ permissions: ["microphone"] });
			if (process.env.TOME_ESPEAK_CLI) {
				await page.addInitScript(() => {
					const play = HTMLMediaElement.prototype.play;
					window.spokenDurations = [];
					HTMLMediaElement.prototype.play = function () {
						this.addEventListener("ended", () => window.spokenDurations.push(this.currentTime), { once: true });
						return play.call(this);
					};
				});
			}
			await page.goto(`${server.url}/channel/${chat.id}`);
			await page.getByRole("button", { name: "Voice input" }).click();
			await page.getByText(/Whisper on your host/).waitFor();
			model.setResponses([
				fauxAssistantMessage("Speech received."),
				fauxAssistantMessage("Second request received."),
			]);
			const response = page.waitForResponse((r) => r.url().endsWith("/api/voice/transcribe"));
			await page.getByRole("button", { name: action }).click();
			const answer = await response;
			assert.equal(answer.status(), 200, await answer.text());
			const { text } = await answer.json();
			assert(text.toLowerCase().includes(phrase.toLowerCase()), "Expected word missing from transcript");
			if (action === "Dictate a draft") {
				await page.getByRole("button", { name: "Voice input" }).waitFor();
				assert.equal(await page.getByLabel("Message", { exact: true }).inputValue(), text);
				assert.equal(await server.runtime.isChannelRunning(chat.id), false);
			} else {
				await page.getByText("Speech received.", { exact: true }).first().waitFor();
				if (twice)
					await page.getByText("Second request received.", { exact: true }).first().waitFor({ timeout: 17000 });
				if (process.env.TOME_ESPEAK_CLI) {
					await page.waitForFunction((count) => window.spokenDurations.length === count, twice ? 2 : 1, {
						timeout: 7000,
					});
					const durations = await page.evaluate(() => window.spokenDurations);
					assert(durations.every((seconds) => seconds > 0.2));
					console.log("Played replies in Chromium", durations);
				}
				await page.getByRole("button", { name: "End call" }).click();
				await page.reload();
				if (twice) await page.getByText("Second request received.", { exact: true }).first().waitFor();
				await page.getByText(text, { exact: true }).first().waitFor();
				await page.getByText("Speech received.", { exact: true }).first().waitFor();
			}
			console.log("PASS", action, "with local transcription");
		} finally {
			await browser.close();
		}
	}
} finally {
	await server?.close();
	await rm(dir, { recursive: true, force: true });
}
