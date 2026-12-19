import { expectPresent } from "../../../../../test/expect-present.ts";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("signs in to a remote MCP app, refreshes its grant, and reconnects after a restart and revocation", async () => {
	let origin = "";
	let challenge = "";
	let redirects = "";
	let grants = 0;
	let refreshes = 0;
	let refreshToken = "fixture-refresh";
	let revoked = false;
	let onGrant: (() => void) | undefined;
	const provider = createServer(async (req, res) => {
		let body = "";
		for await (const part of req) body += part;
		res.setHeader("content-type", "application/json");
		const json = (value: unknown, code = 200) => {
			res.statusCode = code;
			res.end(JSON.stringify(value));
		};
		if (req.url === "/.well-known/oauth-protected-resource/mcp")
			return json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
		if (req.url === "/.well-known/oauth-authorization-server")
			return json({
				issuer: origin,
				authorization_endpoint: `${origin}/authorize`,
				token_endpoint: `${origin}/token`,
				registration_endpoint: `${origin}/register`,
				code_challenge_methods_supported: ["S256"],
			});
		if (req.url === "/register") {
			const client = JSON.parse(body);
			redirects = client.redirect_uris[0];
			return json({ ...client, client_id: "agent-local" }, 201);
		}
		if (req.url === "/token") {
			const form = new URLSearchParams(body);
			if (form.get("resource") !== `${origin}/mcp` || form.get("client_id") !== "agent-local")
				return json({ error: "invalid_client" }, 400);
			const refreshing = form.get("grant_type") === "refresh_token";
			if (refreshing) {
				if (revoked || form.get("refresh_token") !== refreshToken) return json({ error: "invalid_grant" }, 400);
				refreshes++;
				if (refreshes === 1) refreshToken = "fixture-rotated";
			} else {
				if (
					form.get("redirect_uri") !== redirects ||
					createHash("sha256")
						.update(form.get("code_verifier") ?? "")
						.digest("base64url") !== challenge
				)
					return json({ error: "invalid_grant" }, 400);
				onGrant?.();
				grants++;
				revoked = false;
			}
			return json({
				token_type: "Bearer",
				access_token: "fixture-access",
				refresh_token: refreshing && refreshes > 1 ? undefined : refreshToken,
				expires_in: refreshes || grants > 1 ? 3600 : 1,
			});
		}
		if (req.url !== "/mcp" || revoked || req.headers.authorization !== "Bearer fixture-access") return json({}, 401);
		const rpc = JSON.parse(body || "{}");
		if (!rpc.id) {
			res.writeHead(202);
			res.end();
			return;
		}
		return json({
			jsonrpc: "2.0",
			id: rpc.id,
			result:
				rpc.method === "initialize"
					? {
							protocolVersion: "2025-03-26",
							capabilities: { tools: {} },
							serverInfo: { name: "Fixture", version: "1" },
						}
					: { tools: ["read_issue", "read.issue"].map((name) => ({ name, inputSchema: { type: "object" } })) },
		});
	});
	await new Promise<void>((ok) => provider.listen(0, "127.0.0.1", ok));
	const addr = provider.address();
	if (!addr || typeof addr === "string") throw new Error("Missing test port");
	origin = `http://127.0.0.1:${addr.port}`;
	const dir = await mkdtemp(join(tmpdir(), "tome-oauth-"));
	const opts = { dataDir: dir, port: 0, useLock: false, webDistDir: null };
	let host = await createTomeServer(opts);
	try {
		const app = await host.mcp.addServer({
			name: "Tracker",
			command: null,
			url: `${origin}/mcp`,
			browserSignIn: true,
			transport: "http",
			args: [],
			env: {},
			agentIds: [],
		});
		const begin = async () => {
			const res = await fetch(`${host.url}/api/apps/${app.id}/sign-in`, {
				method: "POST",
				headers: { "x-tome-token": host.token },
			});
			expect(res.status).toBe(200);
			const auth = new URL((await res.json()).url);
			challenge = expectPresent(auth.searchParams.get("code_challenge"));
			expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
			return `${auth.searchParams.get("redirect_uri")}?code=code&state=${auth.searchParams.get("state")}`;
		};
		const abandoned = await begin();
		const active = await begin();
		expect((await fetch(abandoned)).status).toBe(400);
		const result = await fetch(active);
		expect(result.headers.get("content-type")).toContain("text/html");
		expect(result.headers.get("cache-control")).toBe("no-store");
		const page = await result.text();
		expect(page).toContain("App connected");
		expect(page).toContain("Sign-in complete");
		expect((await fetch(active)).status).toBe(400);
		expect(refreshes).toBe(1);
		expect((await host.mcp.listServers())[0]?.tools[0]?.name).toBe("read_issue");
		const [group] = host.mcp.buildExtensions(async () => {
			throw new Error("Unexpected tool execution");
		});
		expect(group?.namespace?.name).toBe(`mcp__${app.slug}`);
		const names = group?.tools?.map((tool) => tool.name) ?? [];
		expect(new Set(names).size).toBe(2);
		expect(names).toContain(`${group?.namespace?.name}__read_issue`);
		const allowed = host.mcp.allowedMcpTools({ id: "test" }, await host.db.listMcpServersRaw());
		expect([...allowed.keys()].sort()).toEqual(names.toSorted());
		expect(new Set(allowed.values())).toEqual(new Set([`mcp__${app.slug}__read_issue`]));
		expect((await host.db.listMcpServersRaw())[0]?.envEnc).not.toContain("fixture-refresh");
		await host.close();
		host = await createTomeServer(opts);
		expect((await host.mcp.listServers())[0]?.status).toBe("connected");
		const now = Date.now();
		const expiry = vi.spyOn(Date, "now").mockReturnValue(now + 3600_000);
		try {
			const token = () => host.mcp.oauth.token(app.id);
			expect(await Promise.all([token(), token()])).toEqual(["fixture-access", "fixture-access"]);
			expect(refreshes).toBe(2);
			expiry.mockReturnValue(now + 7200_000);
			expect(await token()).toBe("fixture-access");
			expect(refreshes).toBe(3);
		} finally {
			expiry.mockRestore();
		}
		revoked = true;
		await host.mcp.connect(app.id);
		expect((await host.mcp.listServers())[0]?.status).toBe("error");
		expect(await (await fetch(await begin())).text()).toContain("App connected");
		expect(grants).toBe(2);
		const connectedAccount = expectPresent((await host.db.listMcpServersRaw())[0]).envEnc;
		const delayed = await begin();
		onGrant = () => host.mcp.oauth.cancel(app.id);
		expect((await fetch(delayed)).status).toBe(400);
		expect(expectPresent((await host.db.listMcpServersRaw())[0]).envEnc).toBe(connectedAccount);
		revoked = true;
		const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3600_000);
		try {
			await expect(host.mcp.callTool(app.id, "read_issue", {})).rejects.toThrow();
			const disconnected = (await host.mcp.listServers())[0];
			expect(disconnected?.status).toBe("error");
			expect(disconnected?.lastError).toContain("Sign in again");
		} finally {
			clock.mockRestore();
		}
	} finally {
		await host.close();
		provider.closeAllConnections();
		await new Promise<void>((ok) => provider.close(() => ok()));
		await rm(dir, { recursive: true, force: true });
	}
});
