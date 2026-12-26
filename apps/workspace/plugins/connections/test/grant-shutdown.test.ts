import { OAuth2Client } from "google-auth-library";
import { afterEach, expect, it, vi } from "vitest";
import { McpManager } from "../server/mcp-connections.js";
import { SecretBox } from "../../../src/security.js";
import { startServer } from "../../../test/host/fixtures/test-server.js";

afterEach(() => vi.restoreAllMocks());

async function setup(kind: "oauth" | "google") {
	const { server, dataDir } = await startServer();
	const box = new SecretBox(dataDir);
	const origin = "https://mcp.example.test";
	const url = kind === "oauth" ? `${origin}/mcp` : "https://gmailmcp.googleapis.com/mcp/v1";
	const credentials =
		kind === "oauth"
			? {
					remoteOAuth: {
						issuer: origin,
						tokenEndpoint: `${origin}/token`,
						clientId: "desktop",
						resource: url,
						access: "expired",
						refresh: "old-refresh",
						expires: 1,
						redirect: "http://127.0.0.1:34351/complete",
					},
				}
			: {
					google: { access_token: "expired", refresh_token: "old-refresh", expiry_date: 1 },
					registration: { clientId: "desktop" },
				};
	const envEnc = box.encrypt(JSON.stringify(credentials));
	const { id } = await server.db.createMcpServer({
		name: "Issues",
		slug: "issues",
		url,
		transport: "http",
		args: [],
		command: null,
		agentIds: [],
		envEnc,
	});
	const release = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const tokens = { token_type: "Bearer", access_token: "fresh", refresh_token: "new-refresh", expires_in: 3600 };
	const oauth = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
		entered.resolve();
		await release.promise;
		return Response.json(tokens);
	});
	const google = vi.spyOn(OAuth2Client.prototype, "refreshAccessToken").mockImplementation(async () => {
		entered.resolve();
		await release.promise;
		return { credentials: tokens };
	});
	const token = () => server.mcp[kind].token(id);
	const stored = async () => box.decrypt((await server.db.getMcpServer(id))?.envEnc ?? "");
	return {
		server,
		entered: entered.promise,
		release: release.resolve,
		token,
		stored,
		calls: kind === "oauth" ? oauth : google,
	};
}

it.each(["oauth", "google"] as const)("drains %s refresh before closing storage", async (kind) => {
	const app = await setup(kind);
	const pending = app.token();
	await app.entered;
	try {
		const closed = app.server.mcp.close().then(app.stored);
		setImmediate(app.release);
		expect(await closed).toContain("new-refresh");
		expect(await pending).toBe("fresh");
		expect(app.calls).toHaveBeenCalledTimes(1);
	} finally {
		app.release();
		await pending.catch(() => undefined);
	}
});

it.each(["oauth", "google"] as const)(
	"stops an unresponsive %s provider on shutdown and ignores a late token",
	async (kind) => {
		const app = await setup(kind);
		const failed = app.token().then(
			() => false,
			() => true,
		);
		await app.entered;
		try {
			const closing = app.server.mcp.close();
			expect(app.server.mcp.close()).toBe(closing);
			await closing;
			expect(await failed).toBe(true);
			await expect(app.token()).rejects.toThrow("closed");
		} finally {
			app.release();
		}
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(await app.stored()).toContain("old-refresh");
		expect(app.calls).toHaveBeenCalledTimes(1);
	},
);

it("keeps the database available through all connection cleanup even if one client fails to close", async () => {
	const { server, dataDir } = await startServer();
	const manager = new McpManager({ db: server.db, secrets: new SecretBox(dataDir) });
	const failed = new Error("Could not close");
	const events: string[] = [];
	vi.spyOn(manager.google, "close").mockRejectedValueOnce(failed);
	vi.spyOn(manager.oauth, "close").mockImplementationOnce(async () => {
		await new Promise<void>((resolve) => setImmediate(resolve));
		events.push("saved");
	});
	await expect(manager.close().finally(() => events.push("closed"))).rejects.toBe(failed);
	expect(events).toEqual(["saved", "closed"]);

	const both = new McpManager({ db: server.db, secrets: new SecretBox(dataDir) });
	const other = new Error("Provider unreachable");
	vi.spyOn(both.google, "close").mockRejectedValueOnce(failed);
	vi.spyOn(both.oauth, "close").mockRejectedValueOnce(other);
	await expect(both.close()).rejects.toMatchObject({ errors: [failed, other] });
});
