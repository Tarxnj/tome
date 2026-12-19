import { homedir } from "node:os";
import { join } from "node:path";
import { grantHost, registeredHosts, revokeHost, inviteHost } from "./grants.ts";
import { serveRelay } from "./gateway.ts";
import { hostname } from "./transport.ts";
import { createInterface } from "node:readline/promises";

export async function relayCommand(args: string[], program = "tome-tunnel") {
	const [command, address, file] = args;
	const usage = `${program} serve | list | link <group> <name> | join <file> | machine <group> <workspace-origin> <gateway-origin> <file> | invite <workspace-origin> <gateway-origin> | enroll <file> | grant <https-origin> <file> | revoke <https-origin>`;
	if (command === "--help" || command === "-h") return console.log(usage);
	const dir = process.env.TOME_RELAY_DIR || join(homedir(), ".tome-relay");
	const control = Number(process.env.TOME_RELAY_CONTROL_PORT || 8443);
	if (command === "link" && address && file && args.length === 3) {
		const domain = process.env.TOME_RELAY_DOMAIN;
		if (!domain || process.env.TOME_RELAY_PASSTHROUGH || !/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(file))
			throw new Error("Set TOME_RELAY_DOMAIN on a trusted gateway and choose a short machine name.");
		const origin = new URL(`https://${file}.${domain}:${process.env.TOME_RELAY_PORT || 443}`);
		if (origin.hostname !== `${file}.${domain}`) throw new Error("Use a bare DNS domain.");
		console.log(
			inviteHost(dir, origin.origin, new URL(`https://${origin.hostname}:${control}`).origin, Date.now(), address),
		);
	} else if (command === "machine" && address && file && args[3] && args[4] && args.length === 5) {
		if (process.env.TOME_RELAY_PASSTHROUGH) throw new Error("Use a trusted gateway for machine groups.");
		grantHost(dir, file, args[4], control, { group: address, gateway: args[3] });
		console.log("Machine enrolled. Transfer the file privately. Use Devices on each host to grant access.");
	} else if (command === "invite" && address && file && args.length === 3) {
		if (hostname(address) !== process.env.TOME_RELAY_PASSTHROUGH)
			throw new Error("Set TOME_RELAY_PASSTHROUGH to the workspace hostname.");
		console.log(inviteHost(dir, address, file));
	} else if ((command === "enroll" || command === "join") && address && args.length === 2) {
		const input = createInterface({ input: process.stdin, output: process.stderr });
		try {
			if (command === "join")
				console.error(
					"Only join your own group. Members see connection status. Each host must grant access to chats and tasks.",
				);
			const link = await input.question("Private relay invitation: ", { signal: AbortSignal.timeout(120000) });
			const { enrollHost } = await import("./host.ts");
			await enrollHost(link.trim(), address, undefined, command === "join");
			if (command === "join") return console.log("Linked. Set TOME_RELAY_FILE to this file and start the host.");
			console.log("Workspace enrolled. Start the host with its private relay file and phone TLS certificate.");
		} finally {
			input.close();
		}
	} else if (command === "grant" && address && file && args.length === 3) {
		if (process.env.TOME_RELAY_PASSTHROUGH) throw new Error(`Use ${program} invite for a passthrough host.`);
		grantHost(dir, address, file, control);
		console.log("Relay file created. Transfer it privately to the host.");
	} else if (command === "list" && args.length === 1) {
		for (const name of registeredHosts(dir)) console.log(name);
	} else if (command === "revoke" && address && args.length === 2) {
		revokeHost(dir, address);
		console.log("Host revoked. Active connections close within 15 seconds.");
	} else if (command === "serve" && args.length === 1) {
		const { TOME_RELAY_CERT: cert, TOME_RELAY_KEY: key } = process.env;
		if (!cert || !key) throw new Error("Provide TOME_RELAY_CERT and TOME_RELAY_KEY on the gateway.");
		const passthrough = process.env.TOME_RELAY_PASSTHROUGH;

		const gateway = await serveRelay({
			...(passthrough ? { passthrough } : {}),
			dir,
			cert,
			key,
			bind: process.env.TOME_RELAY_BIND || "0.0.0.0",
			port: Number(process.env.TOME_RELAY_PORT || 443),
			control,
		});
		const shutdown = () => void gateway.close();
		process.once("SIGINT", shutdown);
		process.once("SIGTERM", shutdown);
		console.log(`Listening on HTTPS port ${gateway.port} and host port ${gateway.control}.`);
	} else throw new Error(`Use ${usage}.`);
}
