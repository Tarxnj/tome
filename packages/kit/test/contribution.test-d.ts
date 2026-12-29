import { expectTypeOf } from "vitest";
import { Type } from "typebox";
import { definePlugin, PluginHost, type PluginService } from "@tome/kit";
import { createRegistry, type Extension } from "@tome/agent";

expectTypeOf<PluginService<string, never>["instance"]>().toEqualTypeOf<ReturnType<typeof crypto.randomUUID>>();

const status = definePlugin({
	name: "status",
	version: "1",
	agent: { sections: [{ key: "stock", render: async () => "Show stock" }] },
});
const first: string | undefined = status.agent?.sections[0]?.key;
const host = new PluginHost([status]);
void host.start();
const second: string | undefined = host.extensions()[0]?.sections[0]?.key;
const contributions: readonly Extension[] = host.extensions();
createRegistry(contributions);
void [first, second];

const ledger = definePlugin<{ org: string }, { path: string }, { get(key: string): string }>({
	name: "ledger",
	version: "1",
	start: ({ org }) => ({ handle: ({ path }) => path === org }),
});
const services = new PluginHost([status, ledger]);
expectTypeOf(services.start).parameter(0).toEqualTypeOf<{ org: string }>();
expectTypeOf(services.handle).parameter(0).toEqualTypeOf<{ path: string }>();
void services.withResources(async (items) => items.get("ledger")?.api.read({ get: (key) => key }, "main", "invoice"));

const approvals = definePlugin<
	{ org: string; team: string },
	{ path: string; ticket: string },
	{ get(key: string): string; save(): void }
>({
	name: "approvals",
	version: "1",
	start: ({ team }) => ({ handle: ({ ticket }) => ticket === team }),
});
for (const combined of [new PluginHost([ledger, approvals]), new PluginHost([approvals, status, ledger])]) {
	expectTypeOf(combined.start).parameter(0).toEqualTypeOf<{ org: string; team: string }>();
	expectTypeOf(combined.handle).parameter(0).toEqualTypeOf<{ path: string; ticket: string }>();
	void combined.withResources(async (items) => {
		const service = items.get("ledger")?.api;
		if (service) expectTypeOf(service.list).parameter(0).toEqualTypeOf<{ get(key: string): string; save(): void }>();
	});
}

services.http({
	origin: "https://app.example",
	authenticate: (_request, use) => use(Type.Object({ path: Type.String() }), "path-provider"),
});
services.http({
	origin: "https://app.example",
	// @ts-expect-error The host needs a principal with a path.
	authenticate: (_request, use) => use(Type.Object({ id: Type.String() }), "id-provider"),
});

// @ts-expect-error A contribution must be an object.
definePlugin({ name: "status", version: "1", agent: "tools" });
// @ts-expect-error The plugin supplies the contribution name.
definePlugin({ name: "status", version: "1", agent: { name: "other" } });
