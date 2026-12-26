import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, get } from "node:https";
import { enrollFromCli, relayFixture } from "./relay-fixture.ts";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
	connectRelay,
	enrollHost,
	inviteHost,
	readGrant,
	revokeHost,
	serveRelay,
	type RelayConnection,
	type RelayServer,
} from "@tome/tunnel";

it("forwards to an independent HTTPS service, survives repeated refresh and stops after revocation", async () => {
	const options = relayFixture();
	const { dir, key, ca } = options;
	const file = join(dir, "host.json");
	let gateway: RelayServer | undefined, connection: RelayConnection | undefined;
	const service = createServer((_req, res) => res.end("Hello from the local service"));
	try {
		service.setSecureContext({ cert: ca, key: readFileSync(key) });
		service.listen(0, "127.0.0.1");
		await once(service, "listening");
		const port = service.address();
		if (!port || typeof port === "string") throw new Error("Test requires a TCP listener");
		await expect(
			serveRelay({ ...options, passthrough: "localhost:4433" }).then((server) => server.close()),
		).rejects.toThrow(/hostname/);
		gateway = await serveRelay({ ...options, passthrough: "localhost" });
		const origin = `https://localhost:${gateway.port}`;
		const invitation = inviteHost(dir, origin, `https://localhost:${gateway.control}`);
		await expect(enrollHost(invitation, join(dir, "missing", "host.json"), ca)).rejects.toMatchObject({
			code: "ENOENT",
		});
		expect(await enrollFromCli("enroll", invitation, file, options.cert)).toContain("Workspace enrolled");
		await expect(enrollHost(invitation, `${file}.again`, ca)).rejects.toThrow(/already used/);
		const link = connectRelay({ grant: readGrant(file), port: port.port, ca });
		connection = link;
		expect(link.status).toBe("connecting");
		await expect.poll(() => link.status).toBe("connected");
		gateway.refresh();
		gateway.refresh();
		const body = await new Promise<string>((resolve, reject) => {
			get(origin, { ca, agent: false, signal: AbortSignal.timeout(4000) }, (res) => {
				let text = "";
				res.setEncoding("utf8");
				res.on("data", (part) => {
					text += part;
				});
				res.on("end", () => resolve(text));
				res.on("error", reject);
			}).on("error", reject);
		});
		expect(body).toBe("Hello from the local service");
		revokeHost(dir, origin);
		gateway.refresh();
		await expect.poll(() => link.status).toBe("reconnecting");
		link.close();
		expect(link.status).toBe("closed");
	} finally {
		connection?.close();
		await gateway?.close();
		service.close();
	}
});
