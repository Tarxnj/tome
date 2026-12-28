import type { Provider } from "@tome/ai";
import { definePlugin, type AppExtension } from "@tome/server/v1";
import type { createTestHost } from "@tome/server/v1/testing";

export const service = definePlugin({
	name: "health",
	version: "1",
	start: () => ({ handle: ({ url }) => url.pathname === "/health" }),
}) satisfies AppExtension;
const agentPlugin: AppExtension = definePlugin({ name: "support", version: "1", agent: {} });
const workspace: AppExtension = definePlugin({
	name: "notes",
	version: "1",
	agent: { ui: { id: "notes", name: "Notes", views: ["panel"], html: "<p>Ready</p>" } },
});
const files: Parameters<typeof createTestHost>[0] = {
	extensionFiles: ["policy.mjs"],
	offeredExtensions: ["counter.ts"],
	watchExtensions: true,
};
export function supportModels(provider: Provider): AppExtension {
	return definePlugin({ name: "support", version: "1", agent: { providers: [provider] } });
}
void [service, agentPlugin, workspace, files];

// @ts-expect-error The host assigns the version of the plugin protocol.
definePlugin({ name: "bad", version: "1", apiVersion: 2 });
// @ts-expect-error A missing contribution must be omitted under exact optional types.
definePlugin({ name: "bad", version: "1", agent: undefined });
// @ts-expect-error The host supplies the agent name.
definePlugin({ name: "notes", version: "1", agent: { name: "other" } });
