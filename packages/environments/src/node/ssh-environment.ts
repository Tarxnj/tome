import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { isRecord } from "@tome/spine/json";
import { notifyObserver } from "@tome/spine/observer";
import { readFileResult, readCommandResult, type SshMethod, type FileMethod, type OpenMethod } from "./ssh-results.ts";
import { BACKGROUND_CONTEXT, type Context } from "@tome/spine/context";
import {
	err,
	ok,
	toError,
	ExecutionError,
	FileError,
	type ExecutionEnv,
	type FileChange,
	type Result,
	type ShellExecOptions,
} from "../execution-env.ts";
import { decodeSshResponse, encodeSshMessage, type SshResponse } from "./ssh-protocol.ts";

type Transport = { id: string; cwd: string; start: () => ChildProcessWithoutNullStreams };
type PendingRequest = {
	receive: (response: Exclude<SshResponse, { kind: "change" }>) => void;
	reject: (error: Error) => void;
};
const CANCEL_REPLY_MS = 1500;

// Send the bundle before the first request. A command line cannot hold the worker on Windows.
export function startWorker(body: Uint8Array, launch: (loader: string) => ChildProcessWithoutNullStreams) {
	const child = launch(`process.stdin.on("readable", function load() {
		const body = process.stdin.read(${body.byteLength});
		if (!body) return;
		process.stdin.off("readable", load);
		require("node:vm").runInThisContext(body.toString());
	})`);
	child.stdin.write(body);
	return child;
}

