import { join } from "node:path";
import type { OwnerRequest, OwnerReply } from "./owner-process.js";
import { deviceSettings, type PhoneAccess } from "./phone-access.js";
import { startOwnerHost, type TomeServerInstance } from "../../../src/http/http-server.js";

let access: PhoneAccess | undefined;
let opening: Promise<TomeServerInstance> | undefined;
let closing: Promise<void> | undefined;

function close() {
	closing ??= (async () => {
		const server = await opening?.catch(() => undefined);
		await server?.close();
	})();
	return closing;
}

async function handle(command: OwnerRequest["command"]) {
	switch (command.op) {
		case "open": {
			if (opening || closing) throw new Error("Already opened.");
			opening = startOwnerHost(
				{
					...command.options,
					dataDir: join(process.cwd(), "space"),
					port: 0,
					devMode: false,
					phone: { origin: command.origin, port: 0 },
				},
				{
					...command.account,
					proof: command.proof,
					bind: (phone) => {
						access = phone;
					},
				},
			);
			const server = await opening;
			if (!server.phonePort || !access) throw new Error("Missing owner host.");
			return server.phonePort;
		}
		case "close":
			await close();
			return true;
	}
	if (!access || closing) throw new Error("No open account.");
	switch (command.op) {
		case "login":
			return access.signInOwner(command.name);
		case "sessions":
			return (await deviceSettings(access.db, access.origin)).devices;
		case "idle":
			return (await opening)?.readyForRestart() ?? false;
		case "revoke":
			await access.revoke(command.session);
			return true;
	}
}

function exit() {
	void close().then(
		() => process.exit(0),
		() => {
			console.error("The owner workspace did not shut down cleanly.");
			process.exit(1);
		},
	);
}
process.once("disconnect", exit);
process.once("SIGTERM", exit);
process.once("SIGINT", exit);
process.on("message", ({ seq, command }: OwnerRequest) => {
	const reply = (message: OwnerReply) => {
		if (!process.connected) return;
		process.send?.(message, () => {
			if (command.op === "close") exit();
		});
	};
	void handle(command).then(
		(value) => reply({ ok: true, seq, value }),
		(error) => {
			if (command.op === "open")
				process.emitWarning(error instanceof Error ? error.message : "Failed to open workspace.");
			reply({ ok: false, seq });
		},
	);
});
