import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { definePlugin, PluginHost } from "@tome/spine";
import { createClient } from "@tome/spine/client";
import { sendJson } from "@tome/spine/http";
import { successResponse } from "@tome/spine/protocol";
import { createHostFixture } from "@tome/spine/testing";

type Request = { request: IncomingMessage; response: ServerResponse };

const status = definePlugin<void, Request>({
	name: "status",
	version: "1",
	start: () => ({
		handle({ request, response }) {
			if (request.method !== "GET" || request.url !== "/status") return false;
			sendJson(response, 200, { ok: true });
			return true;
		},
	}),
});

const fixture = await createHostFixture(async ({ host, port }) => {
	const plugins = new PluginHost<void, Request>([status]);
	await plugins.start();
	const server = createServer(async (request, response) => {
		if (!(await plugins.handle({ request, response }))) response.writeHead(404).end();
	});
	server.listen(port, host);
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing test port");
	return {
		url: `http://${host}:${address.port}`,
		async close() {
			const closed = once(server, "close");
			server.close();
			await closed;
			await plugins.close();
		},
	};
});

try {
	const client = createClient({ origin: fixture.host.url });
	assert.deepEqual(await client.requestData(successResponse, "/status"), { ok: true });
	assert.equal((await fixture.request("/other")).status, 404);
	console.log("A standalone plugin handled a request.");
} finally {
	await fixture.dispose();
}
