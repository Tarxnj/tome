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
