#!/usr/bin/env node
import { systemErrorCode } from "./src/system-error.js";
import { closeInOrder } from "./src/shutdown.js";
import { builtinName } from "@tome/shared";
import { chatCommands, chatCli } from "./src/chat-cli.js";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { appRoot, appVersion } from "./src/app-paths.js";
import { requireSupportedNode } from "./plugins/installation/server/node-version.js";
import { hasDesktop, installedAt, installPaths } from "./plugins/installation/server/install.js";
const HELP_TEXT = `Usage: tome [command] [options]

Managed installation (confirm in the host terminal):
  tome restart [--port <port>]          Restart a running managed host on the same port.
  tome background enable [--port <n>] | status | restart | disable  Manage a login service.
  tome background start | stop  Start or stop the Linux host without changing login startup.
  tome update
  tome rollback                          Return to the previous verified build without changing data.
  tome keychain status | enable | disable | export <directory> | recover <key-file> [--data-dir <dir>]
  tome uninstall [--backup | --erase]    Keep data by default, save it separately, or delete it.

Start server (default):
  tome [--port <n>] [--data-dir <dir>] [--open] [--no-lock] [--dev] [--extension <path>]... [--watch-extensions] [--session-workers] [--isolate-workspaces] [--without shell,browser] [--without-apps notes,computer] [--offer-extension <file>]

  --offer-extension <file>   Offer a trusted .mjs, .ts, .mts or .tsx in Settings. TypeScript builds on review.
  --without-apps <names>         Omit named app services, for example notes,computer.
  --isolate-workspaces  Give each chat its own files and terminal (Linux, Bubblewrap).
                        Stays enabled for this data directory on restart.

Phone access (off until connected):
  Settings → Devices → Connect Tailscale    Set up private HTTPS access for your devices.
  TOME_PHONE_ORIGIN      Use your own protected HTTPS proxy to http://127.0.0.1:4189 instead.
  TOME_PHONE_EMAIL        Temporary phone test with cloudflared and one allowed email address.
  TOME_MACHINE_GATEWAY    Trusted HTTPS group enrollment in Settings → Devices. Members start with status only.
  TOME_RELAY_GATEWAY      HTTPS control address for enrollment in Settings → Devices. Requires phone origin and TLS.
  TOME_RELAY_FILE         Private host enrollment file. Supplies the HTTPS address automatically.
  tome relay serve | list | grant <https-origin> <file> | revoke <https-origin>   Manage a tome Tunnel gateway.
  tome relay link <group> <name> | join <file>     Link owner computers on a trusted gateway.
  tome relay machine <group> <workspace-origin> <gateway-origin> <file>   Provision directly.
  tome relay invite <workspace-origin> <gateway-origin> | enroll <file>     Connect a workspace with host TLS.
  TOME_TUNNEL_TOKEN_FILE  Optional protected Cloudflare Tunnel token file. Requires cloudflared and the phone origin.
  TOME_SHARING=1       Enable per-chat guest discussions
  TOME_REMOTE_TASKS=1  Accept authenticated A2A tasks with TOME_A2A_TOKEN

Connect to the running local host:
  Use --port <port> to select the host. Use --json for structured output except with tui.
  --agent ID and --read-only apply to new chats only. Use --chat ID to resume a chat.
  tome status    Show this host's health, port, version and browser availability.
  tome run <message> [--chat ID | [--agent ID] [--read-only]] [--skill slug] [--timeout seconds]
  tome tui [--chat ID | [--agent ID] [--read-only]]     Live terminal workspace
  tome chat [--chat ID | [--agent ID] [--read-only]]    Type /help for commands or /quit to exit
  tome chats | agents | tools | skills | approvals
  tome inbox <chat ID> [--id <event ID> [--cancel | --retry]]
  tome inbox <chat ID> --id <event ID> [--at <timestamp>] [--every <minutes>] [--deliver] <message>
  tome show | wait | stop | fork | compact <chat ID>
  tome approve | deny <approval ID>              Decide once
  Exit codes: 0 complete, 1 error, 2 approval required, 3 still running

Maintenance commands:
  tome recover <backup-folder> --check --key-file <original-master.key> [--revision <n>]
  tome recover <backup-folder> <new-directory> --key-file <original-master.key> --source-stopped [--reset-sign-ins] [--revision <n>] [--projects <folders.json>]
  tome copy-workspace <new-directory> [--data-dir <dir>]
      Copy a stopped workspace including saved credentials and local projects. Use private storage.
  tome backup [dest.sqlite] [--data-dir <dir>] [--overwrite] [--no-verify]
      Create a consistent SQLite backup snapshot (VACUUM INTO + integrity check).

  tome export [--out <file>] [--format <json|jsonl>] [--data-dir <dir>]
      Export portable tome conversations, agents, skills and tools.
      Use a new filename for --out. Existing files are never replaced.
      (--format jsonl exports the raw tome conversation store in JSONL format.)

  tome import <archive> [--data-dir <dir>] [--no-verify]
      Import a tome-export-v1 or tome-store-archive-v1 JSON/JSONL archive idempotently.

  tome store --help    Inspect, export or restore a framework store
  tome --policy-file <absolute path>            Shared administrator policy JSON
  tome --shortcuts-file <absolute path>         Installation shortcut JSON
  tome --version, -v   Show the installed tome version.
  tome help, --help, -h
      Show this help text.
`;

