import { copyJson, isRecord } from "../json.ts";
import { raceWithAbort } from "../platform.ts";
import { parseTerminalContent } from "./terminal-content.ts";
import { closeOnce } from "../state/observer.ts";
import type { TerminalChoice } from "./terminal-picker.ts";
import {
	launchTerminal,
	type TerminalScreen,
	type TerminalApplication,
	type TerminalOptions,
	type TerminalSize,
} from "./terminal-runner.ts";
export interface TerminalAction extends TerminalChoice {
	run(signal: AbortSignal): Promise<void>;
}
/** Only source runs inside the VM. The host supplies the data and handles input. */
export interface TerminalExtension {
	/** Override the default isolated worker from the optional @tome/codemode package. */
	readonly Sandbox?: new (options: {
		timeoutMs: number;
		memoryLimitBytes: number;
	}) => {
		execute(
			source: string,
			options: { signal: AbortSignal; store: { view: unknown; size: TerminalSize } },
		): Promise<{ ok: true; value: unknown } | { ok: false }>;
		close(): Promise<void>;
	};
	/** A JavaScript function body. Read the authorized JSON with load("view") and return a TerminalScreen. */
	readonly source: string;
	read(signal: AbortSignal): Promise<unknown>;
	submit: TerminalApplication["submit"];
	readonly actions?: readonly TerminalAction[];
	subscribe?(invalidate: () => void): () => void;
}
function screen(value: unknown, actions: ReadonlyMap<string, TerminalAction>): TerminalScreen {
	if (
		!isRecord(value) ||
		typeof value.title !== "string" ||
		typeof value.status !== "string" ||
		!Array.isArray(value.lines) ||
		value.lines.length > 4096 ||
		!value.lines.every((line) => typeof line === "string") ||
		JSON.stringify(value).length > 262144
	)
		throw new Error("Invalid terminal screen.");
	const layout = {
		title: value.title,
		lines: value.lines,
		status: value.status,
		...(value.content !== undefined && { content: parseTerminalContent(value.content) }),
	};
	if (value.actions === undefined) return layout;
	if (!Array.isArray(value.actions) || !value.actions.length || value.actions.length > actions.size)
		throw new Error("Invalid terminal action.");
	const visible = new Map<string, TerminalAction>();
	const items = value.actions.map((id: unknown) => {
		const action = typeof id === "string" ? actions.get(id) : undefined;
		if (!action || visible.has(action.id)) throw new Error("Invalid terminal action.");
		visible.set(action.id, action);
		return action;
	});
	return {
		...layout,
		picker: {
			items,
			empty: "No matching actions",
			async choose(id, signal) {
				if (id === null) return;
				const action = visible.get(id);
				if (!action) throw new Error("Invalid terminal action.");
				await action.run(signal);
			},
		},
	};
}
async function terminalSandbox(Sandbox: TerminalExtension["Sandbox"]) {
	const limits = { timeoutMs: 1500, memoryLimitBytes: 16 * 1024 * 1024 };
	if (Sandbox) return { sandbox: new Sandbox(limits) };
	const { CodemodeSandbox, loadQuickJSWasm } = await import("@tome/codemode").catch((cause: unknown) => {
		throw new Error("Cannot load the terminal renderer. Install @tome/codemode or supply Sandbox.", { cause });
	});
	return { sandbox: new CodemodeSandbox({ ...limits, drainOnClose: true }), prepare: loadQuickJSWasm };
}

export async function bindTerminalExtension(
	extension: TerminalExtension,
): Promise<TerminalApplication & { close(): Promise<void> }> {
	const { source, Sandbox } = extension;
	if (!source.trim() || source.length > 65536) throw new Error("Invalid terminal source.");
	const actions = new Map<string, TerminalAction>();
	for (const item of extension.actions ?? []) {
		if (!item.id.trim() || actions.has(item.id)) throw new Error("Invalid terminal action.");
		actions.set(item.id, {
			id: item.id,
			label: item.label,
			...(item.hint && { hint: item.hint }),
			run: item.run.bind(item),
		});
	}
	const read = extension.read.bind(extension);
	const submit = extension.submit.bind(extension);
	const subscribe = extension.subscribe?.bind(extension);
	let { sandbox, prepare } = await terminalSandbox(Sandbox);
	let last: { key: string; screen: TerminalScreen } | undefined;
	return {
		close: closeOnce(() => sandbox.close()),
		...(subscribe && { subscribe }),
		async read(signal, size = { columns: 80, rows: 24 }) {
			if (prepare) {
				await raceWithAbort(prepare(), signal);
				prepare = undefined;
			}
			signal.throwIfAborted();
			const view = copyJson(await read(signal));
			signal.throwIfAborted();
			const key = JSON.stringify([view, size]);
			if (last?.key === key) return last.screen;
			if (key.length > 262144) throw new Error("Terminal view too large.");
			const result = await sandbox.execute(source, { store: { view, size }, signal });
			signal.throwIfAborted();
			if (!result.ok) {
				if ("error" in result && isRecord(result.error) && result.error.kind === "timeout")
					throw new Error("Terminal extension timed out.");
				throw new Error("Terminal extension failed.");
			}
			last = { key, screen: screen(result.value, actions) };
			return last.screen;
		},
		submit,
	};
}
/** Render bounded views in fresh VMs without tools. The host alone handles terminal input and actions. */
export async function launchTerminalExtension(extension: TerminalExtension, options: TerminalOptions = {}) {
	if (options.signal?.aborted) return;
	await launchTerminal(await bindTerminalExtension(extension), options);
}
