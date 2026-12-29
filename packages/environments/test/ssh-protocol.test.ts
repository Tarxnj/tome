import { readFileResult, readCommandResult, type FileMethod } from "../src/node/ssh-results.ts";
import { expect, it } from "vitest";
import { decodeSshRequest, decodeSshResponse, encodeSshMessage } from "../src/node/ssh-protocol.ts";

it("round trips binary data without treating objects with additional fields as bytes", () => {
	const value = [
		new Uint8Array([1, 254]),
		{ $bytes: "AQ==", label: "text" },
		{ type: "Buffer", data: [1, 2], label: "text" },
		{ type: "Buffer", data: ["keep"] },
	];
	expect(decodeSshResponse(encodeSshMessage({ kind: "return", id: 1, value }))).toEqual({
		kind: "return",
		id: 1,
		value,
	});
});

it("does not read a message property twice when a value resembles a buffer", () => {
	let reads = 0;
	const original = { type: "Buffer", data: [1, 2] };
	const value = {
		get entry() {
			return ++reads === 1 ? original : Buffer.from([3]);
		},
	};
	const wire = encodeSshMessage({ id: 9, kind: "return", value });
	expect(reads).toBe(1);
	expect(decodeSshResponse(wire)).toEqual({ id: 9, kind: "return", value: { entry: original } });
});

it("encodes only the selected bytes in a Node buffer", () => {
	const data = Buffer.from([99, 1, 2, 99]).subarray(1, 3);
	const wire = encodeSshMessage({ id: 4, op: "read", cwd: "/tmp", args: [data] });
	expect(decodeSshRequest(wire)).toEqual({ id: 4, op: "read", cwd: "/tmp", args: [new Uint8Array([1, 2])] });
});

it("keeps channel messages separate and validates their payloads", () => {
	const request = encodeSshMessage({ op: "read", cwd: "/tmp", args: [0, 8], id: 4, handle: 3 });
	expect(decodeSshRequest(request)).toEqual({ op: "read", cwd: "/tmp", args: [0, 8], id: 4, handle: 3 });
	expect(() => decodeSshResponse(request)).toThrow(TypeError);
	const output = encodeSshMessage({ id: 2, kind: "output", text: "line", info: { stream: "stdout" } });
	expect(decodeSshResponse(output)).toMatchObject({ text: "line", info: { stream: "stdout" } });
	expect(() => decodeSshRequest(output)).toThrow(TypeError);
	expect(decodeSshRequest(encodeSshMessage({ op: "cancel", id: 5 }))).toEqual({ op: "cancel", id: 5 });
});

it.each([
	null,
	{},
	{ id: 0, op: "cancel" },
	{ id: 1, op: "open", args: [] },
	{ id: 1, op: "read", cwd: ".", args: [], handle: -1 },
])("rejects malformed requests", (data) => {
	expect(() => decodeSshRequest(JSON.stringify(data))).toThrow(TypeError);
});
it.each([
	{ kind: "result", id: 1 },
	{ kind: "error", id: 1, error: {} },
	{ kind: "output", id: 1, text: "", info: { stream: "other" } },
	{
		kind: "output",
		id: 1,
		text: "",
		info: { stream: "stdout", skipped: { bytes: -1, newlines: -1, endsWithNewline: false } },
	},
	{ kind: "return", id: 1, value: { ok: true, value: { $bytes: "not-base64" } } },
	{ kind: "change", id: 2, change: { kind: "paths", paths: [2] } },
])("rejects malformed replies", (data) => {
	expect(() => decodeSshResponse(JSON.stringify(data))).toThrow(TypeError);
});

it("checks the result against the original file operation", () => {
	const bad: [FileMethod, unknown][] = [
		["readLine", { text: "abc", terminated: "false" }],
		["readBinaryFile", "text"],
		["info", { path: "p", name: "p", kind: "file", size: 1 }],
		["listDir", [{ name: "p", path: "p", kind: "other", size: 0, mtimeMs: 0 }]],
		["listFiles", { entries: [{ path: "p", kind: 1 }], truncated: false }],
		["query", { matches: [{ dir: 1, path: "p" }], scanned: 1, complete: true, truncated: false }],
		["query", { matches: [{ dir: false, path: "p", marks: ["0"] }], scanned: 1, complete: true, truncated: false }],
		["query", { matches: [{ path: "p", dir: false, marks: [-1] }], scanned: 1, complete: true, truncated: false }],
		["query", { matches: [], scanned: -1, complete: true, truncated: false }],
		["fileInfo", { name: "p", path: "p", kind: "file", size: -1, mtimeMs: 0 }],
		["scanLines", {}],
		["next", { entries: [], done: 0 }],
		["openBinaryReader", { handle: 2 }],
	];
	for (const [op, value] of bad) expect(() => readFileResult(op, { ok: true, value }, 1)).toThrow(op);
	expect(readFileResult("readLine", { ok: true }, 1)).toEqual({ ok: true, value: undefined });
	expect(readFileResult("read", { ok: true, value: new Uint8Array([1]) }, 1)).toEqual({
		ok: true,
		value: new Uint8Array([1]),
	});
	expect(readFileResult("exists", { ok: false, error: { message: "failed", code: "unrecognized" } }, 1)).toMatchObject(
		{ ok: false, error: { code: "unknown" } },
	);
});

it("keeps exit codes and known diagnostics without assigning unchecked fields", () => {
	expect(readCommandResult({ ok: true, value: { exitCode: 12, spillPath: "trace", extra: true } })).toEqual({
		ok: true,
		value: { exitCode: 12, spillPath: "trace" },
	});
	expect(readCommandResult({ ok: true, value: { exitCode: 0, outputDetached: true } })).toEqual({
		ok: true,
		value: { exitCode: 0, outputDetached: true },
	});
	expect(() => readCommandResult({ ok: true, value: { exitCode: 0, outputDetached: 1 } })).toThrow(
		"Invalid remote command",
	);
	expect(() => readCommandResult({ ok: true, value: { exitCode: 0, spillPath: 5 } })).toThrow(
		"Invalid remote command",
	);
	expect(
		readCommandResult({ ok: false, error: { message: "remote", code: "unrecognized", extra: true } }),
	).toMatchObject({ ok: false, error: { code: "unknown", message: "remote" } });
});

it("restores remote failures while keeping the affected file path", () => {
	expect(decodeSshResponse(encodeSshMessage({ id: 1, kind: "error", error: new Error("not open") }))).toMatchObject({
		id: 1,
		error: { message: "not open" },
	});
	const received = decodeSshResponse(
		JSON.stringify({
			id: 2,
			kind: "change",
			change: { kind: "failed", error: { message: "gone", code: "not_found", path: "lost.ts" } },
		}),
	);
	expect(received).toMatchObject({
		kind: "change",
		change: { kind: "failed", error: { message: "gone", path: "lost.ts" } },
	});
});

it("rejects empty result frames and accepts a cancelled watch without a path", () => {
	expect(() => readFileResult("exists", null, 1)).toThrow(/Invalid remote result/);
	expect(() => readCommandResult([])).toThrow(/Invalid remote command/);
	const change = { kind: "failed", error: { message: "cancelled", code: "aborted" } };
	expect(decodeSshResponse(JSON.stringify({ id: 17, kind: "change", change }))).toMatchObject({ change });
});
