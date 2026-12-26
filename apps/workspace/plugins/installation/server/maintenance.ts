import { existsSync } from "node:fs";
import { join } from "node:path";
import { prepareKeychainErase, setKeyStorage } from "../../../src/storage/workspace-key.js";
import { backgroundEnabled } from "./background.js";
import { createInterface } from "node:readline/promises";
import { MaintenanceSchema, maintenance, type MaintenanceAction } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/spine/http";
import { appRoot } from "../../../src/app-paths.js";
import { acquireServerLock } from "../../../src/host-lock.js";
import { checkData, installApp, installPaths, installedAt, removeInstall } from "./install.js";

const paths = installPaths();

export function restartArgs(argv: readonly string[], port: number) {
	const flags = argv.filter((value, i) => value !== "--open" && value !== "--port" && argv[i - 1] !== "--port");
	return [...flags, "--port", String(port)];
}

async function confirm(action: MaintenanceAction, running: boolean) {
	if (!process.stdin.isTTY) throw new Error(`Use an interactive host terminal for ${maintenance[action].command}.`);
	const terminal = createInterface({ input: process.stdin, output: process.stdout });
	const word = `${action.toUpperCase()} tome`;
	try {
		const { title, detail } =
			action === "update" && !running
				? {
						title: "Update tome",
						detail:
							"Build the default branch from the original GitHub repository. Start tome manually afterwards.",
					}
				: maintenance[action];
		const answer = await terminal.question(
			"\n" +
				title +
				"? " +
				detail +
				"\nManaged data: " +
				paths.data +
				"\nType " +
				word +
				" within 60 seconds to confirm. Press Enter to cancel.\n",
			{ signal: AbortSignal.timeout(60000) },
		);
		return answer === word;
	} catch (error) {
		if (error instanceof Error && error.name === "AbortError") return false;
		throw error;
	} finally {
		terminal.close();
	}
}

export async function manage(action: MaintenanceAction, stop?: () => Promise<void>) {
	if (!installedAt(paths, appRoot)) throw new Error("This command is available only in the managed installation.");
	if (action !== "restart" && backgroundEnabled())
		throw new Error("Run tome background disable before updating or removing the installation.");
	if (!(await confirm(action, Boolean(stop)))) return "Cancelled. No changes made.";
	checkData(paths);
	await stop?.();
	if (action === "restart") return "Restarting tome.";
	const lock = acquireServerLock(paths.data, 0);
	try {
		if (action === "update") {
			await installApp(paths, appRoot);
			return stop ? "Restarting tome." : "Start tome again with tome --open.";
		}
		const hasKey = existsSync(join(paths.data, "master.key"));
		if (action === "backup" && hasKey) await setKeyStorage(paths.data, "file");
		const forget = action === "erase" && hasKey ? await prepareKeychainErase(paths.data) : undefined;
		const backup = removeInstall(paths, appRoot, action);
		await forget?.();
		return backup ? `tome removed. Keep this folder private: ${backup}` : "tome removed.";
	} finally {
		lock.release();
	}
}

export function installationApp(stop: () => Promise<void>, argv: readonly string[], port: () => number): AppExtension {
	return {
		name: "installation",
		start() {
			let pending = false;
			return {
				async handle({ method, url, device, req, res }) {
					if (url.pathname !== "/api/installation" || method !== "POST") return false;
					if (device) throw new HttpError(403, "Manage the app on the host.");
					const { action } = parseSchema(MaintenanceSchema, await readJsonBody(req, 1024));
					if (pending) throw new HttpError(409, "Finish the request in the host terminal.");
					const restarting = action === "update" || action === "restart";
					const execve = process.execve?.bind(process);
					if (restarting && !execve)
						throw new HttpError(409, "Restart requires a Node.js release with process.execve on Linux or macOS.");
					let stopped = false;
					pending = true;
					// Closing the host drains active handlers, including this request.
					const accepted = new Promise<void>((done) => {
						res.once("finish", done);
						res.once("close", done);
					});
					const complete = async () => {
						try {
							const message = await manage(action, async () => {
								sendJson(res, 202, {
									restarting,
									message: restarting
										? "Restarting tome. This page will reconnect."
										: "Closing tome. Follow progress in the host terminal.",
								});

								await stop();
								stopped = true;
							});
							if (res.headersSent) console.log(message);
							else sendJson(res, 200, { message });
						} catch (error) {
							if (res.headersSent) {
								console.error(error);
								if (!restarting || !stopped) process.exitCode = 1;
							} else throw error;
						} finally {
							pending = false;
						}
						if (restarting && stopped && execve) {
							try {
								execve(
									process.execPath,
									[process.execPath, paths.bin, ...restartArgs(argv, port())],
									process.env,
								);
							} catch (error) {
								console.error(error);
								process.exitCode = 1;
							}
						}
					};
					await Promise.race([accepted, complete()]);
					return true;
				},
			};
		},
	};
}
