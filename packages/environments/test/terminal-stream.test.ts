import { describe, expect, it, vi } from "vitest";
import { terminalInput, terminalCommand, TerminalBuffer, TerminalSessions } from "../src/node/index.ts";
import { terminalWriter } from "../src/node/terminal-process.ts";
import { completeBytes } from "../src/node/terminal-stream.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("terminal byte cursors", () => {
	it("reproduces every retained window across wraps and oversized writes", () => {
		for (const size of [1, 2, 5, 7, 23, 100]) {
			const data = Buffer.from("Warm start, か, 42 × 🪐\n".repeat(8));
			const history = new TerminalBuffer(size);
			let at = 0;
			for (const length of [0, 2, 4, 3, 17, 32, 1, 81, 1, 100]) {
				const next = Math.min(data.length, at + length);
				const old = history.read();
				history.append(data.subarray(at, next));
				expect(old.bytes.equals(data.subarray(Math.max(0, at - size), at))).toBe(true);
				for (const cursor of new Set([0, Math.min(at, 5), at, next - Number(next > 0), next])) {
					const { offset, bytes, skipped } = history.read(cursor);
					expect(offset).toBe(Math.max(next - size, cursor));
					expect(skipped).toBe(offset - cursor);
					expect(history.position).toBe(next);
					expect(bytes.equals(data.subarray(offset, next))).toBe(true);
					bytes.fill(0);
				}
				at = next;
			}
		}
	});
	it("resumes at a character boundary only when the requested bytes have been lost", () => {
		const lastByte = new TerminalBuffer(1);
		lastByte.append(Buffer.from("🙂"));
		expect(lastByte.resume()).toEqual({ offset: 4, next: 4, skipped: 4, bytes: Buffer.alloc(0) });
		const data = Buffer.from("a🙂end");
		for (let start = 1; start < 6; start++) {
			const history = new TerminalBuffer(data.length - start);
			history.append(data);
			const offset = start === 1 ? 1 : 5;
			expect(history.resume()).toEqual({
				offset,
				bytes: data.subarray(offset),
				next: data.length,
				skipped: offset,
			});
			expect(history.resume(start)).toEqual(history.read(start));
		}
	});
	it("defers an unfinished UTF-8 sequence only until all its bytes have arrived", () => {
		const start = Buffer.from("cmd ");
		for (const char of ["a", "ø", "花", "🪐"]) {
			const data = Buffer.from(char);
			for (let n = 0; n <= data.length; n++) {
				const piece = Buffer.concat([start, data.subarray(0, n)]);
				const length = completeBytes(piece);
				expect(piece.toString("utf8", 0, length)).toBe(n === data.length ? `cmd ${char}` : "cmd ");
			}
		}
		const binary = Buffer.from([0xfe, 0xa0, 0x80, 0x80]);
		expect(completeBytes(binary)).toBe(binary.length);
	});
	it("rejects out of range input instead of applying it to the wrong shell", () => {
		for (const n of [-1, 0, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])
			expect(() => new TerminalBuffer(n)).toThrow(RangeError);
		const buffer = new TerminalBuffer();
		for (const n of [-1, 0.2, 1, NaN, Infinity]) expect(() => buffer.read(n)).toThrow(RangeError);
	});
});

it.skipIf(process.platform === "win32")(
	"keeps an attachment after a refused resize and returns text after binary output",
	async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-pty-"));
		const session = new TerminalSessions({
			directory: join(cwd, "sessions"),
			scope: "project",
			cwd,
			env: { PATH: process.env.PATH, HOME: cwd, SHELL: "/bin/sh", ENV: "" },
		});
		try {
			await session.open("work");
			const client = await session.connect("work");
			try {
				expect.soft(() => client.resize(-1, 32)).toThrow(/dimensions/);
				await session.send(
					"work",
					'python3 -c \'import sys; sys.stdout.buffer.write(bytes(110000)+b"OK_"+b"END\\n")\'',
					"Enter",
				);
				await expect.poll(() => session.read("work", 2), { timeout: 3000 }).toContain("OK_END");
				expect(await session.read("work")).not.toContain("\0");
				await client.write(Buffer.from("printf 'ABC_%s\\n' alive\r"));
				await expect.poll(() => session.read("work")).toContain("ABC_alive");
			} finally {
				client.detach();
				await session.close("work");
			}
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	},
	12000,
);

it("keeps a pasted character or CRLF intact across Windows terminal input frames", () => {
	const text = "X\r\n書類🙂\rπ\n";
	const paste = Buffer.from(text);
	for (let i = 0; i <= paste.length; i++) {
		const receive = terminalWriter("win32");
		const chunks = [paste.subarray(0, i), Buffer.alloc(0), paste.subarray(i)];
		expect(chunks.map(receive).join("")).toBe("X\r\n書類🙂\r\nπ\r\n");
	}
	expect(terminalInput("win32", 0, paste)).toBe("X\r\n書類🙂\r\nπ\r\n");
	expect(terminalInput("win32", 1, Buffer.alloc(4))).toBeUndefined();
});

it("uses the selected Windows command shell for new sessions only", () => {
	try {
		vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
		vi.stubEnv("ComSpec", "C:\\Windows\\System32\\cmd.exe");
		expect(terminalCommand()).toEqual(["C:\\Windows\\System32\\cmd.exe", "/d"]);
		expect(terminalCommand(["viewer.exe", "test"])).toEqual(["viewer.exe", "test"]);
		vi.stubEnv("ComSpec", undefined);
		expect(terminalCommand()).toEqual(["cmd.exe", "/d"]);
	} finally {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	}
});
