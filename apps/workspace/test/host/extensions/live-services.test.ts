import { fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";
import { definePlugin, type AppExtension } from "../../../src/extensions/v1.js";

it("publishes service, agent and views together, drains old work and discards an invalid candidate", async () => {
	const retired: string[] = [];
	const called: string[] = [];
	const entered = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	function glossary(version: string, name = "read_term"): AppExtension {
		return definePlugin({
			name: "glossary",
			version,
			reload: "live",
			start() {
				return {
					handle({ url, res }) {
						if (url.pathname !== "/api/glossary") return false;
						res.end(version);
						return true;
					},
					close() {
						retired.push(version);
					},
				};
			},
			agent: {
				ui: { id: "glossary", name: "Glossary", views: ["panel"], html: version },
				tools: [
					{
						name,
						description: "Look up a term",
						parameters: Type.Object({}),
						async execute() {
							called.push(version);
							if (version === "v1") {
								entered.resolve();
								await finish.promise;
							}
							return { output: [{ type: "text", text: version }] };
						},
					},
				],
			},
		});
	}
	const { host, request, dispose } = await createTestHost({ appExtensions: [glossary("v1")] });
	const current = async () => ({
		service: await (await request("/api/glossary")).text(),
		tools: host.runtime.extensionTools,
		html: host.runtime.views.ui[0]?.html,
	});
	const run = async () => {
		const provider = fauxProvider();
		host.auth.models.setProvider(provider.provider);
		await host.db.updateSettings({
			defaultProvider: provider.getModel().provider,
			defaultModel: provider.getModel().id,
		});
		const agentId = "agent-tome";
		await host.db.updateAgent(agentId, { enabledTools: ["read_term"] });
		const chat = await host.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		provider.setResponses([
			fauxAssistantMessage([fauxToolCall("read_term", {})], { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Read a term" });
		return chat.id;
	};
	try {
		const first = await run();
		await entered.promise;
		const replacement = host.reloadApp(glossary("v2"));
		await expect.poll(current).toEqual({ service: "v2", tools: ["read_term"], html: "v2" });
		expect(retired).toEqual([]);
		finish.resolve();
		await replacement;
		await expect.poll(() => host.runtime.isChannelRunning(first)).toBe(false);
		await expect(host.reloadApp(glossary("broken", "read"))).rejects.toThrow(/reserved/);
		expect(retired).toEqual(["v1", "broken"]);
		expect(await current()).toEqual({ service: "v2", tools: ["read_term"], html: "v2" });
		await expect(
			host.reloadApp({ name: "glossary", apiVersion: 1, version: "v3", reload: "live", start: () => ({}) }),
		).rejects.toThrow(/restart/);
		const second = await run();
		await expect.poll(() => host.runtime.isChannelRunning(second)).toBe(false);
		expect(called).toEqual(["v1", "v2"]);
		const services = await (await request("/api/app-services")).json();
		expect(services).toContainEqual(
			expect.objectContaining({ name: "glossary", version: "v2", revision: 2, reload: "live" }),
		);
	} finally {
		finish.resolve();
		await dispose();
	}
	expect(retired).toEqual(["v1", "broken", "v2"]);
});
