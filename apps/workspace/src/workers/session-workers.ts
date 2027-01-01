import type { Management } from "../../plugins/extension-manager/server/management-tools.js";
import type { PreviewHost } from "../../plugins/preview/server/output-watcher.js";
import type { RequestPort } from "../../plugins/execution/server/agent-ports.js";
import type { RequestWidget } from "../../plugins/attachments/server/widget-actions.js";
import type { LocalDiagnostics } from "../../plugins/workspace/server/local-diagnostics.js";
import type { WorkspacePolicy, WorkspacePolicyDocument } from "../../plugins/workspace/server/managed-policy.js";
import { createCallHandler, type CallRequest, type CallReply } from "@tome/kit/calls";
import type { LoadedModule } from "@tome/kit/protocol";
import { objectInbox } from "@tome/kit/objects";
import {
	connectProcessSamples,
	type SessionProcess,
	type WorkerModuleChange,
	type SessionSource,
} from "@tome/kit/workers";
export type { SessionProcess } from "@tome/kit/workers";
import { readWorkspaceKey } from "../storage/workspace-key.js";
import { privateWorker } from "./workspace-isolation.js";
import { fork } from "node:child_process";
import type { ChatStreamEvent } from "../../plugins/chat/server/live-reply.js";
import type { StepTiming, Builtin, ServerEvent } from "@tome/shared";
import type { ConnectedApps } from "../../plugins/connections/server/mcp-connections.js";
import { type HostCall, type RenewAccount, runHostCall, type ToolComputer } from "./session-services.js";

type WorkerSettings = {
	workspaceGuide?: string;
	dataDir: string;
	policyFile?: string;
	shortcutsFile?: string;
	isolate: boolean;
	files: readonly string[];
	contract?: string;
	maxSubagentDepth: number;
	git?: boolean;
	memory?: boolean;
	management?: boolean;
	preview: boolean;
	disabledExtensions: readonly Builtin[];
};
export type SessionCommand =
	| { kind: "check"; dataDir: string; files: readonly string[]; contract: string }
	| { kind: "heartbeat" }
	| { kind: "inspection"; frame: object }
	| { kind: "diagnostics"; epoch: number }
	| { kind: "policy"; document: WorkspacePolicyDocument }
	| { kind: "modules"; seq: number; change: WorkerModuleChange }
	| {
			kind: "start";
			sessionKey: Buffer;
			policy?: WorkspacePolicyDocument;
			epoch: number;
			settings: WorkerSettings;
			id: number;
			sources: ConnectedApps["sources"];
	  }
	| { kind: "reload"; sources: ConnectedApps["sources"] }
	| { kind: "providers" }
	| { kind: "close" }
	| CallReply<string>;

export type SessionEvent =
	| { kind: "heartbeat" }
	| { kind: "inspection"; frame: object }
	| { kind: "ready"; revisions?: LoadedModule[] }
	| { kind: "idleUntil"; deadline: number }
	| { kind: "timing"; epoch: number; entry: StepTiming }
	| { kind: "modules"; seq: number; error?: string; revisions?: LoadedModule[] }
	| { kind: "stream"; event: ChatStreamEvent }
	| { kind: "event"; event: ServerEvent }
	| { kind: "activity"; entry: Parameters<ToolComputer["recordActivity"]>[0] }
	| CallRequest<HostCall>
	| { kind: "tools" };

/** Services available to a conversation worker, including credential renewal and event delivery. */
export type SessionHost = SessionSource & {
	diagnostics?: Pick<LocalDiagnostics, "epoch" | "subscribe" | "record">;
	policy?: Pick<NonNullable<WorkspacePolicy["file"]>, "read" | "subscribe">;
	settings: WorkerSettings;
	preview?: PreviewHost;
	requestPort?: RequestPort;
	requestWidget?: RequestWidget;
	management?: Management;
	computer: ToolComputer;
	apps: ConnectedApps;
	renew: RenewAccount;
	receive(message: Extract<SessionEvent, { kind: "stream" | "event" | "tools" }>): void;
};

/** Start a worker for one conversation using the supplied host services. */
export type SessionLauncher = (conversationId: number, host: SessionHost) => SessionProcess;

/** Start a local session worker and attach it to the conversation host. */
export function launchLocalSession(id: number, host: SessionHost): SessionProcess {
	return startWorker(id, host, readWorkspaceKey(host.settings.dataDir));
}

// Keep the unlocked key off the shared settings and send it once over private IPC to each trusted worker.
export function localSessionLauncher(key: Buffer): SessionLauncher {
	return (id, host) => startWorker(id, host, key);
}

function forkWorker({ dataDir, files, isolate }: Pick<WorkerSettings, "dataDir" | "isolate" | "files">, id?: number) {
	const source = import.meta.url.endsWith(".ts");
	return fork(new URL(source ? "./session-worker.ts" : "./session-worker.js", import.meta.url), [], {
		...(isolate ? privateWorker(dataDir, id, files, source) : { execArgv: source ? ["--import", "tsx"] : [] }),
		...(id === undefined && { timeout: 30_000, killSignal: "SIGKILL" as const }),
		stdio: id === undefined ? ["ignore", "ignore", "ignore", "ipc"] : ["ignore", "inherit", "inherit", "ipc"],
		serialization: "advanced",
	});
}

// No conversation or credential key is needed to compare a fresh worker's public module declarations.
export function checkLocalModules(dataDir: string, isolate: boolean, files: readonly string[], contract: string) {
	return new Promise<void>((resolve, reject) => {
		const child = forkWorker({ dataDir, isolate, files });
		let checked = false;
		child.once("error", reject);
		child.once("message", (reply: SessionEvent) => {
			checked = reply.kind === "ready";
		});
		child.once("close", (code) => {
			if (checked && code === 0) resolve();
			else reject(new Error("The new chat worker could not load the plugins or disagrees with the host."));
		});
		child.send({ kind: "check", dataDir, files, contract } satisfies SessionCommand);
	});
}

