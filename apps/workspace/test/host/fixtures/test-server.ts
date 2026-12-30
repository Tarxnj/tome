import { closeInOrder } from "../../../src/shutdown.js";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxProvider, fauxToolCall } from "@tome/ai";
import { readSchema, ServerEventSchema, type ServerEvent } from "@tome/shared";
import { afterEach } from "vitest";
import { WebSocket } from "ws";
import { type CreateServerOptions, type TomeServerInstance, createTomeServer } from "../../../src/http/http-server.js";

export function scriptCall(name: string, args: Parameters<typeof fauxToolCall>[1], id: string) {
	return fauxToolCall(
		"codemode",
		{ code: `return await tools[${JSON.stringify(name)}](${JSON.stringify(args)})` },
		{ id },
	);
}

export const cleanups: Array<() => Promise<void>> = [];

// One test can close multiple hosts and retry locked directory removals on Windows.
afterEach(async () => {
	await closeInOrder(cleanups.splice(0).reverse());
}, 30_000);

export async function startServer(
	remote = false,
	{
		extensions = [],
		provider = "faux-a2a",
		reasoning = false,
	}: Pick<CreateServerOptions, "extensions"> & { provider?: string; reasoning?: boolean } = {},
) {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-a2a-"));
	const server = await createTomeServer({
		port: 0,
		dataDir,
		extensions,
		webDistDir: null,
		useLock: false,
		...(remote ? { phone: { port: 0, origin: "https://receiver.example", remoteTasks: true } } : {}),
	});
	cleanups.push(async () => {
		try {
			await server.close();
		} finally {
			await rm(dataDir, { recursive: true, force: true, maxRetries: 6 });
		}
	});

	const faux = fauxProvider({
		provider,
		models: [{ id: "faux-1", name: "Faux 1", reasoning }],
	});
	server.auth.models.setProvider(faux.provider);
	await server.db.updateSettings({
		defaultProvider: provider,
		defaultModel: "faux-1",
		onboardingCompleted: true,
	});

	const api = async <T = unknown>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> => {
		const res = await fetch(`${server.url}${path}`, {
			...init,
			headers: {
				"content-type": "application/json",
				"x-tome-token": server.token,
				...(init?.headers ?? {}),
			},
		});
		const text = await res.text();
		return { status: res.status, data: (text ? JSON.parse(text) : null) as T };
	};

	return { server, faux, api, dataDir: server.db.dataDir };
}

export function openEventsWs(server: TomeServerInstance): Promise<{ ws: WebSocket; events: ServerEvent[] }> {
	return new Promise((resolve, reject) => {
		const events: ServerEvent[] = [];
		const ws = new WebSocket(`${server.url.replace("http://", "ws://")}/ws/events`, [`tome-token.${server.token}`]);
		ws.on("message", (raw) => {
			events.push(readSchema(ServerEventSchema, JSON.parse(raw.toString())));
		});
		ws.once("open", () => resolve({ ws, events }));
		ws.once("error", reject);
	});
}

export async function waitFor<T>(fn: () => Promise<T | undefined> | T | undefined, timeoutMs = 8000): Promise<T> {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const val = await fn();
		if (val !== undefined) return val;
		await new Promise((r) => setTimeout(r, 35));
	}
	throw new Error("Timed out waiting for condition");
}
