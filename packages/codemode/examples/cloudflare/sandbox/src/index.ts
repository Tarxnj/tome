export { CodemodeSandboxDurableObject as Sandbox } from "@tome/codemode/cloudflare";

export default {
	fetch: () => new Response("Not found", { status: 404 }),
};
