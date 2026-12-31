import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { tmpdir } from "node:os";
import { expect, it, onTestFinished, vi } from "vitest";
import { NodeExecutionEnv, SshMachine, TerminalSessions, type AttachedShell } from "../src/node/index.ts";
import { connectEnvironment } from "../src/node/ssh-environment.ts";
import { registerRemoteTerminals } from "../src/node/ssh-terminal.ts";

const cwd = "/workspace";
const scope = "project";
const history = 128 * 1024;
const capabilities = { version: 1, history, idleSeconds: 1800 };
const replay = { instance: "a".repeat(32), end: 0, offset: 0, skipped: 0, columns: 80, rows: 24 };
const success = (value: unknown) => ({ ok: true, value });
const unsupported = { ok: false, error: { code: "invalid", message: "Unknown environment operation" } };

function terminals(
	request: (args: unknown[]) => Promise<unknown>,
	attach: Parameters<typeof registerRemoteTerminals>[1] = async () => {
		throw new Error("Unexpected attachment.");
	},
) {
	const remote = new NodeExecutionEnv({ cwd });
	registerRemoteTerminals(remote, attach, request);
	return { remote, shells: new TerminalSessions({ scope, cwd, remote }) };
}

it("offers attach-only tmux arguments for an older worker and refuses local or invalid targets", async () => {
	const { shells } = terminals(async () => unsupported);
	expect(await shells.backend()).toBe("tmux");
	const host = new SshMachine({ host: "lab" });
	const target = shells.remoteAttachment("build");
	expect(host.terminal(cwd, target).at(-1)).toMatch(
		/tmux -L tome-[0-9a-f]{32} -f \/dev\/null attach-session -t =build$/,
	);
	expect(() => host.terminal(cwd, { ...target, attachOnly: "work:1" })).toThrow(/session/);
	await expect(shells.close("build", replay.instance)).rejects.toThrow(/identity/);
	const local = new TerminalSessions({ scope, cwd: tmpdir(), directory: tmpdir() });
	expect(await local.backend()).toBe("service");
	expect(() => local.remoteAttachment("build")).toThrow(/remote terminal/);
});

it("retries a failed negotiation, only falling back for a known older protocol", async () => {
	const replies = [
		null,
		{ ok: true },
		{ ok: false, error: null },
		{ ok: false, error: { code: "busy", message: "Busy" } },
		success({ ...capabilities, version: 2 }),
		success({ ...capabilities, history: 1 }),
		success({ ...capabilities, idleSeconds: 60 }),
		success(capabilities),
	];
	const { shells } = terminals(async () => replies.shift());
	for (const message of [
		/Invalid SSH/,
		/Invalid SSH/,
		/Invalid SSH/,
		/Busy/,
		/Unsupported/,
		/Unsupported/,
		/Unsupported/,
	])
		await expect(shells.backend()).rejects.toThrow(message);
	expect(await shells.backend()).toBe("worker");
	await expect(shells.close("build", "changed")).rejects.toThrow(/identity/);
});

it("keeps local variables out of open requests and propagates operation failures", async () => {
	const request = vi.fn(async ([action]: unknown[]) =>
		action === "capabilities" ? success(capabilities) : action === "open" ? success({}) : unsupported,
	);
	const { shells, remote } = terminals(request);
	await expect(shells.open("build")).rejects.toThrow(/open response/);
	expect(request.mock.calls[1]?.[0]).toEqual(["open", { name: "build", scope: expect.any(String) }]);
	await expect(shells.read("build")).rejects.toThrow(/Unknown environment/);
	remote.cwd = "/moved";
	await expect(shells.connect("build")).rejects.toThrow(/folder changed/);
});

it("rejects incomplete or inconsistent terminal byte windows on a plain text read", async () => {
	const invalid = [
		{ bytes: "" },
		{ bytes: new Uint8Array(history + 1), end: history + 1 },
		{ offset: null },
		{ end: 1 },
		{ skipped: null },
		{ offset: -1, end: -1 },
		{ offset: 3, end: 3, skipped: 1 },
		{ instance: "changed" },
	];
	const { shells } = terminals(async ([action]) =>
		success(action === "capabilities" ? capabilities : { ...replay, bytes: new Uint8Array(), ...invalid.shift() }),
	);
	while (invalid.length) await expect(shells.read("build")).rejects.toThrow(/terminal/i);
});

