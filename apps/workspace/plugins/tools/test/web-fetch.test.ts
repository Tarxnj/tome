import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { afterEach, expect, it, vi } from "vitest";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

afterEach(() => vi.unstubAllGlobals());

it("reads a redirected page, releases the unused response, and decodes readable text once", async () => {
	const { server, faux } = await startServer();
	const agentId = "agent-tome";
	await server.db.updateAgent(agentId, { enabledTools: ["web_fetch"] });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const cancelled = vi.fn();
	const http = vi.fn(async (url: string) => {
		const path = new URL(url).pathname;
		if (path === "/home")
			return new Response(new ReadableStream({ cancel: cancelled }), {
				status: 302,
				headers: { location: "/report" },
			});
		if (path === "/report")
			return new Response(
				"<style>hidden</style><p>First<br>Second &amp; third</p><p>Escape &lt; as &amp;lt;</p><script>hidden</script>",
				{
					headers: { "content-type": "TEXT/HTML; charset=utf-8" },
				},
			);
		if (path === "/empty") return new Response(null, { status: 204 });
		if (path === "/moved") return new Response(null, { status: 301 });
		return new Response("Try later", { status: 503 });
	});
	vi.stubGlobal("fetch", http);
	const run = async (path: string) => {
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("web_fetch", { url: `https://1.1.1.1/${path}` }, { id: path })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Done"),
		]);
		await server.runtime.sendMessage(chat.id, { content: path });
		await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
		const detail = await server.runtime.getChannelDetail(chat.id);
		return detail?.messages.flatMap((m) => m.toolCalls ?? []).find((c) => c.id === path);
	};
	const report = await run("home");
	expect(http.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(["/home", "/report"]);
	expect(cancelled).toHaveBeenCalledOnce();
	expect(report?.result).toContain("First\nSecond & third");
	expect(report?.result).toContain("Escape < as &lt;");
	expect(report?.result).not.toContain("hidden");
	expect((await run("empty"))?.result).toContain("empty response");
	expect((await run("moved"))?.result).toContain("no Location");
	expect((await run("busy"))?.result).toContain("Try later");
});
