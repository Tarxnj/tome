import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, getCurrentSystemPrompt, getCurrentTools } from "@tome/ai";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { createTomeServer, type TomeServerInstance, type CreateServerOptions } from "../../src/http/http-server.js";

export function useChatHost() {
	let dir: string;
	let server: TomeServerInstance | undefined;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "tome-chat-"));
	});
	async function stop() {
		await server?.close();
		server = undefined;
	}
	afterEach(async () => {
		await stop();
		rmSync(dir, { recursive: true, force: true });
	});
	async function start(options: Partial<CreateServerOptions> = {}) {
		const live = await createTomeServer({ port: 0, dataDir: dir, useLock: false, webDistDir: null, ...options });
		server = live;
		const faux = fauxProvider({
			provider: "chat-fixture",
			models: [{ id: "studio", name: "Studio", reasoning: true }],
		});
		live.auth.models.setProvider(faux.provider);
		await live.db.updateSettings({
			defaultProvider: "chat-fixture",
			defaultModel: "studio",
			onboardingCompleted: true,
		});
		const call = (path: string, init: RequestInit = {}) =>
			fetch(live.url + path, { ...init, headers: { "x-tome-token": live.token, ...init.headers } });
		return { live, faux, call };
	}
	async function currentCapabilities(
		{ live, faux }: Awaited<ReturnType<typeof start>>,
		channelId: string,
		submit: () => Promise<unknown> = () =>
			live.runtime.sendMessage(channelId, { content: "Which actions are available?" }),
	) {
		let captured: { prompt: string; tools: string[] } | undefined;
		faux.setResponses([
			(context) => {
				captured = {
					prompt: getCurrentSystemPrompt(context.messages),
					tools: getCurrentTools(context.messages)
						.map((tool) => tool.name)
						.sort(),
				};
				return fauxAssistantMessage("Checked.");
			},
		]);
		await submit();
		return vi.waitFor(
			async () => {
				if (!captured || (await live.runtime.isChannelRunning(channelId)))
					throw new Error("Waiting for the model request");
				const listed =
					captured.prompt
						.match(/^Available tools: (.+)\.$/m)?.[1]
						?.split(", ")
						.sort() ?? [];
				expect(listed).toEqual(captured.tools);
				return captured;
			},
			{ timeout: 8000 },
		);
	}
	return { start, stop, currentCapabilities, directory: () => dir };
}
