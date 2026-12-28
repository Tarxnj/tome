#!/usr/bin/env node
import { formatThrownValue } from "./utils/diagnostics.ts";
import { isRecord } from "./internal/is-record.ts";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import type { AuthPrompt } from "./auth/auth-provider.ts";
import { builtinProviders } from "./providers/all.ts";

const providers = builtinProviders().filter((provider) => provider.auth.oauth !== undefined);
function credentials(): Record<string, unknown> {
	if (!existsSync("auth.json")) return {};
	const text = readFileSync("auth.json", "utf8");
	const invalid = "auth.json must contain a JSON object. Repair or move the file before logging in.";
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new Error(invalid);
	}
	if (!isRecord(value)) throw new Error(invalid);
	return value;
}
async function main(args: string[]): Promise<void> {
	const [command, providerId] = args;
	const list = (prefix = "") =>
		providers.map((provider) => `${prefix}${provider.id.padEnd(20)} ${provider.name}`).join("\n");
	if (!command || ["help", "--help", "-h"].includes(command)) {
		process.stdout.write(
			`Usage: tome-ai <command> [provider]\n\nCommands:\n  login [provider]  Login to an OAuth provider\n  list              List available providers\n\nProviders:\n${list("  ")}\n`,
		);
		return;
	}
	if (command === "list") {
		process.stdout.write(`${list()}\n`);
		return;
	}
	if (command !== "login") throw new Error(`Unknown command: ${command}`);
	if (providerId && !providers.some((provider) => provider.id === providerId))
		throw new Error(`Unknown provider: ${providerId}`);
	const terminal = createInterface({ input: process.stdin, output: process.stdout });
	const loginController = new AbortController();
	const ask = (text: string, signal?: AbortSignal): Promise<string> => {
		if (signal?.aborted) return Promise.reject(new Error("Input cancelled"));
		return new Promise((resolve, reject) => {
			const cleanup = () => {
				terminal.off("close", onClose);
				signal?.removeEventListener("abort", onAbort);
			};
			const onClose = () => {
				cleanup();
				reject(new Error("Input closed"));
			};
			const onAbort = () => {
				cleanup();
				reject(new Error("Input cancelled"));
			};
			terminal.once("close", onClose);
			signal?.addEventListener("abort", onAbort, { once: true });
			const onAnswer = (answer: string) => {
				cleanup();
				resolve(answer);
			};
			if (signal) terminal.question(text, { signal }, onAnswer);
			else terminal.question(text, onAnswer);
		});
	};
	const readIndex = async (count: number, signal?: AbortSignal) => {
		const number = (await ask(`Enter number (1-${count}): `, signal)).trim();
		return /^\d+$/.test(number) ? Number(number) - 1 : -1;
	};
	const prompt = async (question: AuthPrompt): Promise<string> => {
		const signal = question.signal
			? AbortSignal.any([loginController.signal, question.signal])
			: loginController.signal;
		if (question.type !== "select")
			return ask(`${question.message}${question.placeholder ? ` (${question.placeholder})` : ""}: `, signal);
		process.stdout.write(
			`\n${question.message}\n${question.options.map((option, index) => `  ${index + 1}. ${option.label}`).join("\n")}\n`,
		);
		const index = await readIndex(question.options.length, signal);
		const option = question.options[index];
		if (!option) throw new Error("Invalid selection");
		return option.id;
	};
	try {
		let id = providerId;
		if (!id) {
			for (const [index, provider] of providers.entries())
				process.stdout.write(`  ${index + 1}. ${provider.name}\n`);
			const index = await readIndex(providers.length);
			id = providers[index]?.id;
		}
		const provider = providers.find((provider) => provider.id === id);
		if (!provider?.auth.oauth) throw new Error(`Unknown provider: ${id ?? ""}`);
		credentials();
		const cancelLogin = () => loginController.abort(new Error("Login cancelled"));
		terminal.once("close", cancelLogin);
		terminal.once("SIGINT", cancelLogin);
		let credential: unknown;
		try {
			credential = await provider.auth.oauth.login(
				{
					signal: loginController.signal,
					prompt,
					notify(event) {
						switch (event.type) {
							case "auth_url":
								process.stdout.write(
									`\nOpen this URL in your browser:\n${event.url}\n${event.instructions ? `${event.instructions}\n` : ""}`,
								);
								break;
							case "device_code":
								process.stdout.write(
									`\nOpen this URL in your browser:\n${event.verificationUri}\nEnter code: ${event.userCode}\n`,
								);
								break;
							case "info":
							case "progress":
								process.stdout.write(`${event.message}\n`);
								break;
						}
					},
				},
				{ getDeviceId: randomUUID },
			);
			loginController.signal.throwIfAborted();
		} finally {
			terminal.off("close", cancelLogin);
			terminal.off("SIGINT", cancelLogin);
		}
		const auth = credentials();
		auth[provider.id] = credential;
		// The creation mode cannot restrict a file that already exists.
		if (existsSync("auth.json")) chmodSync("auth.json", 0o600);
		writeFileSync("auth.json", JSON.stringify(auth, null, 2), {
			encoding: "utf8",
			mode: 0o600,
		});
		if (provider.auth.oauth.signedInLabel) process.stdout.write(`${provider.auth.oauth.signedInLabel}\n`);
		process.stdout.write("\nCredentials saved to auth.json\n");
	} finally {
		terminal.close();
	}
}
void main(process.argv.slice(2)).catch((error) => {
	process.stderr.write(`Error: ${formatThrownValue(error)}\n`);
	process.exitCode = 1;
});
