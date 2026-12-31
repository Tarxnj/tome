import { CodemodeSandbox } from "@tome/codemode";
import { setImmediate as tick } from "node:timers/promises";
import { createPluginHttpHandler, PluginHttpRouter } from "@tome/kit/http/plugins";
import { discoverTerminals, terminalCatalog, type PublishedTerminal } from "@tome/kit/terminal";
import { expect, it, vi } from "vitest";
import { terminal } from "./fixtures/terminal.ts";

const source =
	'return {title:"System",lines:[load("view"),typeof process+" "+typeof fetch+" "+typeof require],status:"Done"}';
const origin = "https://example.test";
const url = `${origin}/terminal`;
function host(
	definitions: PublishedTerminal[] = [{ name: "system", source }],
	allow = (principal: string, name: string) => principal === "owner" || name === "system",
) {
	const http = terminalCatalog(definitions, allow);
	const router = new PluginHttpRouter([{ http, plugin: "demo", revision: 1, invoke: (use) => use() }]);
	const handle = createPluginHttpHandler(
		{ origin, authenticate: (request) => request.headers.get("authorization") ?? undefined },
		router,
	);
	return (request: Request) => handle(request);
}
const credentials = { authorization: "guest" };
const local = { Sandbox: CodemodeSandbox, read: async () => "Public summary" };

it("rejects blank, malformed Unicode and over-budget sources before publishing", () => {
	for (const source of [" ", "\ud800", "家".repeat(22_000)]) {
		expect(() => host([{ name: "system", source }])).toThrow("Invalid terminal source");
	}
});

it("requires permission and a separate confirmation to submit text from a remote view", async () => {
	const submit = vi.fn(async (_text: string, _signal: AbortSignal) => {});
	for (const canSend of [false, true]) {
		const send = host([{ name: "system", source, submit: canSend }]);
		const [remote] = await discoverTerminals({ url, send, headers: credentials });
		if (!remote) throw new Error("Expected an entry.");
		const io = terminal();
		if (canSend) await expect(remote.launch(local, io)).rejects.toThrow("needs permission");
		const done = remote.launch({ ...local, submit }, io);
		const waitFor = (text: string) => vi.waitFor(() => expect(io.frames().split("\x1b[2J").at(-1)).toContain(text));
		try {
			await waitFor("Public summary");
			io.input.write("send a note\r");
			await waitFor(canSend ? "system · send a note" : "read-only");
			expect(submit).not.toHaveBeenCalled();
			if (canSend) {
				io.input.write("\x1b[B\r");
				await waitFor("Public summary");
				expect(submit).toHaveBeenCalledExactlyOnceWith("send a note", expect.any(AbortSignal));
			}
		} finally {
			io.input.write("\x03");
			await done;
		}
	}
});

it("discovers only admitted views and verifies every fetch, even a pinned source request", async () => {
	const send = host([
		{ name: "system", source },
		{ name: "owner-panel", source },
	]);
	const urlFor = (headers: HeadersInit) => discoverTerminals({ url, headers, send });
	await expect(urlFor({})).rejects.toThrow(/401/);
	const entries = await urlFor(credentials);
	expect(entries.map((entry) => entry.name)).toEqual(["system"]);
	const privileged = (await urlFor({ authorization: "owner" })).at(1);
	if (!privileged) throw new Error("Missing authorized entry.");
	const response = await send(new Request(`${url}/owner-panel/${privileged.digest}`, { headers: credentials }));
	expect(response.status).toBe(404);
	const io = terminal();
	await entries[0]?.launch(local, { ...io, mode: "plain" });
	expect(io.frames()).toContain("Public summary");
	expect(io.frames()).toContain("undefined undefined undefined");
	expect(io.input.isRaw).toBe(false);
	expect(io.frames()).not.toContain("guest");
});

