import { EventEmitter } from "node:events";
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import type { OAuthAuth, OAuthCredential } from "../src/auth/auth-provider.ts";

const terminal = vi.hoisted(() => ({
	answers: [] as string[],
	prompts: [] as string[],
	close: vi.fn(),
	login: vi.fn<OAuthAuth["login"]>(),
}));
const input = new EventEmitter();
vi.mock("node:readline", () => ({
	createInterface: () =>
		Object.assign(input, {
			question(
				message: string,
				...args: [(value: string) => void] | [{ signal: AbortSignal }, (value: string) => void]
			) {
				terminal.prompts.push(message);
				if (input.emit("question")) return;
				const reply = args.length === 1 ? args[0] : args[1];
				reply(terminal.answers.shift() ?? "");
			},
			close: terminal.close,
		}),
}));
vi.mock("../src/providers/all.ts", () => ({
	builtinProviders: () => [
		{
			id: "offline",
			name: "Offline",
			auth: { oauth: { login: terminal.login, signedInLabel: "Offline connected" } },
		},
		{ id: "key-only", name: "Key only", auth: {} },
	],
}));
const credential: OAuthCredential = {
	type: "oauth",
	access: "fixture-access",
	refresh: "fixture-refresh",
	expires: 1000,
};

async function run(args: string[], answers: string[] = [], existing?: string) {
	const directory = await mkdtemp(join(tmpdir(), "tome-cli-auth-"));
	const cwd = process.cwd(),
		argv = process.argv,
		exitCode = process.exitCode;
	let stdout = "",
		stderr = "";
	const out = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
		stdout += String(chunk);
		return true;
	});
	const error = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
		stderr += String(chunk);
		return true;
	});
	terminal.answers.splice(0, terminal.answers.length, ...answers);
	terminal.prompts.length = 0;
	terminal.close.mockClear();
	terminal.login.mockClear();
	try {
		if (existing !== undefined) {
			const file = join(directory, "auth.json");
			await writeFile(file, existing);
			if (process.platform !== "win32") await chmod(file, 0o644);
		}
		process.chdir(directory);
		process.argv = [process.execPath, "tome-ai", ...args];
		process.exitCode = undefined;
		vi.resetModules();
		await import("../src/cli.ts");
		await vi.waitFor(() =>
			expect(stdout.includes("Credentials saved to auth.json") || stderr.startsWith("Error:")).toBe(true),
		);
		const files = await readdir(directory);
		const contents = files.includes("auth.json") ? await readFile(join(directory, "auth.json"), "utf8") : undefined;
		return {
			stdout,
			stderr,
			get saved(): unknown {
				return contents === undefined ? undefined : JSON.parse(contents);
			},
			contents,
			files,
			exitCode: process.exitCode,
			mode: contents === undefined ? undefined : (await stat(join(directory, "auth.json"))).mode & 0o777,
			prompts: [...terminal.prompts],
			closed: terminal.close.mock.calls.length,
			loginCalls: terminal.login.mock.calls.length,
		};
	} finally {
		process.chdir(cwd);
		process.argv = argv;
		process.exitCode = exitCode;
		out.mockRestore();
		error.mockRestore();
		await rm(directory, { recursive: true, force: true });
	}
}

test.each([undefined, '{"other":{"type":"api_key","key":"other-fixture"}}'])(
	"successful CLI login writes only the selected credential and preserves readable existing credentials: %s",
	async (existing) => {
		terminal.login.mockResolvedValue(credential);
		const result = await run(["login", "offline"], [], existing);
		expect(result.saved).toEqual({
			...(existing?.startsWith("{") ? { other: { type: "api_key", key: "other-fixture" } } : {}),
			offline: credential,
		});
		expect(result.files).toEqual(["auth.json"]);
		expect({ stderr: result.stderr, closed: result.closed, exitCode: result.exitCode }).toEqual({
			stderr: "",
			closed: 1,
			exitCode: undefined,
		});
		if (process.platform !== "win32") expect(result.mode).toBe(0o600);
	},
);

test("interactive CLI login forwards prompt choices and displays each authorization notification", async () => {
	terminal.login.mockImplementation(async (interaction, options) => {
		expect(interaction.signal.aborted).toBe(false);
		expect(options?.getDeviceId?.()).toMatch(/^[\da-f-]{36}$/);
		interaction.notify({ type: "auth_url", url: "https://auth.invalid/first", instructions: "Use this browser" });
		interaction.notify({ type: "auth_url", url: "https://auth.invalid/second" });
		interaction.notify({ type: "device_code", verificationUri: "https://device.invalid", userCode: "FIXTURE" });
		interaction.notify({ type: "info", message: "Continue in your browser" });
		interaction.notify({ type: "progress", message: "Waiting for confirmation" });
		expect(await interaction.prompt({ type: "text", message: "Account", placeholder: "name" })).toBe("tester");
		expect(await interaction.prompt({ type: "secret", message: "Secret" })).toBe("fake-secret");
		expect(
			await interaction.prompt({
				type: "select",
				message: "Login method",
				options: [
					{ id: "browser", label: "Browser" },
					{ id: "device", label: "Device" },
				],
			}),
		).toBe("device");
		return credential;
	});
	const result = await run(["login"], ["1", "tester", "fake-secret", "2"]);
	expect(result.saved).toEqual({ offline: credential });
	expect(result.closed).toBe(1);
	expect(result.prompts).toEqual(["Enter number (1-1): ", "Account (name): ", "Secret: ", "Enter number (1-2): "]);
	for (const text of [
		"Offline connected",
		"https://auth.invalid/first",
		"Use this browser",
		"https://auth.invalid/second",
		"https://device.invalid",
		"FIXTURE",
		"Continue in your browser",
		"Waiting for confirmation",
		"1. Browser",
		"2. Device",
	]) {
		expect(result.stdout).toContain(text);
	}
	expect(result.stdout).not.toContain("Key only");
	expect(result.stdout).not.toContain("fake-secret");
});

