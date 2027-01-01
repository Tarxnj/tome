import { expect } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start, stop } = useChatHost();
export const agentId = "agent-tome";
const origin = "https://review.example.test";
const config = { devMode: true, phone: { port: 0, origin, sharing: true }, disabledExtensions: ["codemode"] as const };
export const send = (value: object) => ({
	method: "POST",
	// Large JSON fixtures can block the in-process client past the server's idle socket timeout.
	headers: { "content-type": "application/json", connection: "close" },
	body: JSON.stringify(value),
});
export async function json(response: Response) {
	const body = await response.json();
	expect(response.ok, body.error).toBe(true);
	return body;
}

export async function open(kind: "document" | "board" = "document") {
	let host = await start(config);
	const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const root = `/api/channels/${chat.id}`;
	const notes = (change?: object) => host.call(`${root}/notes`, change ? send(change) : undefined);
	const owner = (packet: object, doc = document, mode = kind) =>
		host.call(`${root}/notes?${mode}=${doc}`, send(packet));
	const { id, document } = await json(
		await notes({ action: "new-document", title: "Field guide", ...(kind === "board" && { kind }) }),
	);
	async function invite(name: string, role = "collaborator") {
		const { url } = await json(await host.call(`${root}/sharing`, send({ name, role })));
		const invite = new URL(url);
		const path = () => `http://127.0.0.1:${host.live.phonePort}/api${invite.pathname}`;
		const joined = await fetch(`${path()}/join`, { ...send({ token: invite.hash.slice(1) }), headers: { origin } });
		const cookie = expectPresent(expectPresent(joined.headers.get("set-cookie")).split(";")[0]);
		return {
			member: invite.pathname.split("/").pop(),
			post: (packet: object, manage = false) =>
				fetch(`${path()}/notes${manage ? "" : `?${kind}=${document}`}`, {
					...send(packet),
					headers: { origin, cookie },
				}),
		};
	}
	async function restart() {
		await stop();
		host = await start(config);
		return host;
	}
	return { host, id, chat, notes, owner, document, invite, restart };
}
