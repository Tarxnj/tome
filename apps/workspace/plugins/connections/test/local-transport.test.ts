import { expect, it } from "vitest";
import { LocalMcpTransport } from "../server/local-transport.js";

it("separates command logs from replies and reports malformed envelopes and handler failures", async () => {
	const child = [
		'console.log("ready");',
		'console.log(JSON.stringify({id:1,message:"starting"}));',
		'console.log(JSON.stringify({jsonrpc:"2.0",id:1,method:7}));',
		'console.log(JSON.stringify({jsonrpc:"2.0",method:"notifications/changed"}));',
		'console.log(JSON.stringify({jsonrpc:"2.0",id:1,result:"answer"}));',
		"process.stdin.resume();",
	].join("\n");
	const transport = new LocalMcpTransport(process.execPath, ["-e", child], {});
	const errors: string[] = [];
	const received: unknown[] = [];
	transport.onerror = (error) => errors.push(error.message);
	transport.onmessage = (message) => {
		if (message.method === "notifications/changed") throw new Error("listener failed");
		received.push(message);
	};
	try {
		await transport.start();
		const reply = { jsonrpc: "2.0", id: 1, result: "answer" };
		await expect.poll(() => received).toContainEqual(reply);
		expect(received).toEqual([reply]);
		expect(errors).toEqual(["Invalid JSON-RPC message from MCP server", "listener failed"]);
	} finally {
		await transport.close();
	}
});

it.each(["before", "after"])("restarts a local process %s its previous close finishes", async (when) => {
	const transport = new LocalMcpTransport(
		process.execPath,
		["-e", "setTimeout(()=>process.exit(0),1500);process.stdin.resume()"],
		{},
	);
	let closes = 0;
	transport.onclose = () => {
		closes++;
	};
	try {
		await transport.start();
		await expect(transport.start()).rejects.toThrow("already started");
		const closing = transport.close();
		if (when === "after") await closing;
		await transport.start();
		await closing;
		expect(closes).toBe(when === "after" ? 1 : 0);
	} finally {
		await transport.close();
	}
	expect(closes).toBe(when === "after" ? 2 : 1);
});

it("measures a partial message in bytes including multi-byte characters", async () => {
	const script = "process.stdout.write('界'.repeat(6*1024*1024))";
	const transport = new LocalMcpTransport(process.execPath, ["-e", script], {});
	const closed = Promise.withResolvers<void>();
	const errors: string[] = [];
	transport.onclose = closed.resolve;
	transport.onerror = (e) => errors.push(e.message);
	try {
		await transport.start();
		await closed.promise;
		expect(errors).toEqual(["MCP message exceeds the limit of 16777216 bytes."]);
		expect(transport.lastError).toBe(errors[0]);
	} finally {
		await transport.close();
	}
});

it("reports the tail of the process diagnostic when it exits by itself", async () => {
	const script = "console.error('discard'+'.'.repeat(2400)+'Missing config');process.exitCode=1";
	const transport = new LocalMcpTransport(process.execPath, ["-e", script], {});
	const exit = Promise.withResolvers<void>();
	transport.onclose = exit.resolve;
	try {
		await transport.start();
		await exit.promise;
		expect(transport.lastError).toMatch(/Missing config$/);
		expect(transport.lastError).toHaveLength(1999);
		await expect(transport.send({ jsonrpc: "2.0", method: "ping", id: 2 })).rejects.toThrow("not connected");
	} finally {
		await transport.close();
	}
});

it("retains the spawn diagnostic and permits a retry after a launch failure", async () => {
	const transport = new LocalMcpTransport("missing-command-for-tome-test", [], {});
	await expect(transport.start()).rejects.toThrow("ENOENT");
	expect(transport.lastError).toContain("ENOENT");
	await expect(transport.start()).rejects.toThrow("ENOENT");
	await transport.close();
});

it("reassembles a response across chunks and isolates observer failures on exit", async () => {
	const script = `process.stdout.write('{"jsonrpc":"2.0",');setTimeout(()=>console.log('"id":42,"result":"Ready"}'),40)`;
	const transport = new LocalMcpTransport(process.execPath, ["-e", script], {});
	const received: unknown[] = [];
	const done = Promise.withResolvers<void>();
	transport.onmessage = (m) => received.push(m);
	transport.onerror = () => {
		throw Error("failed listener");
	};
	transport.onclose = () => {
		done.resolve();
		throw Error("failed teardown");
	};
	try {
		await transport.start();
		await done.promise;
		expect(received).toEqual([{ jsonrpc: "2.0", id: 42, result: "Ready" }]);
	} finally {
		await transport.close();
	}
});

it.skipIf(process.platform === "win32")(
	"reaps a local server's helper even if it inherited the leader's pipes",
	async () => {
		const helper = [
			'process.on("SIGTERM",()=>{console.log(JSON.stringify({jsonrpc:"2.0",id:1,result:"stopping"}));process.exit(0)})',
			'process.send("ready")',
			"setTimeout(()=>process.exit(1),5000)",
		].join(";");
		const leader = [
			'const {spawn}=require("node:child_process")',
			'const child=spawn(process.execPath,["-e",' +
				JSON.stringify(helper) +
				'], {stdio:["ignore","inherit","inherit","ipc"]})',
			'child.once("message",()=>process.exit(0))',
		].join(";");
		const transport = new LocalMcpTransport(process.execPath, ["-e", leader], {});
		const done = Promise.withResolvers<void>();
		const replies: unknown[] = [];
		transport.onmessage = (message) => replies.push(message);
		transport.onclose = done.resolve;
		try {
			await transport.start();
			await done.promise;
			expect(replies).toEqual([{ jsonrpc: "2.0", id: 1, result: "stopping" }]);
		} finally {
			await transport.close();
		}
	},
);