function workerPolicy({ version, scopes: { workspace } }: WorkspacePolicyDocument): WorkspacePolicyDocument {
	return { version, scopes: workspace ? { workspace } : {} };
}

function startWorker(id: number, host: SessionHost, sessionKey: Buffer): SessionProcess {
	const child = forkWorker(host.settings, id);
	let closing: "requested" | "failed" | undefined;
	let ready = false;
	let moduleRevisions: LoadedModule[] | undefined;
	let unanswered = 0;
	const health = setInterval(() => {
		if (ready && unanswered < 2) {
			unanswered++;
			send({ kind: "heartbeat" });
			return;
		}
		process.emitWarning(`Session worker ${id} ${ready ? "stopped responding" : "timed out during startup"}.`);
		terminate();
	}, 30_000).unref();
	const terminate = () => {
		if (closing === "failed") return;
		closing = "failed";
		clearInterval(health);
		child.kill("SIGKILL");
	};
	let sequence = 0;
	let pending: { seq: number; settle(error?: string, revisions?: LoadedModule[]): void } | undefined;
	const send = (message: SessionCommand) => {
		if (child.connected)
			child.send(message, (error) => {
				if (error && child.connected) child.kill();
			});
	};
	let idleUntil = 0;
	const inbox = objectInbox((frame) => send({ kind: "inspection", frame }));
	const samples = connectProcessSamples(inbox);
	const calls = createCallHandler<HostCall, string>(async (request, signal, report) => {
		if ((request.method === "widget" || request.method === "port") && request.request.conversation !== id)
			throw new Error("This worker cannot request actions in another conversation.");
		if (
			(request.method === "management" && request.call.conversation !== id) ||
			(request.method === "canManage" && request.conversation !== id)
		)
			throw new Error("This worker cannot manage another conversation.");
		return runHostCall(host, request, signal, report);
	}, send);
	child.on("error", (error) => process.emitWarning(error));
	child.on("message", (message: SessionEvent) => {
		switch (message.kind) {
			case "idleUntil":
				idleUntil = message.deadline;
				return;
			case "inspection":
				return inbox.receive(message.frame);
			case "ready":
				if (ready || closing) return;
				moduleRevisions = message.revisions;
				ready = true;
				return;
			case "heartbeat":
				unanswered = 0;
				return;
			case "timing":
				host.diagnostics?.record(message.epoch, message.entry);
				return;
			case "modules":
				if (pending?.seq === message.seq && !closing) pending.settle(message.error, message.revisions);
				return;
			case "call":
			case "abort":
				void calls.receive(message).catch((error) => {
					process.emitWarning(error);
					if (child.connected) child.kill();
				});
				return;
			case "activity":
				host.computer.recordActivity(message.entry);
				return;
			case "stream":
				if (Number(message.event.conversationId) !== id) return;
				host.receive(message);
				return;
			default:
				host.receive(message);
		}
	});
	const unsubscribe = host.diagnostics?.subscribe((epoch) => {
		if (child.connected)
			child.send({ kind: "diagnostics", epoch } satisfies SessionCommand, (error) => {
				if (error && child.connected) process.emitWarning("Unable to update worker diagnostics.");
			});
	});
	const policy = host.policy;
	const { policyFile, shortcutsFile: _shortcuts, ...settings } = host.settings;
	const stopPolicy = policy?.subscribe(() => send({ kind: "policy", document: workerPolicy(policy.read()) }));
	const done = new Promise<boolean>((resolve) => {
		child.once("close", (code) => {
			clearInterval(health);
			unsubscribe?.();
			stopPolicy?.();
			inbox.close();
			pending?.settle("Chat worker exited during extension update.");
			calls.close();
			resolve(closing !== "requested" || code !== 0);
		});
	});
	send({
		kind: "start",
		sessionKey,
		...(policy && { policy: workerPolicy(policy.read()) }),
		epoch: host.diagnostics?.epoch ?? 0,
		settings: !policy && policyFile ? { ...settings, policyFile } : settings,
		id,
		sources: host.apps.sources,
	});
	return {
		done,
		get idleUntil() {
			return idleUntil;
		},
		get ready() {
			return ready;
		},
		get moduleRevisions() {
			return moduleRevisions;
		},
		inspect: samples.inspect,
		supportsBundles: true,
		lastActive: Date.now(),
		reload: () => send({ kind: "reload", sources: host.apps.sources }),
		async changeModules(change) {
			if (!child.connected || closing) throw new Error("Chat worker is closing.");
			if (pending) throw new Error("Chat worker is already updating extensions.");
			const seq = ++sequence;
			const { promise, resolve, reject } = Promise.withResolvers<LoadedModule[] | undefined>();
			pending = {
				seq,
				settle(error, revisions) {
					if (error === undefined) resolve(revisions);
					else reject(new Error(error));
				},
			};
			const timer = setTimeout(() => {
				reject(new Error("Chat worker timed out during extension update."));
				terminate();
			}, 10_000);
			try {
				send({ kind: "modules", seq, change });
				const revisions = await promise;
				if (change.phase === "activate") moduleRevisions = revisions;
			} finally {
				clearTimeout(timer);
				pending = undefined;
			}
		},
		syncProviders: () => send({ kind: "providers" }),
		close() {
			if (!closing) {
				closing = "requested";
				clearInterval(health);
				send({ kind: "close" });
				const force = setTimeout(terminate, 3000);
				force.unref();
				void done.then(() => clearTimeout(force));
			}
			return done;
		},
	};
}
