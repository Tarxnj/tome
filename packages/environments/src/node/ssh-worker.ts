import { backupOperation } from "./ssh-backup.ts";
import { createInterface } from "node:readline";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/kit/context";
import {
	type FileChange,
	type FileWatcher,
	type TextLineReader,
	type ShellOutputInfo,
	toError,
} from "../execution-env.ts";
import { NodeExecutionEnv } from "./local-environment.ts";
import { decodeSshRequest, encodeSshMessage, type SshRequest, type SshResponse } from "./ssh-protocol.ts";

const env = new NodeExecutionEnv({ cwd: process.cwd() });
type RemoteResource = Pick<TextLineReader, "close"> | FileWatcher;

function isResource(value: unknown, watch: boolean): value is RemoteResource {
	if (!value || typeof value !== "object") return false;
	if (!watch) return "close" in value && typeof value.close === "function" && !("stop" in value);
	return (
		"stop" in value &&
		typeof value.stop === "function" &&
		"mode" in value &&
		(value.mode === "native" || value.mode === "polling")
	);
}

const resources = new Map<number, RemoteResource>();
const active = new Map<number, AbortController>();
const send = (reply: SshResponse) => process.stdout.write(encodeSshMessage(reply));
async function serve(request: SshRequest) {
	const { id, op } = request;
	if (op === "cancel") {
		active.get(id)?.abort();
		return;
	}
	const { cwd, args, handle } = request;
	const controller = new AbortController();
	active.set(id, controller);
	try {
		if (op === "terminal") {
			if (handle !== undefined || args[0] !== "capabilities") throw new Error("This worker cannot keep a terminal.");
			send({ kind: "return", id, value: { ok: true, value: { version: 0 } } });
			return;
		}
		if (op === "backup") {
			if (handle !== undefined) throw new Error("Unexpected backup handle.");
			send({ kind: "return", id, value: { ok: true, value: await backupOperation(cwd, args, controller.signal) } });
			return;
		}
		const target = handle === undefined ? env : resources.get(handle);
		if (!target) {
			send({
				kind: "return",
				id,
				value: { ok: false, error: { code: "invalid", message: "Remote resource closed." } },
			});
			return;
		}
		env.cwd = cwd;
		if (op === "exec") {
			args[1] = {
				...Object(args[1]),
				onOutput: (text: string, _: unknown, info: ShellOutputInfo) => send({ kind: "output", id, text, info }),
			};
		}
		if (op === "watch") args.push((change: FileChange) => send({ kind: "change", id, change }));
		args.push(withAbortSignal(controller.signal, BACKGROUND_CONTEXT));
		const prototype = Object.getPrototypeOf(target);
		const methods = prototype === Object.prototype ? target : prototype;
		if (String(op) === "constructor" || !Object.hasOwn(methods, op))
			throw new Error("Unknown environment operation.");
		const method = Reflect.get(target, op);
		if (typeof method !== "function") throw new Error("Unknown environment operation.");
		const result = await Reflect.apply(method, target, args);
		if (handle !== undefined && (op === "close" || op === "stop")) resources.delete(handle);
		if (
			result &&
			typeof result === "object" &&
			"ok" in result &&
			result.ok &&
			"value" in result &&
			(op.startsWith("open") || op === "watch")
		) {
			const resource: unknown = result.value;
			if (!isResource(resource, op === "watch")) throw new Error("Invalid remote resource.");
			resources.set(id, resource);
			send({
				kind: "return",
				id,
				value: { ok: true, value: { handle: id, mode: "mode" in resource ? resource.mode : undefined } },
			});
		} else send({ kind: "return", id, value: result });
	} catch (error) {
		send({ kind: "error", id, error: toError(error) });
	} finally {
		active.delete(id);
	}
}
const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
	void serve(decodeSshRequest(line));
});
input.on("close", async () => {
	for (const operation of active.values()) operation.abort();
	await Promise.allSettled(
		[...resources.values()].map((r) => ("stop" in r ? r.stop(BACKGROUND_CONTEXT) : r.close(BACKGROUND_CONTEXT))),
	);
	await env.cleanup();
});