type ArchiveCommand = "backup" | "export" | "import";
function parseCommonFlags(argv: string[], command: ArchiveCommand | "serve" | "copy-workspace" | "keychain" = "serve") {
	let port = Number(process.env.TOME_PORT || 4188);
	let dataDir =
		process.env.TOME_DATA_DIR ||
		(installedAt(installPaths(), appRoot) ? installPaths().data : join(homedir(), ".tome-workspace"));
	let policyFile = process.env.TOME_POLICY_FILE;
	let shortcutsFile = process.env.TOME_SHORTCUTS_FILE;
	let openBrowser = false;
	let useLock = true;
	let devMode = process.env.TOME_DEV === "1";
	const offeredExtensions: string[] = [];
	const disabledApps: string[] = [];
	const extensionFiles = (process.env.TOME_EXTENSIONS ?? "").split(delimiter).filter(Boolean);
	let isolateWorkspaces = process.env.TOME_ISOLATE_WORKSPACES === "1";
	let sessionWorkers = process.env.TOME_SESSION_WORKERS === "1";
	let watchExtensions = process.env.TOME_WATCH_EXTENSIONS === "1";
	let overwrite = false;
	let verify = true;
	let outFile: string | undefined;
	let format: "json" | "jsonl" = "json";
	const positional: string[] = [];
	const disabledExtensions: ReturnType<typeof builtinName>[] = [];

	const args = argv.values();
	const readValue = (flag: string) => {
		const next = args.next();
		if (next.done || !next.value || next.value.startsWith("--"))
			throw new Error(`Missing value for "${flag}". Run "tome --help" for usage.`);
		return next.value;
	};
	for (const arg of args) {
		if (!arg.startsWith("-")) {
			positional.push(arg);
		} else if (arg === "--data-dir") {
			dataDir = readValue(arg);
		} else if (arg === "--out" || arg === "--format") {
			const val = readValue(arg);
			if (command !== "export") throw new Error(`Use ${arg} with tome export.`);
			if (arg === "--out") outFile = val;
			else if (val === "json" || val === "jsonl") format = val;
			else throw new Error(`Unsupported export format "${val}". Expected "json" or "jsonl".`);
		} else if (arg === "--overwrite" && command === "backup") {
			overwrite = true;
		} else if (arg === "--no-verify" && (command === "backup" || command === "import")) {
			verify = false;
		} else if (command !== "serve") {
			throw new Error(`Invalid option "${arg}". Use tome ${command} --help.`);
		} else if (arg === "--policy-file") {
			policyFile = readValue(arg);
		} else if (arg === "--shortcuts-file") {
			shortcutsFile = readValue(arg);
		} else if (arg === "--port") {
			port = Number(readValue(arg));
		} else if (arg === "--without") {
			disabledExtensions.push(...readValue(arg).split(",").map(builtinName));
		} else if (arg === "--offer-extension") offeredExtensions.push(readValue(arg));
		else if (arg === "--without-apps") disabledApps.push(...readValue(arg).split(","));
		else if (arg === "--extension") {
			extensionFiles.push(readValue(arg));
		} else if (arg === "--isolate-workspaces") {
			isolateWorkspaces = true;
		} else if (arg === "--session-workers") {
			sessionWorkers = true;
		} else if (arg === "--watch-extensions") {
			watchExtensions = true;
		} else if (arg === "--open") {
			openBrowser = true;
		} else if (arg === "--no-lock") {
			useLock = false;
		} else if (arg === "--dev") {
			devMode = true;
		} else {
			throw new Error(`Unknown option "${arg}". Run "tome --help" for usage.`);
		}
	}
	return {
		positional,
		...(policyFile && { policyFile }),
		...(shortcutsFile && { shortcutsFile }),
		disabledExtensions,
		offeredExtensions,
		disabledApps,
		extensionFiles,
		watchExtensions,
		sessionWorkers,
		isolateWorkspaces,
		port,
		dataDir,
		openBrowser,
		useLock,
		devMode,
		overwrite,
		verify,
		...(outFile !== undefined && { outFile }),
		format,
	};
}

