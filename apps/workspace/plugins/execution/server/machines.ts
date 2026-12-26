import { requireWork } from "./machine-work.js";
import { getOrThrow } from "@tome/environments";
import { isRemote } from "./remote-workspace.js";
import { defineExtension, defineTool } from "@tome/agent";
import { SshMachine } from "@tome/environments/node";
import { Type } from "typebox";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";

export function machines() {
	const aliases = (process.env.TOME_MACHINES ?? "")
		.split(",")
		.map((value) => value.trim())
		.filter(Boolean);
	return new Map(
		aliases.map((host) => [
			host,
			new SshMachine({
				host,
				...(process.env.TOME_SSH_CONFIG !== undefined && { config: process.env.TOME_SSH_CONFIG }),
			}),
		]),
	);
}
export function remoteExtension(host: ExtensionHost, targets: ReturnType<typeof machines>) {
	const command = defineTool({
		name: "remote_command",
		replay: "unsafe",
		description:
			"Run one command on a configured machine under the owner's remote account. A remote workspace runs its file tools and shell on the same machine.",
		parameters: Type.Object({
			machine: Type.Enum([...targets.keys()]),
			command: Type.String({ minLength: 1, maxLength: 16384 }),
		}),
		async execute({ machine, command }, api, context) {
			const { agent } = await host.resolveToolContext(api);
			if (!agent || (agent.kind === "project" && agent.projectMachine !== machine))
				throw new Error("This machine is outside the project.");
			await requireWork(host.db, agent.id, machine);
			const target = targets.get(machine);
			if (!target) throw new Error("Unknown machine.");
			if (isRemote(api.env)) {
				if (api.env.id !== `ssh:${machine}`) throw new Error("This machine is outside the project.");
				const executed = getOrThrow(
					await api.env.exec(command, { timeout: 120, onOutput: (text) => api.output(text) }, context),
				);
				const text = api.retainedOutput().text || "No output";
				return {
					isError: executed.exitCode !== 0,
					output: [{ type: "text", text }],
					details: { machine, exitCode: executed.exitCode },
				};
			}
			const { stdout, stderr } = await target.exec(command, api.signal);
			return {
				output: [
					{ type: "text", text: [stdout, stderr].filter(Boolean).join("\n").slice(-32000) || "(no output)" },
				],
				details: { machine, exitCode: 0 },
			};
		},
	});
	return defineExtension({ name: "tome-machines", tools: [command] });
}
