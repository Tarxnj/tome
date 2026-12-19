import { definePlugin, PluginHost } from "@tome/spine";
import { createRegistry, type Extension } from "@tome/agent";

const status = definePlugin({
	name: "status",
	version: "1",
	agent: { sections: [{ key: "stock", render: async () => "Show stock" }] },
});
const first: string | undefined = status.agent?.sections[0]?.key;
const host = new PluginHost([status]);
const second: string | undefined = host.extensions()[0]?.sections[0]?.key;
const contributions: readonly Extension[] = host.extensions();
createRegistry(contributions);
void [first, second];

// @ts-expect-error A contribution must be an object.
definePlugin({ name: "status", version: "1", agent: "tools" });
// @ts-expect-error The plugin supplies the contribution name.
definePlugin({ name: "status", version: "1", agent: { name: "other" } });
