import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { createTomeServer } from "../../../src/http/http-server.ts";
import { network } from "../server/network.ts";

const [dataDir, port, reportId, stage] = process.argv.slice(2);
network.connect = () => new WebSocket(`ws://127.0.0.1:${Number(port)}`);
network.request = async (url, options) => {
	if (!url.endsWith("/messages")) throw new Error("Unexpected Discord request");
	const { nonce } = JSON.parse(options.body);
	if (stage === "before") {
		process.send({ sending: nonce });
		return new Promise(() => {});
	}
	return Response.json({ id: nonce });
};

const host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
const model = fauxProvider({ provider: "faux-a2a", models: [{ id: "faux-1", name: "Faux 1", reasoning: false }] });
model.setResponses([fauxAssistantMessage("A local reply")]);
host.auth.models.setProvider(model.provider);
async function read(path) {
	const response = await fetch(`${host.url}/api/${path}`, { headers: { "x-tome-token": host.token } });
	if (!response.ok) throw new Error(`Host returned ${response.status}`);
	return response.json();
}
try {
	let bot = (await read("discord"))[0];
	while (bot.state !== "online") {
		await delay(30);
		bot = (await read("discord"))[0];
	}
	const activity = () => read(`discord/${bot.id}/links/${bot.links[0].channel}`);
	const report = await read(`reports/${reportId}`);
	process.send({ ready: true, chats: report.history[0].chats, history: (await activity()).map((row) => row.state) });
	if (stage === "before") await once(process, "disconnect");
	else {
		while ((await activity())[0]?.state !== "sent") await delay(30);
		process.send({ calls: model.state.callCount, history: (await activity()).map((row) => [row.id, row.state]) });
	}
} finally {
	await host.close();
	process.disconnect();
}
