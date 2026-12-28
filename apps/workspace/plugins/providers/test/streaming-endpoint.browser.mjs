import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { collectPage, createTestHost, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

const model = "timetable-reasoning";
const key = "local-test-only";

function endpoint() {
	const requests = [];
	const revealText = Promise.withResolvers();
	const read = Promise.withResolvers();
	const answer = Promise.withResolvers();
	const server = createServer(async (req, res) => {
		if (req.headers.authorization !== `Bearer ${key}`) return res.writeHead(401).end();
		if (req.url === "/v1/models")
			return res
				.writeHead(200, { "content-type": "application/json" })
				.end(JSON.stringify({ data: [{ id: model }] }));
		if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
		let data = "";
		for await (const chunk of req.setEncoding("utf8")) data += chunk;
		const n = requests.push(JSON.parse(data)) - 1;
		res.writeHead(200, { "content-type": "text/event-stream" });
		function send(delta, finishReason = null) {
			const event = {
				id: `answer-${n}`,
				object: "chat.completion.chunk",
				created: 1,
				model,
				choices: [{ index: 0, delta, finish_reason: finishReason }],
			};
			res.write(`data: ${JSON.stringify(event)}\n\n`);
		}
		send({ role: "assistant" });
		if (n === 0) {
			send({ reasoning_content: "**Reviewing the timetable**" });
			await revealText.promise;
			send({ content: "Checking the station." });
			await read.promise;
			send({
				tool_calls: [
					{ index: 0, id: "timetable", type: "function", function: { name: "read", arguments: '{"path":"time' } },
				],
			});
			send({ tool_calls: [{ index: 0, function: { arguments: 'table.txt"}' } }] });
			send({}, "tool_calls");
		} else {
			if (n === 1) await answer.promise;
			send({ content: n === 1 ? "The station is Union." : "The destination is Ottawa." });
			send({}, "stop");
		}
		res.end("data: [DONE]\n\n");
	});
	return { server, requests, revealText, read, answer };
}

export async function checkStreamingEndpoint(browser) {
	const { server, requests, revealText, read, answer } = endpoint();
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage();
	page.setDefaultTimeout(15000);
	try {
		await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
		await fixture.open(page, "/settings/providers");
		await page.getByRole("button", { name: /^Custom server/ }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Name", { exact: true }).fill("Station");
		await dialog.getByLabel("Base URL").fill(`http://127.0.0.1:${server.address().port}/v1`);
		await dialog.getByLabel("API key (optional)").fill(key);
		await dialog.getByRole("button", { name: "Discover" }).click();
		await dialog.getByRole("button", { name: model }).click();
		await dialog.getByText("Model settings", { exact: true }).click();
		await dialog.getByLabel("Context window").fill("8192");
		await dialog.getByLabel("Max output").fill("1024");
		await dialog.getByRole("button", { name: "Save endpoint" }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.getByRole("group", { name: "Station" }).getByText("Default", { exact: true }).waitFor();
		const { host } = fixture;
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const agent = await host.db.getAgent("agent-tome", chat.id);
		const result = "Local trip code 5790";
		await writeFile(join(agent.workspaceDir, "timetable.txt"), result);
		await visitPage(page, `${host.url}/channel/${chat.id}`);
		const field = page.getByLabel("Message", { exact: true });
		async function send(text, shortcut = "Enter") {
			await field.fill(text);
			await field.press(shortcut);
		}
		const first = "Check the timetable.";
		await send(first);
		await page
			.getByText(/Thinking…/)
			.first()
			.waitFor();
		revealText.resolve();
		await page.getByText("Checking the station.", { exact: true }).first().waitFor();
		const waiting = page.getByRole("region", { name: "Waiting messages" });
		const steer = ["Use station Union.", "Check the arrival time."];
		const queue = ["Next give the destination.", "Add the day."];
		for (const text of [...steer, ...queue]) {
			await send(text, queue.includes(text) ? "Alt+Enter" : "Enter");
			await waiting.getByText(text, { exact: true }).waitFor();
		}
		read.resolve();
		await waiting.getByText(steer[0], { exact: true }).waitFor({ state: "hidden" });
		await waiting.getByText(queue[0], { exact: true }).waitFor();
		answer.resolve();
		await page.getByText("The destination is Ottawa.", { exact: true }).first().waitFor();
		await waiting.waitFor({ state: "hidden" });
		await visitPage(page);
		await page.getByText("The destination is Ottawa.", { exact: true }).first().waitFor();
		for (const request of requests) {
			assert.equal(request.model, model);
			assert.equal(request.stream, true);
			assert.equal(request.max_tokens ?? request.max_completion_tokens, 1024);
		}
		assert.deepEqual(
			requests.map(({ messages }) =>
				messages.filter((m) => m.role === "tool" || m.role === "user").map((m) => m.content),
			),
			[[first], [first, result, ...steer], [first, result, ...steer, ...queue]],
		);
		await collectPage(page);
	} finally {
		revealText.resolve();
		read.resolve();
		answer.resolve();
		server.close();
		server.closeAllConnections();
		await page.close();
		await fixture.dispose();
	}
}