test("CLI login accepts an optional blank answer before a required prompt", async () => {
	terminal.login.mockImplementation(async ({ prompt }) => {
		expect(await prompt({ type: "text", message: "Organization, if any", optional: true })).toBe("");
		expect(await prompt({ type: "secret", message: "Account secret" })).toBe("fixture-secret");
		return credential;
	});
	const result = await run(["login", "offline"], ["", "fixture-secret"]);
	expect(result).toMatchObject({ saved: { offline: credential }, stderr: "", closed: 1, exitCode: undefined });
	expect(result.prompts).toEqual(["Organization, if any: ", "Account secret: "]);
	expect(result.stdout).not.toContain("fixture-secret");
});

test("an invalid provider prompt choice closes the terminal without writing credentials", async () => {
	terminal.login.mockImplementation(async (interaction) => {
		await interaction.prompt({
			type: "select",
			message: "Login method",
			options: [{ id: "browser", label: "Browser" }],
		});
		return credential;
	});
	const result = await run(["login", "offline"], ["0"]);
	expect(result).toMatchObject({ stderr: "Error: Invalid selection\n", files: [], closed: 1, exitCode: 1 });
});

test("a non-Error provider rejection still closes the terminal and reports a failed exit", async () => {
	terminal.login.mockRejectedValue("Offline provider unavailable");
	const result = await run(["login", "offline"]);
	expect(result).toMatchObject({ stderr: "Error: Offline provider unavailable\n", files: [], closed: 1, exitCode: 1 });
});

test.each(["null", "false", "3", '"invalid"', "[]", '[{"retained":true}]', "broken JSON"])(
	"a successful provider response does not overwrite a malformed credential file: %s",
	async (existing) => {
		terminal.login.mockResolvedValue(credential);
		const result = await run(["login", "offline"], [], existing);
		expect(result.contents).toBe(existing);
		if (existing !== "broken JSON") expect(result.saved).toEqual(JSON.parse(existing));
		expect(result).toMatchObject({ files: ["auth.json"], closed: 1, exitCode: 1, loginCalls: 0 });
		if (process.platform !== "win32") expect(result.mode).toBe(0o644);
		expect(result.stderr).toContain("auth.json must contain a JSON object");
		expect(result.stdout).not.toContain("Credentials saved");
	},
);

test.each(["close", "SIGINT"])("ignores a provider result returned after terminal %s", async (event) => {
	terminal.login.mockImplementation(async ({ signal }) => {
		input.emit(event);
		expect(signal.aborted).toBe(true);
		return credential;
	});
	const existing = '{"saved":{"type":"api_key","key":"retained-fixture"}}';
	const result = await run(["login", "offline"], [], existing);
	expect(result).toMatchObject({ contents: existing, closed: 1, exitCode: 1, stderr: "Error: Login cancelled\n" });
	expect(input.eventNames()).toEqual([]);
});

test("closing provider selection stops before sign-in", async () => {
	input.once("question", () => input.emit("close"));
	const result = await run(["login"]);
	expect(result).toMatchObject({ loginCalls: 0, files: [], exitCode: 1, stderr: "Error: Input closed\n" });
	expect(input.eventNames()).toEqual([]);
});

test("interrupting a pending provider prompt releases the terminal without saving", async () => {
	input.once("question", () => input.emit("SIGINT"));
	terminal.login.mockImplementation(async (interaction) => {
		await interaction.prompt({ type: "text", message: "Account" });
		return credential;
	});
	const result = await run(["login", "offline"]);
	expect(result).toMatchObject({ closed: 1, files: [], exitCode: 1, stderr: "Error: Input cancelled\n" });
	expect(input.eventNames()).toEqual([]);
});

test("login retains another credential saved while the OAuth flow was pending", async () => {
	const retained = { type: "api_key", key: "retained-fixture" };
	const during = { type: "api_key", key: "during-fixture" };
	terminal.login.mockImplementation(async () => {
		await writeFile("auth.json", JSON.stringify({ retained, during }));
		return credential;
	});
	const result = await run(["login", "offline"], [], JSON.stringify({ retained }));
	expect(result.saved).toEqual({ retained, during, offline: credential });
	expect(result.stderr).toBe("");
});

test("a provider can cancel a question before the terminal reads input", async () => {
	terminal.login.mockImplementation(async ({ prompt }) => {
		await prompt({ type: "text", message: "Account", signal: AbortSignal.abort() });
		return credential;
	});
	const result = await run(["login", "offline"]);
	expect(result.stderr).toContain("Input cancelled");
	expect(result.prompts).toEqual([]);
	expect(result.files).toEqual([]);
});

test("an invalid menu number cannot sign in to a provider by prefix", async () => {
	terminal.login.mockResolvedValue(credential);
	const result = await run(["login"], ["1x"]);
	expect(result.exitCode).toBe(1);
	expect(terminal.login).not.toHaveBeenCalled();
	expect(result.files).toEqual([]);
});

test("an invalid login method cannot select another option by prefix", async () => {
	terminal.login.mockImplementation(async ({ prompt }) => {
		await prompt({ type: "select", message: "Login method", options: [{ id: "browser", label: "Browser" }] });
		return credential;
	});
	const result = await run(["login", "offline"], ["1e4"]);
	expect(result.stderr).toContain("Invalid selection");
	expect(result.files).toEqual([]);
});