it("rejects insecure catalogs before sending authentication, aborts downloads and refuses mixed revisions", async () => {
	const send = vi.fn(host());
	for (const address of ["http://example.test", "https://x:y@example.test", `${url}?secret=1`, `${url}#bad`])
		await expect(discoverTerminals({ url: address, send })).rejects.toThrow();
	expect(send).not.toHaveBeenCalled();
	const [extension] = await discoverTerminals({ url, send, headers: credentials });
	if (!extension) throw new Error("Expected an entry.");
	expect(send.mock.calls[0]?.[0].redirect).toBe("error");
	const read = vi.fn();
	const io = terminal();
	send.mockImplementationOnce(async () => new Response(`${source} `));
	await expect(extension.launch({ read }, io)).rejects.toThrow(/integrity/i);
	send.mockImplementationOnce(async () => new Response("a".repeat(65537)));
	await expect(extension.launch({ ...local, read }, io)).rejects.toThrow(/too large/i);
	send.mockImplementationOnce(async () => new Response(Uint8Array.of(255)));
	await expect(extension.launch({ ...local, read }, io)).rejects.toThrow();
	const abort = new AbortController();
	const cancel = vi.fn();
	send.mockImplementationOnce(async () => new Response(new ReadableStream({ cancel })));
	const loading = extension.launch({ ...local, read }, { ...io, signal: abort.signal });
	await new Promise<void>((resolve) => setImmediate(resolve));
	abort.abort();
	await expect(loading).rejects.toThrow();
	expect(cancel).toHaveBeenCalledOnce();
	expect(io.input.isRaw).toBe(false);
	expect(read).not.toHaveBeenCalled();
});

it("requires a granted action, defaults to cancellation and rechecks authority at confirmation", async () => {
	const send = vi.fn(
		host([
			{
				name: "system",
				source: 'return {title:"Stats",lines:["Update"],status:"Ready",actions:["refresh"]}',
				actions: ["refresh"],
			},
		]),
	);
	const [remote] = await discoverTerminals({ url, send, headers: credentials });
	if (!remote) throw new Error("Expected an entry.");
	const io = terminal();
	const run = vi.fn(async () => {});
	await expect(remote.launch(local, io)).rejects.toThrow(/refresh/);
	const ready = remote.launch(
		{ ...local, actions: [{ id: "refresh", label: "Refresh settings", hint: "Read latest", run }] },
		io,
	);
	const waitForScreen = (text: string) =>
		vi.waitFor(() => expect(io.frames().split("\x1b[2J").at(-1)).toContain(text));
	try {
		await waitForScreen("Refresh settings");
		io.input.write("\r");
		await waitForScreen("Allow action");
		io.input.write("\r");
		await waitForScreen("Ready");
		expect(run).not.toHaveBeenCalled();
		io.input.write("\r");
		await waitForScreen("Allow action");
		io.input.write("\x1b[B\r");
		await waitForScreen("Ready");
		expect(run).toHaveBeenCalledOnce();
		io.input.write("\r");
		await waitForScreen("Allow action");
		send.mockImplementationOnce(async () => new Response(null, { status: 503 }));
		io.input.write("\x1b[B\r");
		await waitForScreen("503");
		expect(run).toHaveBeenCalledOnce();
		io.input.write("\r");
		await waitForScreen("Allow action");
		send.mockImplementationOnce(async () => new Response(null, { status: 403 }));
		io.input.write("\x1b[B\r");
		await vi.waitFor(() => expect(io.frames()).toContain("403"));
		expect(run).toHaveBeenCalledOnce();
	} finally {
		io.input.write("\x03");
		await ready;
	}
	expect(io.input.isRaw).toBe(false);
});

it("stops an interrupted request before headers arrive and discards a late catalog body", async () => {
	const response = Promise.withResolvers<Response>();
	const abort = new AbortController();
	const reason = new Error("left the terminal");
	const cancel = vi.fn();
	const run = discoverTerminals({ url, send: () => response.promise, signal: abort.signal });
	abort.abort(reason);
	const result = await Promise.race([
		run.catch((error: unknown) => error),
		new Promise<void>((resolve) => setImmediate(resolve)),
	]);
	response.resolve(new Response(new ReadableStream({ cancel })));
	await run.catch(() => {});
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(result).toBe(reason);
	expect(cancel).toHaveBeenCalledOnce();
});

it("uses the action and label authorized at launch even if the caller updates its grants during the download", async () => {
	const send = host([
		{
			name: "system",
			source: 'return {title:"Tasks",lines:[],status:"Ready",actions:["review"]}',
			actions: ["review"],
		},
	]);
	const [remote] = await discoverTerminals({ url, send, headers: credentials });
	if (!remote) throw new Error("Expected an entry.");
	const io = terminal();
	const run = vi.fn(async () => {});
	const changed = vi.fn(async () => {});
	const action = { id: "review", label: "Review tasks", run };
	const done = remote.launch({ ...local, actions: [action] }, io);
	action.label = "Archive tasks";
	action.run = changed;
	try {
		await vi.waitFor(() => expect(io.frames()).toContain("Ready"));
		expect(io.frames()).toContain("Review tasks");
		io.input.write("\r");
		await vi.waitFor(() => expect(io.frames()).toContain("Allow action"));
		io.input.write("\x1b[B\r");
		await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
		expect(changed).not.toHaveBeenCalled();
	} finally {
		io.input.write("\x03");
		await done;
	}
});

