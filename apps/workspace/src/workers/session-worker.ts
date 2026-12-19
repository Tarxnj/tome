import { stepTelemetry } from "../../plugins/workspace/server/step-timing.js";
import { ModuleStore } from "../extensions/module-store.js";
import type { ServerEvent } from "@tome/shared";
import { A2aManager } from "../../plugins/a2a/server/agent-bridge.js";
import { AuthManager } from "../../plugins/providers/server/auth-manager.js";
import { WorkspaceRuntime } from "../workspace-runtime.js";
import { bundleContract } from "../extensions/extension-bundle.js";
import { SqliteCredentialStore } from "../storage/credential-store.js";
import { TomeDb } from "../storage/database.js";
import { McpManager, type ConnectedApps } from "../../plugins/connections/server/mcp-connections.js";
import { SecretBox } from "../security.js";
import { sessionComputer, sessionCredentials, type HostCall } from "./session-services.js";
import type { SessionCommand, SessionEvent } from "./session-workers.js";
import { EventHub } from "../http/websocket-events.js";

function send(message: SessionEvent) {
	if (process.connected) process.send?.(message);
}

let next = 0;
const calls = new Map<number, (reply: Extract<SessionCommand, { kind: "result" }>) => void>();
async function call<T>(request: HostCall, signal?: AbortSignal): Promise<T> {
	signal?.throwIfAborted();
	const seq = ++next;
	const cancel = () => send({ kind: "abort", seq });
	signal?.addEventListener("abort", cancel, { once: true });
	try {
		return await new Promise<T>((resolve, reject) => {
			calls.set(seq, (reply) =>
				reply.error === undefined ? resolve(reply.result as T) : reject(new Error(reply.error)),
			);
			send({ kind: "call", seq, request });
		});
	} finally {
		calls.delete(seq);
		signal?.removeEventListener("abort", cancel);
	}
}

class SessionEvents extends EventHub {
	override emit(event: ServerEvent) {
		if (event.type !== "tools.updated") send({ kind: "event", event });
	}
}

let timingEpoch = 0;
let sending = 0;
async function start({ settings, id, sources }: Extract<SessionCommand, { kind: "start" }>) {
	const { dataDir, files, disabledExtensions, maxSubagentDepth } = settings;
	const db = await TomeDb.open(dataDir, settings.isolate, id);
	const secrets = new SecretBox(dataDir);
	const credentials = sessionCredentials(new SqliteCredentialStore(db.sqlite, secrets), (provider, signal) =>
		call<void>({ method: "renew", provider }, signal),
	);
	const events = new SessionEvents();
	const auth = new AuthManager({
		db,
		secrets,
		credentials,
		onOAuthUpdate: (session) => events.emit({ type: "oauth.updated", session }),
	});
	await auth.init();
	const remote: ConnectedApps = {
		sources,
		invoke: (request, signal) =>
			call<Awaited<ReturnType<ConnectedApps["invoke"]>>>({ method: "app", request }, signal),
	};
	const mcp = new McpManager({ db, secrets, remote });
	const runtime = new WorkspaceRuntime({
		...(settings.workspaceGuide !== undefined && { workspaceGuide: settings.workspaceGuide }),
		db,
		auth,
		events,
		mcp,
		...(settings.git !== undefined && { git: settings.git }),
		...(settings.memory !== undefined && { memory: settings.memory }),
		...(settings.preview && { preview: (channelId, entry) => call<string>({ method: "preview", channelId, entry }) }),
		disabledExtensions,
		maxSubagentDepth,
		a2a: new A2aManager({ db, secrets }),
		computer: sessionComputer(call, (entry) => send({ kind: "activity", entry })),
		session: {
			kind: "worker",
			telemetry: stepTelemetry(
				() => timingEpoch,
				(epoch, entry) => {
					if (!process.connected || !process.send || sending >= 1000) return;
					sending++;
					process.send({ kind: "timing", epoch, entry } satisfies SessionEvent, () => {
						sending--;
					});
				},
			),
			id,
			stream: (event) => send({ kind: "stream", event }),
			toolsChanged: () => send({ kind: "tools" }),
		},
	});
	const modules = new ModuleStore(dataDir);
	const load = async (paths: readonly string[], contract?: string) => {
		const extensions = (await Promise.all(paths.map((file) => modules.load(file)))).flat();
		if (bundleContract(extensions) !== contract)
			throw new Error("Chat worker and host disagree on the extension bundle.");
		return extensions;
	};
	const current = await load(files, settings.contract);
	let staged: typeof current | undefined;
	await runtime.init(current);
	return {
		syncProviders: () => auth.init(),
		async reload(updated: typeof sources) {
			remote.sources = updated;
			await runtime.refreshSavedTools();
		},
		async modules(change: Extract<SessionCommand, { kind: "modules" }>["change"]) {
			if (change.phase === "stage") {
				staged = await load(change.files, change.contract);
				runtime.validateExtensions(staged);
				return;
			}
			const next = change.phase === "activate" ? staged : undefined;
			staged = undefined;
			if (next) await runtime.refreshSavedTools(next);
		},
		async close() {
			await runtime.close();
			auth.close();
			events.close();
			await db.close();
		},
	};
}

let session: Awaited<ReturnType<typeof start>> | undefined;
let control = Promise.resolve();
process.once("disconnect", () => process.exit(1));
process.on("message", (message: SessionCommand) => {
	if (message.kind === "diagnostics") {
		timingEpoch = message.epoch;
		return;
	}
	if (message.kind === "start") timingEpoch = message.epoch;
	if (message.kind === "result") {
		calls.get(message.seq)?.(message);
		return;
	}
	control = control
		.then(async () => {
			if (message.kind === "start") session = await start(message);
			else if (message.kind === "providers") await session?.syncProviders();
			else if (message.kind === "reload")
				await session?.reload(message.sources).catch((error) => process.emitWarning(String(error)));
			else if (message.kind === "modules") {
				try {
					if (!session) throw new Error("Chat worker is not ready.");
					await session.modules(message.change);
					send({ kind: "modules", seq: message.seq });
				} catch (error) {
					send({
						kind: "modules",
						seq: message.seq,
						error: error instanceof Error ? error.message : String(error),
					});
				}
			} else {
				await session?.close();
				process.exit(0);
			}
		})
		.catch((error) => {
			console.error(error);
			process.exit(1);
		});
});