export function connectEnvironment({ id, cwd, start }: Transport): ExecutionEnv {
	const pending = new Map<number, PendingRequest>();
	const watchers = new Map<number, (change: FileChange) => void>();
	let connection: ChildProcessWithoutNullStreams | undefined;
	let serial = 0;
	function connect() {
		const child = start();
		let diagnostics = "";
		child.stderr.on("data", (data) => {
			diagnostics = (diagnostics + data).slice(-2048);
		});
		const fail = (error: Error) => {
			if (connection !== child) return;
			connection = undefined;
			child.kill();
			for (const work of pending.values()) work.reject(error);
			pending.clear();
			const disconnected = [...watchers.values()];
			watchers.clear();
			for (const notify of disconnected) notify({ kind: "failed", error: new FileError("unknown", error.message) });
		};
		child.once("error", fail);
		child.stdin.on("error", fail);
		child.stderr.on("error", fail);
		child.once("close", () => fail(new Error(diagnostics.trim() || "Remote environment disconnected.")));
		const output = createInterface({ input: child.stdout });
		output.on("error", fail);
		output.on("line", (line) => {
			if (connection !== child) return;
			try {
				const response = decodeSshResponse(line);
				if (response.kind === "change") watchers.get(response.id)?.(response.change);
				else pending.get(response.id)?.receive(response);
			} catch (error) {
				fail(toError(error));
			}
		});
		return child;
	}

	async function request<T>(
		op: SshMethod,
		args: unknown[],
		ctx: Context,
		decode: (reply: unknown, id: number) => T,
		handle?: number,
		output?: ShellExecOptions["onOutput"],
		notify?: (change: FileChange) => void,
	): Promise<T> {
		ctx.abortSignal?.throwIfAborted();
		connection ??= connect();
		const child = connection;
		const id = ++serial;
		const frame = encodeSshMessage({ id, op, cwd: env.cwd, ...(handle === undefined ? {} : { handle }), args });
		ctx.abortSignal?.throwIfAborted();
		const { promise, resolve, reject } = Promise.withResolvers<T>();
		let cancelTimer: ReturnType<typeof setTimeout> | undefined;
		const abort = () => {
			if (cancelTimer !== undefined) return;
			cancelTimer = setTimeout(() => {
				reject(new Error("Cancellation was not confirmed. The remote outcome is unknown."));
				if (connection !== child || !child.stdin.writable) return;
				if (op === "watch" || op.startsWith("open")) {
					const release = op === "watch" ? "stop" : "close";
					child.stdin.write(encodeSshMessage({ id: ++serial, op: release, handle: id, cwd: env.cwd, args: [] }));
				}
			}, CANCEL_REPLY_MS);
			if (connection === child && child.stdin.writable) child.stdin.write(encodeSshMessage({ id, op: "cancel" }));
		};
		pending.set(id, {
			reject,
			receive(reply) {
				if (reply.kind === "output") {
					try {
						output?.(reply.text, ctx, reply.info);
					} catch (error) {
						pending.delete(id);
						abort();
						reject(new ExecutionError("callback_error", toError(error).message));
					}
					return;
				}
				pending.delete(id);
				// Clear failed watchers before the next frame in this same chunk is delivered.
				try {
					if (reply.kind === "error") throw reply.error;
					const result = decode(reply.value, id);
					if (notify && !(isRecord(result) && result.ok === true)) watchers.delete(id);
					resolve(result);
				} catch (error) {
					watchers.delete(id);
					reject(error);
				}
			},
		});
		if (notify) watchers.set(id, (change) => notifyObserver(() => notify(change)));
		ctx.abortSignal?.addEventListener("abort", abort, { once: true });
		try {
			child.stdin.write(frame);
			return await promise;
		} catch (error) {
			watchers.delete(id);
			throw error;
		} finally {
			clearTimeout(cancelTimer);
			ctx.abortSignal?.removeEventListener("abort", abort);
			pending.delete(id);
		}
	}
	async function file<M extends FileMethod>(
		op: M,
		args: unknown[],
		ctx: Context,
		handle?: number,
		notify?: (change: FileChange) => void,
	) {
		try {
			return await request(op, args, ctx, (reply, id) => readFileResult(op, reply, id), handle, undefined, notify);
		} catch (error) {
			return {
				ok: false,
				error: new FileError(ctx.abortSignal?.aborted ? "aborted" : "unknown", toError(error).message),
			} as const;
		}
	}

	function closer(handle: number, op: "stop" | "close") {
		const original = connection;
		let closed = false;
		return async () => {
			if (closed) return;
			closed = true;
			watchers.delete(handle);
			if (connection === original) await request(op, [], BACKGROUND_CONTEXT, () => undefined, handle);
		};
	}

	async function open<T>(
		op: OpenMethod,
		args: unknown[],
		ctx: Context,
		create: (handle: number, close: (ctx: Context) => Promise<void>) => T,
	): Promise<Result<T, FileError>> {
		const opened = await file(op, args, ctx);
		if (!opened.ok) return opened;
		const { handle } = opened.value;
		return ok(create(handle, closer(handle, "close")));
	}
	const env: ExecutionEnv = {
		id,
		cwd,
		absolutePath: (p, c) => file("absolutePath", [p], c),
		joinPath: (parts, c) => file("joinPath", [parts], c),
		pathCaseSensitive: (p, c) => file("pathCaseSensitive", [p], c),
		readTextFile: (p, c) => file("readTextFile", [p], c),
		readTextLines: (p, o, c) => file("readTextLines", [p, o], c),
		readBinaryFile: (p, c) => file("readBinaryFile", [p], c),
		writeFile: (p, v, c) => file("writeFile", [p, v], c),
		appendFile: (p, v, c) => file("appendFile", [p, v], c),
		truncateFile: (p, v, c) => file("truncateFile", [p, v], c),
		flushFile: (p, c) => file("flushFile", [p], c),
		flushDir: (p, c) => file("flushDir", [p], c),
		renameFile: (from, to, c) => file("renameFile", [from, to], c),
		fileInfo: (p, c) => file("fileInfo", [p], c),
		listDir: (p, c) => file("listDir", [p], c),
		listFiles: (p, o, c) => file("listFiles", [p, o], c),
		canonicalPath: (p, c) => file("canonicalPath", [p], c),
		exists: (p, c) => file("exists", [p], c),
		createDir: (p, o, c) => file("createDir", [p, o], c),
		remove: (p, o, c) => file("remove", [p, o], c),
		createTempDir: (p, c) => file("createTempDir", [p], c),
		createTempFile: (o, c) => file("createTempFile", [o], c),
		openTextLineReader: (p, c) =>
			open("openTextLineReader", [p], c, (h, close) => ({ close, readLine: (ctx) => file("readLine", [], ctx, h) })),
		openBinaryReader: (p, o, c) =>
			open("openBinaryReader", [p, o], c, (h, close) => ({
				close,
				info: (ctx) => file("info", [], ctx, h),
				read: (offset, length, ctx) => file("read", [offset, length], ctx, h),
				scanLines: (lines, ctx) => file("scanLines", [lines], ctx, h),
			})),
		openDirReader: (p, c) =>
			open("openDirReader", [p], c, (h, close) => ({ close, next: (max, ctx) => file("next", [max], ctx, h) })),
		openFileSearch: (p, o, c) =>
			open("openFileSearch", [p, o], c, (h, close) => ({
				close,
				query: (text, options, ctx) => file("query", [text, options], ctx, h),
			})),
		async watch(targets, notify, c) {
			const opened = await file("watch", [targets], c, undefined, notify);
			if (!opened.ok) return opened;
			const { handle, mode } = opened.value;
			return ok({ mode, stop: closer(handle, "stop") });
		},
		async exec(command, options, ctx) {
			try {
				return await request("exec", [command, options], ctx, readCommandResult, undefined, options?.onOutput);
			} catch (error) {
				return err(
					error instanceof ExecutionError
						? error
						: new ExecutionError(ctx.abortSignal?.aborted ? "aborted" : "unknown", toError(error).message),
				);
			}
		},
		async cleanup() {
			const child = connection;
			if (!child) return;
			const ended = new Promise<void>((resolve) => child.once("close", () => resolve()));
			const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
			child.stdin.end();
			await ended;
			clearTimeout(timer);
		},
	};
	return env;
}
