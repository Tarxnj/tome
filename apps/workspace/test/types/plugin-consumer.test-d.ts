import { definePlugin, type AppExtension } from "@tome/server/v1";
const service: AppExtension = definePlugin({
	name: "health",
	version: "1",
	start: () => ({ handle: ({ url }) => url.pathname === "/health" }),
});
const agentPlugin: AppExtension = definePlugin({ name: "support", version: "1", agent: {} });
const workspace: AppExtension = definePlugin({
	name: "notes",
	version: "1",
	agent: { ui: { id: "notes", name: "Notes", views: ["panel"], html: "<p>Ready</p>" } },
});
void [service, agentPlugin, workspace];

// @ts-expect-error The host assigns the version of the plugin protocol.
definePlugin({ name: "bad", version: "1", apiVersion: 2 });
// @ts-expect-error A missing contribution must be omitted under exact optional types.
definePlugin({ name: "bad", version: "1", agent: undefined });
// @ts-expect-error The host supplies the agent name.
definePlugin({ name: "notes", version: "1", agent: { name: "other" } });
