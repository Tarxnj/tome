import type { SessionProcess, WorkerModuleChange, SessionSource } from "@tome/spine/workers";
export type { SessionProcess } from "@tome/spine/workers";
import { privateWorker } from "./workspace-isolation.js";
import { fork } from "node:child_process";
import type { ChatStreamEvent } from "../../plugins/chat/server/live-reply.js";
import type { Builtin, ServerEvent } from "@tome/shared";
import type { ConnectedApps } from "../../plugins/connections/server/mcp-connections.js";
import { type HostCall, type RenewAccount, runHostCall, type ToolComputer } from "./session-services.js";

type WorkerSettings = {
	workspaceGuide?: string;
	dataDir: string;
	isolate: boolean;
	files: readonly string[];
	contract?: string;
	maxSubagentDepth: number;
	git?: boolean;
	memory?: boolean;
	preview: boolean;
	disabledExtensions: readonly Builtin[];
};
export type SessionCommand =
	| { kind: "diagnostics"; epoch: number }
	| { kind: "modules"; seq: number; change: WorkerModuleChange }
	| { kind: "start"; epoch: number; settings: WorkerSettings; id: number; sources: ConnectedApps["sources"] }
	| { kind: "reload"; sources: ConnectedApps["sources"] }
	| { kind: "providers" }
	| { kind: "close" }
	| { kind: "result"; seq: number; result?: unknown; error?: string };

export type SessionEvent =
	| { kind: "timing"; epoch: number; entry: import("@tome/shared").StepTiming }
	| { kind: "modules"; seq: number; error?: string }
	| { kind: "stream"; event: ChatStreamEvent }
	| { kind: "event"; event: ServerEvent }
	| { kind: "activity"; entry: Parameters<ToolComputer["recordActivity"]>[0] }
	| { kind: "call"; seq: number; request: HostCall }
	| { kind: "abort"; seq: number }
	| { kind: "tools" };

/** Services available to a conversation worker, including credential renewal and event delivery. */
export type SessionHost = SessionSource & {
	diagnostics?: Pick<
		import("../../plugins/workspace/server/local-diagnostics.js").LocalDiagnostics,
		"epoch" | "subscribe" | "record"
	>;
	settings: WorkerSettings;
	openPreview?: import("../../plugins/preview/server/output-watcher.js").OpenPreview;
	computer: ToolComputer;
	apps: ConnectedApps;
	renew: RenewAccount;
	receive(message: Extract<SessionEvent, { kind: "stream" | "event" | "tools" }>): void;
};

/** Start a worker for one conversation using the supplied host services. */
export type SessionLauncher = (conversationId: number, host: SessionHost) => SessionProcess;

/** Start a local session worker and attach it to the conversation host. */
export function launchLocalSession(id: number, host: SessionHost): SessionProcess {
	const source = import.meta.url.endsWith(".ts");
	const child = fork(new URL(source ? "./session-worker.ts" : "./session-worker.js", import.meta.url), [], {
		...(host.settings.isolate
			? privateWorker(host.settings.dataDir, id, host.settings.files, source)
			: { execArgv: source ? ["--import", "tsx"] : [] }),
		stdio: ["ignore", "inherit", "inherit", "ipc"],
		serialization: "advanced",
	});
	const calls = new Map<number, AbortController>();
	let sequence = 0;
	let pending: { seq: number; settle(error?: string): void } | undefined;
	const send = (message: SessionCommand) => {
		if (child.connected)
			child.send(message, (error) => {
				if (error && child.connected) child.kill();
			});
	};
	child.on("error", (error) => process.emitWarning(error));
	child.on("message", (message: SessionEvent) => {
		switch (message.kind) {
			case "timing":
				host.diagnostics?.record(message.epoch, message.entry);
				return;
			case "modules":
				if (pending?.seq === message.seq) pending.settle(message.error);
				return;
			case "call": {
				const { seq, request } = message;
				const controller = new AbortController();
				calls.set(seq, controller);
				void runHostCall(host, request, controller.signal)
					.then(
						(result) => send({ kind: "result", seq, result }),
						(error) =>
							send({ kind: "result", seq, error: error instanceof Error ? error.message : String(error) }),
					)
					.finally(() => calls.delete(seq));
				return;
			}
			case "abort":
				calls.get(message.seq)?.abort();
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
	let closing = false;
	const done = new Promise<boolean>((resolve) => {
		child.once("close", (code) => {
			unsubscribe?.();
			pending?.settle("Chat worker exited during extension update.");
			for (const controller of calls.values()) controller.abort();
			resolve(!closing || code !== 0);
		});
	});
	send({
		kind: "start",
		epoch: host.diagnostics?.epoch ?? 0,
		settings: host.settings,
		id,
		sources: host.apps.sources,
	});
	return {
		done,
		supportsBundles: true,
		lastActive: Date.now(),
		reload: () => send({ kind: "reload", sources: host.apps.sources }),
		changeModules(change) {
			return new Promise<void>((resolve, reject) => {
				if (!child.connected || closing) return reject(new Error("Chat worker is closing."));
				const seq = ++sequence;
				const timer = setTimeout(() => {
					child.kill("SIGKILL");
					pending?.settle("Chat worker timed out during extension update.");
				}, 10_000);
				pending = {
					seq,
					settle(error) {
						clearTimeout(timer);
						pending = undefined;
						if (error !== undefined) reject(new Error(error));
						else resolve();
					},
				};
				send({ kind: "modules", seq, change });
			});
		},
		syncProviders: () => send({ kind: "providers" }),
		close() {
			if (!closing) {
				closing = true;
				send({ kind: "close" });
				const force = setTimeout(() => child.kill("SIGKILL"), 3000);
				force.unref();
				void done.then(() => clearTimeout(force));
			}
			return done;
		},
	};
}
