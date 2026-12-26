import { isRecord } from "./is-record.ts";
import type { CodemodeDuring, CodemodeOutputItem } from "./sandbox/sandbox-types.ts";
import type { CodemodeWasmModule } from "./sandbox/load-wasm.ts";

export interface VmStartData {
	code: string;
	pendingNamespaces?: readonly string[];
	tools: { name: string; jsName: string; description: string }[];
	globals: { name: string; spread: boolean }[];
	memoryLimitBytes: number | undefined;
	store: Record<string, string>;
	deterministic?: { startedAt: number; seed: number };
}
export interface WorkerData extends VmStartData {
	wasm: CodemodeWasmModule;
	interrupt: SharedArrayBuffer;
}
type ScriptErrorJson = string;
export type WorkerToHostMessage =
	| { type: "call"; id: number; target: "tool" | "global"; name: string; args: string | undefined }
	| { type: "output"; item: CodemodeOutputItem }
	| { type: "done"; ok: true; value: string | undefined; writes: string; during?: CodemodeDuring }
	| { type: "done"; ok: false; error: ScriptErrorJson; during?: CodemodeDuring }
	| { type: "crash"; message: string }
	| { type: "started"; fingerprint: string }
	| { type: "idle"; seq: number; issued: number };
export type HostToWorkerMessage = {
	type: "result";
	id: number;
	ok: boolean;
	payload: string | undefined;
	seq?: number;
	now?: number;
	properties?: string;
};
function count(value: unknown) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function progress(value: unknown) {
	return isRecord(value) && count(value.seq) && count(value.issued);
}
function optionalText(value: unknown) {
	return value === undefined || typeof value === "string";
}
export function isWorkerToHostMessage(value: unknown): value is WorkerToHostMessage {
	if (!isRecord(value)) return false;
	switch (value.type) {
		case "call":
			return (
				count(value.id) &&
				(value.target === "tool" || value.target === "global") &&
				typeof value.name === "string" &&
				optionalText(value.args)
			);
		case "output": {
			const item = value.item;
			if (!isRecord(item)) return false;
			if (item.type === "text")
				return typeof item.text === "string" && (item.console === undefined || item.console === true);
			return item.type === "image" && typeof item.data === "string" && typeof item.mimeType === "string";
		}
		case "done":
			if (value.during !== undefined && !progress(value.during)) return false;
			return value.ok === true
				? optionalText(value.value) && typeof value.writes === "string"
				: value.ok === false && typeof value.error === "string";
		case "crash":
			return typeof value.message === "string";
		case "started":
			return typeof value.fingerprint === "string";
		case "idle":
			return progress(value);
		default:
			return false;
	}
}
export function isHostToWorkerMessage(value: unknown): value is HostToWorkerMessage {
	return (
		isRecord(value) &&
		value.type === "result" &&
		count(value.id) &&
		typeof value.ok === "boolean" &&
		optionalText(value.payload) &&
		optionalText(value.properties) &&
		(value.seq === undefined || count(value.seq)) &&
		(value.now === undefined || Number.isFinite(value.now))
	);
}
