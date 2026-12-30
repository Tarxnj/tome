import { systemErrorCode } from "../../../src/system-error.js";
import { HostActionSchema, type BootstrapData } from "@tome/shared";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { appRoot } from "../../../src/app-paths.js";
import { installedAt, installPaths } from "./install.js";

const label = "run.tome.host";
const marker = "Managed by tome background";
const unit = `${label}.service`;
const usage =
	"Use tome background enable [--port <port>], status, restart or disable. Linux also supports start and stop.";

function literal(text: string) {
	if (/[\r\n\0]/.test(text)) throw new Error("Invalid service value");
	return text;
}

export function serviceDefinition(platform: "linux" | "darwin", bin: string, port: number, env: NodeJS.ProcessEnv) {
	const args = [process.execPath, bin, "--port", String(port)];
	const vars = [
		"PATH",
		"TOME_POLICY_FILE",
		"TOME_SHORTCUTS_FILE",
		"TOME_RELAY_FILE",
		"TOME_OUTBOX_FILE",
		"TOME_BACKUP_DIR",
		"TOME_WHISPER_MODEL",
		"TOME_WHISPER_CLI",
		"TOME_ESPEAK_CLI",
		"TOME_MACHINE_GATEWAY",
		"TOME_RELAY_GATEWAY",
		"TOME_TUNNEL_TOKEN_FILE",
		"TOME_SQLITE_SYNCHRONOUS",
		"TOME_PHONE_CERT",
		"TOME_PHONE_KEY",
		"TOME_PHONE_PORT",
		"TOME_PHONE_ORIGIN",
		"TOME_SHARING",
		"TOME_SESSION_WORKERS",
		"TOME_ISOLATE_WORKSPACES",
	].flatMap((key) => {
		const value = env[key];
		return value ? [{ key, value }] : [];
	});
	if (platform === "darwin") {
		const xml = (text: string) =>
			literal(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
		return `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${marker} -->
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${args.map((arg) => `<string>${xml(arg)}</string>`).join("")}</array>
<key>EnvironmentVariables</key><dict>${vars.map(({ key, value }) => `<key>${key}</key><string>${xml(value)}</string>`).join("")}</dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>5</integer>
</dict></plist>\n`;
	}
	const quote = (s: string) => JSON.stringify(literal(s).replaceAll("%", "%%"));
	return `# ${marker}
[Unit]
Description=tome workspace
[Service]
Type=exec
Environment=TOME_HOST_LAUNCH=service
ExecStart=${quote(process.execPath)} ${quote(bin.replaceAll("$", "$$$$"))} --port ${port}
${vars.map(({ key, value }) => `Environment=${quote(`${key}=${value}`)}`).join("\n")}
Restart=on-failure
RestartSec=5
UMask=0077
[Install]
WantedBy=default.target
`;
}

function location() {
	return process.platform === "darwin"
		? join(homedir(), "Library/LaunchAgents", `${label}.plist`)
		: join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd/user", unit);
}
export function backgroundEnabled() {
	if (process.platform === "win32") return false;
	try {
		const text = readFileSync(location(), "utf8");
		if (!text.split("\n", 2).some((line) => line === `# ${marker}` || line === `<!-- ${marker} -->`))
			throw new Error("Existing service belongs to another installation.");
		return true;
	} catch (error) {
		if (systemErrorCode(error) === "ENOENT") return false;
		throw error;
	}
}

function systemd(...command: string[]) {
	execFileSync("systemctl", ["--user", ...command], { stdio: "inherit", timeout: 30_000 });
}

export function backgroundCommand(args: string[], hostEnv?: NodeJS.ProcessEnv) {
	const [action, flag, raw] = args;
	if (
		!action ||
		(!["enable", "disable", "restart", "status"].includes(action) &&
			!(process.platform === "linux" && ["start", "stop"].includes(action))) ||
		(args.length !== 1 && !(action === "enable" && flag === "--port" && args.length === 3))
	)
		throw new Error(usage);
	const port = Number(raw ?? process.env.TOME_PORT ?? 4188);
	if (action === "enable" && (!Number.isInteger(port) || port < 1 || port > 65535))
		throw new Error("Invalid service port.");
	const platform = process.platform;
	if (platform !== "linux" && platform !== "darwin") throw new Error("Background mode requires systemd or launchd.");
	const file = location();
	const active = backgroundEnabled();
	if (!process.getuid) throw new Error("Unable to identify the current service user.");
	const domain = `gui/${process.getuid()}`;
	const target = `${domain}/${label}`;
	function launchctl(...command: string[]) {
		execFileSync("launchctl", command, { stdio: "inherit" });
	}
	if (action === "enable") {
		const paths = installPaths();
		if (!installedAt(paths, appRoot)) throw new Error("Background mode requires the managed installation.");
		if (active) throw new Error("Disable the current service first.");
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, serviceDefinition(platform, paths.bin, port, hostEnv ?? process.env), {
			flag: "wx",
			mode: 0o600,
		});
		try {
			if (platform === "linux") {
				systemd("daemon-reload");
				systemd("enable", unit);
				if (!hostEnv) systemd("start", unit);
			} else launchctl("bootstrap", domain, file);
		} catch (error) {
			if (platform === "linux") {
				try {
					systemd("disable", unit);
				} catch (cleanup) {
					process.emitWarning(`Could not remove the login link: ${String(cleanup)}`);
				}
			}
			unlinkSync(file);
			throw error;
		}
	} else if (!active) {
		if (action === "restart" || action === "start") throw new Error("Enable the service first.");
		console.log("Background service is disabled.");
	} else if (action === "disable") {
		if (platform === "linux") systemd("disable", ...(hostEnv ? [] : ["--now"]), unit);
		else launchctl("bootout", target);
		unlinkSync(file);
		if (platform === "linux") systemd("daemon-reload");
	} else if (platform === "linux") {
		if (action === "status") systemd("status", "--no-pager", unit);
		else systemd(action, unit);
	} else if (action === "restart") launchctl("kickstart", "-k", target);
	else launchctl("print", target);
}

export function hostControls(
	mode: NonNullable<BootstrapData["backgroundHost"]>,
	port: () => number,
	shutdown: () => Promise<void>,
): AppExtension {
	return {
		name: "background-host",
		start({ db }) {
			let stopping = false;
			return {
				async handle({ url, method, device, req, res }) {
					if (url.pathname !== "/api/installation/background" || method !== "POST") return false;
					if (device) throw new HttpError(403, "Manage the app on the host.");
					const { action } = parseSchema(HostActionSchema, await readJsonBody(req, 1024));
					if (stopping) throw new HttpError(409, "The host is shutting down.");
					if (action !== "stop") {
						if ((action === "enable") !== (mode === "desktop") || backgroundEnabled() !== (mode === "service"))
							throw new HttpError(409, "The background setting changed. Reopen tome.");
						backgroundCommand(action === "enable" ? ["enable", "--port", String(port())] : ["disable"], {
							...process.env,
							TOME_POLICY_FILE: db.policy.file?.path,
							TOME_SHORTCUTS_FILE: db.policy.installation?.path,
						});
					}
					stopping = true;
					sendJson(res, 202, { restarting: action === "enable" });
					// Finish this request before shutdown drains the extension and releases the workspace lock.
					setImmediate(() => {
						void shutdown()
							.then(() => {
								if (action === "enable") backgroundCommand(["start"]);
							})
							.catch((error: unknown) => {
								console.error("Could not finish the host change", error);
								process.exitCode = 1;
							});
					});
					return true;
				},
			};
		},
	};
}