function attachment(info = replay, frames: number[] = [], continuation: number[] = []) {
	return terminals(
		async () => success(capabilities),
		async () => {
			const child = spawn(process.execPath, [
				"-e",
				`process.stdin.once("data", () => {
					console.log(process.argv[1]);
					process.stdout.write(Buffer.from(process.argv[2],"hex"));
					// Windows keeps the output pipe open while this peer is still reading stdin.
					const end = () => process.stdout.write(Buffer.from(process.argv[3], "hex"), () => process.exit(0));
					if (process.argv[3]) process.stdin.once("data", end);
					else end();
				});`,
				JSON.stringify(info),
				Buffer.from(frames).toString("hex"),
				Buffer.from(continuation).toString("hex"),
			]);
			onTestFinished(() => {
				child.kill();
			});
			return child;
		},
	).shells;
}
async function read(view: AttachedShell) {
	const result: Uint8Array[] = [];
	for await (const chunk of view.output) result.push(chunk);
	return Buffer.concat(result).toString("utf8");
}

it("rejects changed session identities and impossible attachment lengths before forwarding input", async () => {
	await expect(attachment().connect("build", { instance: "b".repeat(32), offset: 0 })).rejects.toThrow(/identity/);
	await expect(attachment({ ...replay, instance: "bad" }).connect("build")).rejects.toThrow(/identity/);
	await expect(attachment({ ...replay, end: history + 1 }).connect("build")).rejects.toThrow(/history/);
});

it("distinguishes clean exit from premature EOF or a truncated replay", async () => {
	const view = await attachment({ ...replay, end: 1 }, [0, 0, 0, 1, 65, 0, 0, 0, 0]).connect("test");
	await expect(view.write(new Uint8Array(65537))).rejects.toThrow(/64 KiB/);
	expect(await read(view)).toBe("A");
	view.resize(100, 40);
	for (const frames of [[], [0, 0, 0, 1], [0, 0, 0, 1, 65], [0, 0, 0, 0]]) {
		const ended = await attachment({ ...replay, end: 1 }, frames).connect("test");
		await expect(read(ended)).rejects.toThrow(/disconnected/);
	}
	await expect(read(await attachment(replay, [0, 2, 0, 1]).connect("test"))).rejects.toThrow(/frame too large/);
});

it("closes a viewer that finishes opening after the remote environment was cleaned up", async () => {
	const opening = Promise.withResolvers<ChildProcessWithoutNullStreams>();
	const started = Promise.withResolvers<void>();
	const remote = connectEnvironment({
		id: "private",
		cwd,
		start: () =>
			spawn(process.execPath, [
				"-e",
				`process.stdin.once("data", request => {
			console.log(JSON.stringify({kind:"return", id:JSON.parse(request).id, value:${JSON.stringify(success(capabilities))}}));
		});`,
			]),
		attach: () => {
			started.resolve();
			return opening.promise;
		},
	});
	onTestFinished(() => remote.cleanup());
	const shells = new TerminalSessions({ scope, cwd, remote });
	await shells.backend();
	const attached = shells.connect("test");
	await started.promise;
	await remote.cleanup();
	const child = spawn(process.execPath, [
		"-e",
		`process.stdin.once("data",()=>console.log('${JSON.stringify(replay)}'))`,
	]);
	onTestFinished(() => {
		child.kill();
	});
	opening.resolve(child);
	await expect(attached).rejects.toThrow(/disconnected/);
	expect(child.killed).toBe(true);
});

it("reassembles a partial length and data after receiving more input", async () => {
	const shells = attachment({ ...replay, end: 3 }, [0, 0, 0, 1, 65, 0, 0], [0, 2, 66, 67, 0, 0, 0, 0]);
	const view = await shells.connect("test");
	const received: string[] = [];
	for await (const chunk of view.output) {
		received.push(Buffer.from(chunk).toString("utf8"));
		if (received.length === 1) await view.write(Buffer.from("go"));
	}
	expect(received).toEqual(["A", "BC"]);
});

async function connectedStream() {
	const child = spawn(process.execPath, [
		"-e",
		`
    process.stdin.once("data", () => {
      console.log('${JSON.stringify(replay)}');
      process.stdin.once("data", () => process.stdout.write(Buffer.alloc(4)));
    });
  `,
	]);
	onTestFinished(() => {
		child.kill();
	});
	const { shells } = terminals(
		async () => success(capabilities),
		async () => child,
	);
	const view = await shells.connect("build");
	return { child, view };
}

it("reports a failed input write without resending it to a new viewer", async () => {
	const { child, view } = await connectedStream();
	const error = new Error("Terminal pipe closed during input");
	const send = vi.spyOn(child.stdin, "_write").mockImplementationOnce((_bytes, _encoding, done) => done(error));
	await expect(view.write(Buffer.from("pwd\n"))).rejects.toBe(error);
	await expect(view.write(Buffer.from("pwd\n"))).rejects.toThrow(/disconnected/);
	expect(send).toHaveBeenCalledOnce();
});

it("rejects a transport that decodes binary terminal frames as text", async () => {
	const { child, view } = await connectedStream();
	child.stdout.setEncoding("utf8");
	await view.write(Buffer.from("test"));
	await expect(read(view)).rejects.toThrow(/Expected terminal bytes/);
});
