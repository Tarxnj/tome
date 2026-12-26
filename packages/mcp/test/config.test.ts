import { expect, it } from "vitest";
import { readMcpFile } from "@tome/mcp/config";
it("prepares individual custom apps without granting access, expanding values or starting a program", () => {
	const args = ["", "work folder", "jobs", "one=two", 'quote"ok', "it's", "\\", String.raw`C:\Users\Ada\Project`];
	const settings = {
		mcpServers: {
			Tracker: { type: "http", url: "https://issues.example/mcp" },
			OAuth: { url: "https://docs.example/mcp", oauth: { clientId: "desktop" } },
			Local: { command: "notebook", cwd: "/Users/Ada/My Notes" },
			Reports: { command: "reports", args, env: { TOKEN: "local-secret", MODE: "read" } },
			Drafts: { url: "https://docs.example/mcp", headers: { authorization: "Bearer manual" } },
		},
	};
	expect(readMcpFile(JSON.stringify(settings))).toEqual([
		{ name: "Tracker", transport: "http", url: "https://issues.example/mcp", auth: { method: "automatic" } },
		{
			name: "OAuth",
			transport: "http",
			url: "https://docs.example/mcp",
			auth: { method: "browser", clientId: "desktop" },
		},
		{ name: "Local", transport: "stdio", command: "notebook", cwd: "/Users/Ada/My Notes", args: [], env: {} },
		{ name: "Reports", transport: "stdio", command: "reports", args, env: { TOKEN: "local-secret", MODE: "read" } },
		{
			name: "Drafts",
			transport: "http",
			url: "https://docs.example/mcp",
			auth: { method: "token", bearerToken: "manual" },
		},
	]);
	expect(readMcpFile(JSON.stringify({ servers: { Reports: { type: "stdio", command: "reports" } } }))).toEqual([
		{ name: "Reports", transport: "stdio", command: "reports", args: [], env: {} },
	]);
});
it("isolates unusable entries and reports no credentials in failures", () => {
	const invalid: unknown[] = [
		null,
		{ url: "https://a.example/mcp", command: "other" },
		{ command: "notes", args: ["\nnext"] },
		{ command: "a", env: { BAD: 12 } },
		{ command: "cmd", args: [`\${TOKEN}`] },
		{ url: "https://user:secret@example.com/mcp" },
		{ url: "https://docs.example/mcp?key=secret" },
		{ url: "http://example.com/mcp", oauth: { clientId: "local" } },
		{ url: "http://example.com", headers: { Authorization: "Bearer secret" } },
		{ url: "https://a.example/mcp", headers: { "X-Access-Key": "secret" } },
		{ url: "https://a.example", disabled: true },
		{ url: "https://a.example", type: "sse" },
		{ url: "https://a.example", agentIds: [] },
		{ command: "do", cwd: "other" },
		{ command: "do", cwd: "/workspace\nnext" },
		{ url: "https://ok.example/mcp", oauth: { clientSecret: "secret" } },
		{ url: "https://ok.example/mcp", oauth: { clientId: `\${TOKEN}` } },
		{ url: "https://ok.example/mcp", oauth: { clientId: "private" }, headers: { Authorization: "Bearer secret" } },
	];
	const settings = JSON.stringify({
		mcpServers: Object.fromEntries(
			invalid
				.map((x, i) => [String(i), x])
				.concat([["Mail", { type: "streamable-http", url: "https://ok.example/mcp" }]]),
		),
	});
	const list = readMcpFile(settings);
	expect(list.filter((entry) => "error" in entry)).toHaveLength(invalid.length);
	expect(JSON.stringify(list)).not.toMatch(/secret|TOKEN|X-Access-Key/);
	expect(list.at(-1)).toMatchObject({ name: "Mail", transport: "http" });
	for (const value of ["[", "{}", "null", '{"servers":{},"mcpServers":{"a":{}}}', '{"servers":[]}'])
		expect(() => readMcpFile(value)).toThrow(/JSON|servers|mcpServers/i);
});

it("allows browser sign-in with a loopback development server", () => {
	const result = readMcpFile(
		JSON.stringify({ servers: { notes: { url: "http://[::1]:8000/mcp", oauth: { clientId: "desktop" } } } }),
	);
	expect(result).toMatchObject([
		{ name: "notes", url: "http://[::1]:8000/mcp", auth: { method: "browser", clientId: "desktop" } },
	]);
});