function validListenerPort(port: number) {
	return Number.isInteger(port) && port >= 0 && port <= 65535;
}

function findWebDist(): string | null {
	const candidates = [resolve(appRoot, "web/dist"), resolve(process.cwd(), "web/dist")];
	for (const candidate of candidates) {
		if (existsSync(resolve(candidate, "index.html"))) return candidate;
	}
	return null;
}

function openUrl(url: string): void {
	const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
	const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
	const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
	const unavailable = () => console.warn(`Could not launch a browser. Open ${url} manually.`);
	child.once("error", unavailable);
	child.once("exit", (code) => {
		if (code !== 0) unavailable();
	});
	child.unref();
}

async function runCliCommand(command: ArchiveCommand, rest: string[]): Promise<void> {
	const flags = parseCommonFlags(rest, command);
	if (flags.positional.length > (command === "export" ? 0 : 1))
		throw new Error("Unexpected argument. Run tome --help.");
	const archivePath = flags.positional[0];
	if (command === "import" && !archivePath)
		throw new Error("Usage: tome import <archive> [--data-dir <dir>] [--no-verify]");
	const rawText = command === "import" && archivePath ? readFileSync(resolve(archivePath), "utf8") : undefined;
	const { TomeDb } = await import("./src/storage/database.js");
	const { exportConversationStore, serializeStoreArchiveJsonl, SqliteConversationStore } = await import("@tome/agent");
	const archives = await import("./plugins/backups/server/archive-service.js");
	const policy = flags.policyFile
		? { policyFile: flags.policyFile, plugins: (await import("./src/extensions/builtin-apps.js")).builtinApps }
		: undefined;
	const db = await TomeDb.open(flags.dataDir, false, undefined, policy);
	try {
		if (command === "backup") {
			const result = await archives.createVerifiedBackup(db, flags.positional[0], {
				overwrite: flags.overwrite,
				verify: flags.verify,
			});
			console.log(
				`Backup saved to ${result.path} (${result.bytes} bytes, integrity=${result.integrityOk ? "ok" : "skipped"})`,
			);
			return;
		}

		const store = await SqliteConversationStore.open(db.sqlite, { ownsDb: false });
		if (command === "export") {
			const payload =
				flags.format === "jsonl"
					? serializeStoreArchiveJsonl(
							await exportConversationStore(store, { stateNamespaces: ["workspace.context"] }),
						)
					: `${JSON.stringify(await archives.exportTomeArchive(db, store), null, 2)}\n`;
			if (flags.outFile) {
				const outPath = resolve(flags.outFile);
				try {
					writeFileSync(outPath, payload, { encoding: "utf8", mode: 0o600, flag: "wx" });
				} catch (error) {
					if (systemErrorCode(error) === "EEXIST")
						throw new Error("Export file already exists. Choose a new filename.");
					throw error;
				}
				console.log(`Exported archive to ${outPath}`);
			} else {
				process.stdout.write(payload);
			}
			return;
		}

		if (rawText !== undefined) {
			const summary = await archives.importTomeArchive(db, store, rawText, { verifyChecksum: flags.verify });
			console.log(JSON.stringify(summary, null, 2));
		}
	} finally {
		await db.close();
	}
}

