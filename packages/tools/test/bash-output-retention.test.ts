import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRuntime, defineExtension, ToolResultEntry } from "@tome/agent";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { err, FileError, getOrThrow, NodeExecutionEnv } from "@tome/environments";
import { expect, test } from "vitest";
import { CodingTools, createBashTool, createPowerShellTool } from "../src/index.ts";
import { resultText, scriptedProvider } from "./fixtures/tool-run.ts";

class SpillEnvironment extends NodeExecutionEnv {
	readonly created: string[] = [];
	denyCleanup = false;
	override async createTempFile(...args: Parameters<NodeExecutionEnv["createTempFile"]>) {
		const result = await super.createTempFile(...args);
		if (result.ok) this.created.push(result.value);
		return result;
	}
	override async remove(...args: Parameters<NodeExecutionEnv["remove"]>) {
		if (this.denyCleanup && this.created.includes(args[0]))
			return err<void, FileError>(new FileError("permission_denied", "Temporary output cleanup denied", args[0]));
		return super.remove(...args);
	}
}

test.each([
	{
		name: "invalid UTF-8",
		script: "process.stdout.write(Buffer.alloc(20000,128))",
		bytes: Buffer.alloc(20000, 128),
		truncated: true,
	},
	{
		name: "ordinary text",
		script: 'process.stdout.write("a".repeat(20000))',
		bytes: Buffer.alloc(20000, 97),
		truncated: false,
	},
	{
		name: "multibyte text",
		script: 'process.stdout.write("界".repeat(20000))',
		bytes: Buffer.from("界".repeat(20000)),
		truncated: true,
	},
	{
		name: "invalid UTF-8 with a smaller output window",
		script: "process.stdout.write(Buffer.alloc(1000,128))",
		bytes: Buffer.alloc(1000, 128),
		truncated: true,
		maxBytes: 2000,
	},
	{
		name: "ordinary text with failed immediate cleanup",
		script: 'process.stdout.write("a".repeat(20000))',
		bytes: Buffer.alloc(20000, 97),
		truncated: false,
		denyCleanup: true,
	},
])("bash preserves complete raw $name output and reclaims unused spill files", async (settings) => {
	const { script, bytes, truncated } = settings;
	const cwd = await mkdtemp(join(tmpdir(), "tome-shell-display-"));
	const env = new SpillEnvironment({ cwd });
	env.denyCleanup = "denyCleanup" in settings && settings.denyCleanup === true;
	const { scripted, models, selected } = scriptedProvider();
	const extension =
		"maxBytes" in settings
			? defineExtension({
					name: "limited-shell",
					tools: [{ ...createBashTool(), outputLimits: { maxBytes: settings.maxBytes, retain: "tail" } }],
				})
			: CodingTools;
	const runtime = createRuntime({ models, env, extensions: [extension] });
	try {
		const command = [process.execPath, "-e", script].map((value) => `'${value.replaceAll("'", "'\\''")}'`).join(" ");
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("bash", { command }, { id: "output" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Read."),
		]);
		const conv = await runtime.createConversation({ agent: { model: selected } });
		await conv.prompt("Read local program output.");
		const [entry] = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
		if (!entry) throw new Error("Missing tool result");
		const text = resultText(entry);
		if (truncated) {
			expect(text.includes("Output truncated")).toBe(true);
			expect(text.includes("Full output:")).toBe(true);
			const [path] = env.created;
			if (!path) throw new Error("Missing full output file");
			expect(await readFile(path)).toEqual(bytes);
		} else if (env.denyCleanup) {
			expect(text.includes("Temporary output cleanup denied")).toBe(true);
			expect(text.includes("Full output:")).toBe(true);
			expect(env.created).toHaveLength(1);
			for (const path of env.created) expect(await readFile(path)).toEqual(bytes);
		} else {
			expect(text).toBe(bytes.toString("utf8"));
			expect(env.created).toHaveLength(1);
			for (const path of env.created) expect(getOrThrow(await env.exists(path, context))).toBe(false);
		}
		await env.cleanup();
		for (const path of env.created) expect(getOrThrow(await env.exists(dirname(path), context))).toBe(false);
	} finally {
		await runtime.close();
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test.each([undefined, "0"])("PowerShell defaults to private startup and honors the host option %s", async (setting) => {
	const observed: string[] = [];
	class Probe extends NodeExecutionEnv {
		override exec(
			_cmd: Parameters<NodeExecutionEnv["exec"]>[0],
			options: Parameters<NodeExecutionEnv["exec"]>[1],
			ctx: Parameters<NodeExecutionEnv["exec"]>[2],
		) {
			observed.push(options?.env?.POWERSHELL_TELEMETRY_OPTOUT ?? "unset");
			return super.exec([process.execPath, "--version"], options, ctx);
		}
	}
	const env = new Probe({ cwd: tmpdir() });
	const { scripted, models, selected } = scriptedProvider();
	const shell = createPowerShellTool({
		prepare(execution) {
			if (setting) execution.env.POWERSHELL_TELEMETRY_OPTOUT = setting;
		},
	});
	const runtime = createRuntime({ models, env, extensions: [defineExtension({ name: "shell", tools: [shell] })] });
	try {
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("powershell", { command: "Get-Date" }, { id: "check-env" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Done"),
		]);
		const conversation = await runtime.createConversation({ agent: { model: selected } });
		await conversation.prompt("Check the shell.");
		expect(observed).toEqual([setting ?? "1"]);
	} finally {
		await runtime.close();
		await env.cleanup();
	}
});
