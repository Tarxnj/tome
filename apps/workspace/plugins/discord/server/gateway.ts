import { Type } from "typebox";
import { DiscordIdSchema, type DiscordBot, trySchema } from "@tome/shared";
import { parseJson } from "@tome/spine/json";
import { network } from "./network.js";

const Frame = Type.Object({
	op: Type.Integer(),
	s: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
	t: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	d: Type.Unknown(),
});
const Hello = Type.Object({ heartbeat_interval: Type.Integer({ minimum: 1000, maximum: 120_000 }) });
const Ready = Type.Object({
	user: Type.Object({ id: DiscordIdSchema }),
	session_id: Type.String(),
	resume_gateway_url: Type.String(),
});
const origin = "wss://gateway.discord.gg";
const refused = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

function resumeOrigin(value: string) {
	return /^wss:\/\/gateway(?:-[a-z0-9-]+)?\.discord\.gg\/?$/.test(value) ? value.replace(/\/$/, "") : origin;
}

export function listenForMentions(bot: string, token: string, receive: (event: unknown) => void) {
	let state: DiscordBot["state"] = "connecting";
	let active: ReturnType<typeof network.connect> | undefined;
	let reconnect: NodeJS.Timeout | undefined;
	let resume: { session: string; url: string } | undefined;
	let sequence: number | null = null;
	let attempts = 0;
	function open() {
		const socket = network.connect(`${resume?.url ?? origin}/?v=10&encoding=json`);
		active = socket;
		let beat: NodeJS.Timeout | undefined;
		let acknowledged = true;
		const deadline = setTimeout(() => socket.terminate(), 20_000);
		deadline.unref();
		function send(op: number, d: unknown) {
			socket.send(JSON.stringify({ op, d }));
		}
		function pulse() {
			acknowledged = false;
			send(1, sequence);
		}
		function handle(input: unknown) {
			const frame = trySchema(Frame, input);
			if (!frame.success) return;
			const { op, d, s, t } = frame.data;
			if (op === 10) {
				const hello = trySchema(Hello, d);
				if (!hello.success || beat) return socket.terminate();
				const interval = hello.data.heartbeat_interval;
				function heartbeat() {
					if (!acknowledged) return socket.terminate();
					pulse();
					beat = setTimeout(heartbeat, interval);
					beat.unref();
				}
				beat = setTimeout(heartbeat, Math.floor(interval * Math.random()));
				beat.unref();
				if (resume) send(6, { token, session_id: resume.session, seq: sequence });
				else
					send(2, { token, intents: 513, properties: { os: process.platform, browser: "tome", device: "tome" } });
			} else if (op === 11) acknowledged = true;
			else if (op === 1) pulse();
			else if (op === 7 || op === 9) {
				if (op === 9 && d !== true) resume = undefined;
				socket.terminate();
			} else if (op === 0 && beat && typeof s === "number") {
				if (t === "READY") {
					const ready = trySchema(Ready, d);
					if (!ready.success || ready.data.user.id !== bot) {
						state = "refused";
						return socket.terminate();
					}
					resume = { session: ready.data.session_id, url: resumeOrigin(ready.data.resume_gateway_url) };
				}
				// A resumed session receives its missed dispatches before the final RESUMED event.
				if (!resume || state === "refused") return;
				sequence = s;
				if (t === "READY" || t === "RESUMED") {
					clearTimeout(deadline);
					attempts = 0;
					state = "online";
				} else if (t === "MESSAGE_CREATE") receive(d);
			}
		}
		socket.on("message", (raw, binary) => {
			if (active !== socket || binary) return;
			try {
				handle(parseJson(raw.toString()));
			} catch {
				socket.terminate();
			}
		});
		socket.on("error", () => socket.terminate());
		socket.on("close", (code) => {
			clearTimeout(deadline);
			clearTimeout(beat);
			if (active !== socket) return;
			active = undefined;
			if (state === "refused" || refused.has(code)) {
				state = "refused";
				return;
			}
			if (code === 4007 || code === 4009) resume = undefined;
			if (!resume) sequence = null;
			state = "retrying";
			const backoff = Math.min(60_000, (resume ? 1000 : 5000) * 2 ** Math.min(attempts++, 6));
			reconnect = setTimeout(open, backoff + Math.random() * 1000);
			reconnect.unref();
		});
	}
	open();
	return {
		get state() {
			return state;
		},
		close() {
			clearTimeout(reconnect);
			const socket = active;
			active = undefined;
			socket?.terminate();
		},
	};
}