export async function runCli(argv: string[]): Promise<void> {
	requireSupportedNode();
	const first = argv[0];
	if (first === "--version" || first === "-v") {
		process.stdout.write(`${appVersion}\n`);
		return;
	}
	if (first === "store") {
		const store = await import("@tome/agent/cli");
		process.exitCode = await store.runCli(argv.slice(1));
		return;
	}
	if (first === "relay") return (await import("@tome/tunnel/cli")).relayCommand(argv.slice(1), "tome relay");
	if (first === "help" || first === "--help" || first === "-h" || argv[1] === "--help" || argv[1] === "-h") {
		process.stdout.write(HELP_TEXT);
		return;
	}
	if (first === "update" || first === "rollback" || first === "uninstall") {
		const action =
			first !== "uninstall" ? first : argv[1] === "--backup" ? "backup" : argv[1] === "--erase" ? "erase" : "remove";
		if (argv.length !== (action === "backup" || action === "erase" ? 2 : 1))
			throw new Error("Use tome update, tome rollback or tome uninstall [--backup | --erase].");
		const { manage } = await import("./plugins/installation/server/maintenance.js");
		console.log(await manage(action));
		return;
	}
	if (first === "background")
		return (await import("./plugins/installation/server/background.js")).backgroundCommand(argv.slice(1));
	if (first && chatCommands.includes(first)) return chatCli(first, argv.slice(1));
	if (first === "keychain") {
		const { keychainCommand } = await import("./plugins/backups/server/keychain-cli.js");
		const { positional, dataDir } = parseCommonFlags(argv.slice(1), first);
		if (argv.length !== positional.length + (argv.includes("--data-dir") ? 3 : 1))
			throw new Error("Only --data-dir is supported for keychain commands.");
		console.log(await keychainCommand(dataDir, positional));
		return;
	}
	if (first === "recover") {
		const { recoverWorkspace } = await import("./plugins/backups/server/restore.js");
		const { action, revision } = await recoverWorkspace(argv.slice(1));
		console.log(
			action === "verified"
				? `Verified revision ${revision}. The key opened all saved content. No files were restored.`
				: `Recovered revision ${revision} into a new directory. Review credentials and projects before starting this host.`,
		);
		return;
	}
	if (first === "copy-workspace") {
		const { positional, dataDir } = parseCommonFlags(argv.slice(1), first);
		if (positional.length !== 1 || !positional[0] || argv.length > 4)
			throw new Error("Use tome copy-workspace <new-directory> [--data-dir <dir>].");
		const { copyWorkspace } = await import("./plugins/backups/server/workspace-copy.js");
		copyWorkspace(dataDir, positional[0]);
		console.log("Private copy ready. Keep the original stopped. Start only one host and pair devices again.");
		return;
	}
	if (first === "backup" || first === "export" || first === "import") {
		await runCliCommand(first, argv.slice(1));
		return;
	}

	const args = parseCommonFlags(argv);
	if (args.positional.length) throw new Error(`Unknown command "${args.positional[0]}". Run tome --help.`);
	if (!validListenerPort(args.port)) throw new Error("Invalid port.");
	const relayFile = process.env.TOME_RELAY_FILE;
	const gateway = process.env.TOME_RELAY_GATEWAY;
	const machineGateway = process.env.TOME_MACHINE_GATEWAY;
	const temporaryPhoneEmail = process.env.TOME_PHONE_EMAIL;
	if (
		temporaryPhoneEmail &&
		(process.env.TOME_PHONE_ORIGIN ||
			gateway ||
			machineGateway ||
			relayFile ||
			process.env.TOME_TUNNEL_TOKEN_FILE ||
			process.env.TOME_PHONE_CERT ||
			process.env.TOME_PHONE_KEY ||
			process.env.TOME_SHARING === "1" ||
			process.env.TOME_REMOTE_TASKS === "1")
	)
		throw new Error("Choose temporary phone access or a permanent route, not both.");
	if (
		machineGateway &&
		(gateway ||
			relayFile ||
			process.env.TOME_TUNNEL_TOKEN_FILE ||
			process.env.TOME_PHONE_CERT ||
			process.env.TOME_PHONE_KEY)
	)
		throw new Error("Choose one tunnel setup method.");
	const tunnel = process.env.TOME_TUNNEL_TOKEN_FILE;
	if (gateway && (relayFile || tunnel)) throw new Error("Choose one tunnel setup method.");
	if ((gateway || machineGateway) && !process.env.TOME_PHONE_ORIGIN)
		throw new Error("Set TOME_PHONE_ORIGIN before enrolling a gateway.");
	if (relayFile && tunnel) throw new Error("Choose either a relay or a named tunnel.");
	const relay = relayFile ? (await import("@tome/tunnel")).readGrant(relayFile) : undefined;
	if (relay && process.env.TOME_PHONE_ORIGIN && process.env.TOME_PHONE_ORIGIN !== relay.origin)
		throw new Error("The phone address must match the relay file.");
	const cert = process.env.TOME_PHONE_CERT,
		key = process.env.TOME_PHONE_KEY;
	if ((gateway || relay?.gateway || cert || key) && (!cert || !key))
		throw new Error("Set TOME_PHONE_CERT and TOME_PHONE_KEY for host TLS.");
	if (relay && !relay.gateway && cert) throw new Error("Host TLS requires a passthrough invitation.");
	const phoneOrigin = relay?.origin ?? process.env.TOME_PHONE_ORIGIN;
	const phonePort = Number(process.env.TOME_PHONE_PORT || 4189);
	if (phoneOrigin) {
		if (!validListenerPort(phonePort)) throw new Error("Invalid TOME_PHONE_PORT. Use an integer from 0 to 65535.");
		if (phonePort !== 0 && phonePort === args.port)
			throw new Error("Choose different ports for the local host and TOME_PHONE_PORT.");
	} else if (process.env.TOME_SHARING === "1" || process.env.TOME_REMOTE_TASKS === "1" || tunnel)
		throw new Error("Set TOME_PHONE_ORIGIN before enabling phone access.");
	const { createTomeServer } = await import("./src/http/http-server.js");
	const paths = installPaths();
	const managed = installedAt(paths, appRoot) && resolve(args.dataDir) === paths.data && args.useLock;
	const launch = process.env.TOME_HOST_LAUNCH;
	delete process.env.TOME_HOST_LAUNCH;
	const desktopPipe = launch === "desktop" && process.env.TOME_DESKTOP_PIPE === "1";
	delete process.env.TOME_DESKTOP_PIPE;
	const backgroundHost =
		managed && process.platform === "linux" && (launch === "desktop" || launch === "service") ? launch : undefined;
	let closing: Promise<void> | undefined;
	let stopTunnel: (() => Promise<void> | void) | undefined;
	const listenPort = (): number => server.port;
	const shutdown = (): Promise<void> => {
		closing ??= closeInOrder([() => stopTunnel?.(), () => server.close()]).finally(() => {
			process.off("SIGINT", stop);
			process.off("SIGTERM", stop);
			if (desktopPipe) {
				process.stdin.off("end", stop);
				process.stdin.off("error", stop);
				process.stdin.pause();
			}
		});
		return closing;
	};
	const appExtensions = [];
	if (backgroundHost) {
		const background = await import("./plugins/installation/server/background.js");
		if (backgroundHost === "desktop" && background.backgroundEnabled())
			return background.backgroundCommand(["start"]);
		appExtensions.push(background.hostControls(backgroundHost, listenPort, shutdown));
	} else if (managed && process.stdin.isTTY) {
		const { installationApp } = await import("./plugins/installation/server/maintenance.js");
		appExtensions.push(installationApp(shutdown, argv, listenPort));
	}
	if (managed && (desktopPipe || (launch === "service" && process.execve)) && hasDesktop(paths, appRoot)) {
		const { sourceUpdates } = await import("./plugins/installation/server/source-updates.js");
		appExtensions.push(
			sourceUpdates(
				async () => !closing && (await server.readyForRestart()),
				async () => {
					if (closing) return;
					const port = String(listenPort());
					await shutdown();
					// The desktop owns the window and will follow the new managed release.
					if (desktopPipe) process.exit(75);
					process.execve?.(process.execPath, [process.execPath, paths.bin, "--port", port], {
						...process.env,
						TOME_HOST_LAUNCH: "service",
					});
				},
			),
		);
	}
	const server = await createTomeServer({
		backgroundHost,
		...(temporaryPhoneEmail !== undefined && { temporaryPhoneEmail }),
		appExtensions,
		port: args.port,
		...(phoneOrigin
			? {
					phone: {
						origin: phoneOrigin,
						...(relayFile || gateway || machineGateway
							? {
									tunnel: {
										file: relayFile ?? join(args.dataDir, machineGateway ? "machines.json" : "tunnel.json"),
										...(gateway !== undefined && { gateway }),
										...(machineGateway !== undefined && { machineGateway }),
									},
								}
							: {}),
						...(cert && key ? { tls: { cert: readFileSync(cert), key: readFileSync(key) } } : {}),
						sharing: process.env.TOME_SHARING === "1",
						remoteTasks: process.env.TOME_REMOTE_TASKS === "1",
						port: phonePort,
						...(process.env.TOME_PUSH_CONTACT !== undefined && {
							pushContact: process.env.TOME_PUSH_CONTACT,
						}),
					},
				}
			: {}),
		...(args.policyFile && { policyFile: args.policyFile }),
		...(args.shortcutsFile && { shortcutsFile: args.shortcutsFile }),
		dataDir: args.dataDir,
		webDistDir: findWebDist(),
		useLock: args.useLock,
		devMode: args.devMode,
		offeredExtensions: args.offeredExtensions,
		disabledApps: args.disabledApps,
		extensionFiles: args.extensionFiles,
		disabledExtensions: args.disabledExtensions,
		watchExtensions: args.watchExtensions,
		sessionWorkers: args.sessionWorkers,
		isolateWorkspaces: args.isolateWorkspaces,
	});

	if (tunnel) {
		try {
			const { startPhoneTunnel } = await import("./plugins/devices/server/phone-tunnel.js");
			stopTunnel = await startPhoneTunnel(tunnel);
		} catch (error) {
			await server.close();
			throw error;
		}
	}
	const stop = () => {
		if (closing) return;
		void shutdown().then(
			() => process.exit(0),
			(error: unknown) => {
				console.error("Could not finish tome shutdown", error);
				process.exit(1);
			},
		);
	};
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
	if (desktopPipe) {
		process.stdin.once("end", stop);
		process.stdin.once("error", stop);
		process.stdin.resume();
		if (process.stdin.readableEnded || process.stdin.destroyed) stop();
	}
	console.log(`tome ready at ${server.url}`);
	if (args.openBrowser) openUrl(server.url);
}

if (import.meta.main)
	runCli(process.argv.slice(2)).catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});