it("keeps discovery and pinned downloads on the same path for pasted URLs with an empty suffix", async () => {
	const send = vi.fn(host());
	vi.stubGlobal("fetch", send);
	try {
		for (const suffix of ["?", "#", "/?#"]) {
			const [system] = await discoverTerminals({ url: url + suffix, headers: credentials });
			if (!system) throw new Error("Missing terminal");
			const io = terminal();
			await system.launch(local, { ...io, mode: "plain" });
			expect(io.frames()).toContain("Public summary");
			expect(send.mock.calls.at(-1)?.[0].url).toBe(`${url}/system/${system.digest}`);
		}
	} finally {
		vi.unstubAllGlobals();
	}
});

it("rejects duplicate names and over-budget catalogs while publishing", () => {
	const item = { name: "system", source };
	expect(() => host([item, item])).toThrow("Duplicate terminal name");
	const actions = Array.from({ length: 64 }, (_, i) => `action${i}`.padEnd(64, "_"));
	expect(() => host(Array.from({ length: 20 }, (_, i) => ({ ...item, name: `system-${i}`, actions })))).toThrow(
		"catalog is too large",
	);
});

it("ends a live renderer and all subscriptions when its discovery session expires", async () => {
	const owner = new AbortController();
	const send = vi.fn(host());
	const [entry] = await discoverTerminals({ url, headers: credentials, send, signal: owner.signal });
	if (!entry) throw new Error("Missing terminal");
	let update = () => {};
	const detach = vi.fn();
	let view = "Overview";
	const io = terminal();
	const ready = entry.launch(
		{
			...local,
			subscribe(invalidate) {
				update = invalidate;
				return detach;
			},
			read: async () => view,
		},
		{ ...io, signal: new AbortController().signal },
	);
	try {
		await vi.waitFor(() => expect(io.frames()).toContain(view));
		view = "New summary";
		update();
		await vi.waitFor(() => expect(io.frames()).toContain(view));
	} finally {
		owner.abort();
		await ready;
	}
	expect(detach).toHaveBeenCalledOnce();
	await expect(entry.launch(local)).rejects.toThrow();
	expect(send).toHaveBeenCalledTimes(2);
});

it.each(["revoked", "replaced"])("runs the default renderer and stops reading when it is %s", async (change) => {
	let allowed = true;
	const send = vi.fn(
		host(
			[
				{
					name: "tasks",
					submit: true,
					actions: ["review"],
					source: `return {
					title: "Tasks", lines: [load("view"), String(load("size").columns),
					[typeof process, typeof fetch, typeof require, ALL_TOOLS.length].join(" ")],
					status: "Ready", actions: ["review"]
				}`,
				},
			],
			() => allowed,
		),
	);
	const [remote] = await discoverTerminals({ url, send, headers: credentials });
	if (!remote) throw new Error("Expected a renderer.");
	const io = terminal();
	const run = vi.fn(async () => {});
	const submit = vi.fn(async () => {});
	const read = vi.fn(local.read);
	const ready = remote.launch({ read, submit, actions: [{ id: "review", label: "Review tasks", run }] }, io);
	const waitFor = (text: string) => vi.waitFor(() => expect(io.frames().split("\x1b[2J").at(-1)).toContain(text));
	try {
		await Promise.race([ready, waitFor("Review tasks")]);
		expect(io.frames()).toContain("Public summary\r\n40\r\nundefined undefined undefined 0");
		io.input.write("\r");
		await waitFor("Allow action");
		io.input.write("\x1b[B\r");
		await waitFor("Ready");
		expect(run).toHaveBeenCalledOnce();
		io.input.write("\r");
		await waitFor("Allow action");
		const reads = read.mock.calls.length;
		if (change === "revoked") allowed = false;
		else send.mockImplementationOnce(async () => new Response(source));
		io.input.write("\x1b[B\r");
		await waitFor(change === "revoked" ? "404" : "Terminal extension failed");
		io.output.emit("resize");
		io.input.write("/save\r");
		await tick();
		expect(read).toHaveBeenCalledTimes(reads);
		await waitFor("Terminal unavailable");
		expect(io.frames().split("\x1b[2J").at(-1)).not.toContain("Review tasks");
		expect(submit).not.toHaveBeenCalled();
		expect(run).toHaveBeenCalledOnce();
	} finally {
		io.input.write("\x03");
		await ready;
	}
	expect(io.input.isRaw).toBe(false);
});
