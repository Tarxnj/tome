import { objectInbox } from "@tome/kit/objects";
import { serveProcessSamples } from "@tome/kit/workers";
import { createCallClient } from "@tome/kit/calls";
import { stepTelemetry } from "../../plugins/workspace/server/step-timing.js";
import { WorkspacePolicy, type WorkspacePolicyDocument } from "../../plugins/workspace/server/managed-policy.js";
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
import { sessionComputer, sessionCredentials, type CallHost, type HostCall } from "./session-services.js";
import type { SessionCommand, SessionEvent } from "./session-workers.js";
import { EventHub } from "../http/websocket-events.js";

function send(message: SessionEvent) {
	if (process.connected) process.send?.(message);
}

const calls = createCallClient<HostCall, string>((frame) => {
	if (!process.connected || !process.send) throw new Error("Session host disconnected.");
	process.send(frame, (error: Error | null) => {
		if (error) calls.close();
	});
});
// Only our parent process can answer these calls. The method fixes the reply type.
const call: CallHost = calls.call as CallHost;

class SessionEvents extends EventHub {
	override emit(event: ServerEvent) {
		if (event.type !== "tools.updated") send({ kind: "event", event });
	}
}

async function loadModules(dataDir: string, paths: readonly string[], contract?: string) {
	const modules = new ModuleStore(dataDir);
	const files = await Promise.all(paths.map((file) => modules.load(file)));
	const extensions = files.flatMap((file) => file.extensions);
	if (bundleContract(extensions) !== contract)
		throw new Error("Chat worker and host disagree on the extension bundle.");
	return { extensions, revisions: files.flatMap(({ loaded }) => (loaded ? [loaded] : [])) };
}

let timingEpoch = 0;
let sending = 0;
let policy: { document: WorkspacePolicyDocument } | undefined;
async function start({ settings, id, sources, sessionKey }: Extract<SessionCommand, { kind: "start" }>) {
	const { dataDir, files, disabledExtensions, maxSubagentDepth } = settings;
	const db = await TomeDb.open(dataDir, settings.isolate, id, new WorkspacePolicy(policy ?? settings.policyFile));
	const secrets = new SecretBox(sessionKey);
	db.ssh.unlock(secrets);
	const credentials = sessionCredentials(new SqliteCredentialStore(db.sqlite, secrets), (provider, signal) =>
		call({ method: "renew", provider }, signal),
	);
	const events = new SessionEvents();
	const auth = new AuthManager({
		db,
		secrets,
		credentials,
		onIdleUntil: (deadline) => send({ kind: "idleUntil", deadline }),
		allowIdleCache: (await db.getChannelByRuntimeId(id))?.startedBy !== "subagent",
	});
	await auth.init();
	const remote: ConnectedApps = {
		sources,
		invoke: (request, signal, report) => call({ method: "app", request }, signal, report),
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
		...(settings.management && {
			management: {
				invoke: (args, signal) => call({ method: "management", call: args }, signal),
				allowed: (channel) => call({ method: "canManage", channel, conversation: id }),
			},
		}),
		...(settings.preview && {
			preview: {
				open: (channelId, entry) => call({ method: "preview", channelId, entry }),
				settleWrite: (path, since) => call({ method: "settlePreview", path, since }),
			},
		}),
		requestPort: (request, signal) => call({ method: "port", request }, signal),
		requestWidget: (request, signal) => call({ method: "widget", request }, signal),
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
	let current = await loadModules(dataDir, files, settings.contract);
	let staged: typeof current | undefined;
	await runtime.init(current.extensions);
	return {
		get revisions() {
			return current.revisions;
		},
		syncProviders: () => auth.init(),
		async reload(updated: typeof sources) {
			await runtime.refreshSavedTools(undefined, updated);
			remote.sources = updated;
		},
		async modules(change: Extract<SessionCommand, { kind: "modules" }>["change"]) {
			if (change.phase === "stage") {
				staged = await loadModules(dataDir, change.files, change.contract);
				runtime.validateExtensions(staged.extensions);
				return;
			}
			const next = change.phase === "activate" ? staged : undefined;
			staged = undefined;
			if (next) {
				await runtime.refreshSavedTools(next.extensions);
				current = next;
			}
		},
		async close() {
			await runtime.close();
			await auth.close();
			events.close();
			await db.close();
		},
	};
}

const inspection = objectInbox((frame) => send({ kind: "inspection", frame }));
serveProcessSamples(inspection);
let session: Awaited<ReturnType<typeof start>> | undefined;
let control = Promise.resolve();
process.once("disconnect", () => process.exit(1));
process.on("message", (message: SessionCommand) => {
	if (message.kind === "heartbeat") return send(message);
	if (message.kind === "inspection") return inspection.receive(message.frame);
	if (message.kind === "diagnostics") {
		timingEpoch = message.epoch;
		return;
	}
	if (message.kind === "policy") {
		if (policy) policy.document = message.document;
		return;
	}
	if (message.kind === "start") {
		timingEpoch = message.epoch;
		if (message.policy) policy = { document: message.policy };
	}
	if (message.kind === "result" || message.kind === "progress") {
		calls.receive(message);
		return;
	}
	control = control
		.then(async () => {
			switch (message.kind) {
				case "check":
					await loadModules(message.dataDir, message.files, message.contract);
					process.send?.({ kind: "ready" } satisfies SessionEvent, (error: Error | null) =>
						process.exit(error ? 1 : 0),
					);
					return;
				case "start":
					session = await start(message);
					send({ kind: "ready", revisions: session.revisions });
					return;
				case "providers":
					return session?.syncProviders();
				case "reload":
					return session?.reload(message.sources).catch((error) => {
						process.emitWarning(String(error));
					});
				case "modules":
					try {
						if (!session) throw new Error("Chat worker is not ready.");
						await session.modules(message.change);
						send({
							kind: "modules",
							seq: message.seq,
							...(message.change.phase === "activate" && { revisions: session.revisions }),
						});
					} catch (error) {
						send({
							kind: "modules",
							seq: message.seq,
							error: error instanceof Error ? error.message : String(error),
						});
					}
					return;
				case "close":
					inspection.close();
					calls.close();
					await session?.close();
					process.exit(0);
			}
		})
		.catch((error) => {
			console.error(error);
			process.exit(1);
		});
});
