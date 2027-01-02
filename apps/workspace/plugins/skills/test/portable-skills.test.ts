import { mkdir, writeFile } from "node:fs/promises";
import { commandText } from "@tome/shared";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, getCurrentSystemPrompt } from "@tome/ai";
import type { ProjectSkill, Skill } from "@tome/shared";
import { expect, it } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer, scriptCall } from "../../../test/host/fixtures/test-server.js";

async function folderSkill(slug: string, header: string) {
	const host = await startServer();
	const { db, runtime } = host.server;
	const project = await db.createProject({ name: "Portable", projectMachine: "" });
	const channel = await runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const base = `.agents/skills/${slug}`;
	const root = join(project.workspaceDir, base);
	await mkdir(root, { recursive: true });
	const file = join(root, "SKILL.md");
	const source = `---\nname: ${slug}\n${header}\n---\nPrint {{raw}} $1. See references/steps.md and scripts/total.mjs.`;
	await writeFile(file, source);
	const route = `/api/skills/project/${project.id}`;
	const commands = async () =>
		(await host.api<Skill[]>(`/api/skills/templates/${project.id}?channelId=${channel.id}`)).data;
	const list = async () => (await host.api<ProjectSkill[]>(route)).data;
	const enable = async (revision: string) =>
		host.api(route, { method: "PUT", body: JSON.stringify({ slug, revision, enabled: true }) });
	return { ...host, channel, base, root, file, source, list, commands, enable };
}

it("loads standard YAML and resolves sibling resources with ordinary file and command tools", async () => {
	const slug = `plan-${"x".repeat(59)}`;
	const { server, faux, base, root, list, commands, enable, channel } = await folderSkill(
		slug,
		[
			"description: >-",
			"  Add amounts",
			"  from a ledger.",
			"license: MIT",
			"compatibility: Node.js",
			"metadata:",
			"  author: 'Team'",
			"  version: '1'",
			"allowed-tools: read bash",
		].join("\n"),
	);
	for (const folder of ["references", "scripts", "assets"]) await mkdir(join(root, folder));
	await writeFile(join(root, "references", "steps.md"), "Multiply by eight.");
	await writeFile(join(root, "assets", "number.txt"), "23");
	await writeFile(
		join(root, "scripts", "total.mjs"),
		'import {readFileSync} from "node:fs"; console.log("answer="+Number(readFileSync(new URL("../assets/number.txt", import.meta.url),"utf8"))*8);',
	);
	expect(await list()).toMatchObject([{ slug, summary: "Add amounts from a ledger.", enabled: false }]);
	expect(await commands()).toEqual([]);
	const file = expectPresent((await list())[0]);
	expect(file).toMatchObject({
		frontmatter: expect.stringContaining("license: MIT\ncompatibility: Node.js\nmetadata:"),
	});
	expect((await enable(file.revision)).status).toBe(200);
	expect(await commands()).toMatchObject([{ slug, template: { revision: file.revision } }]);
	let prompt = "",
		result = "";
	faux.setResponses([
		(ctx) => {
			prompt = getCurrentSystemPrompt(ctx.messages);
			return fauxAssistantMessage([scriptCall("load_skill", { slug }, "load")], { stopReason: "toolUse" });
		},
		(ctx) => {
			result = JSON.stringify(ctx.messages);
			return fauxAssistantMessage([fauxToolCall("read", { path: `${base}/references/steps.md` }, { id: "guide" })], {
				stopReason: "toolUse",
			});
		},
		fauxAssistantMessage([fauxToolCall("bash", { command: `node ${base}/scripts/total.mjs` }, { id: "run" })], {
			stopReason: "toolUse",
		}),
		(ctx) => {
			result += JSON.stringify(ctx.messages);
			return fauxAssistantMessage("Checked");
		},
	]);
	await server.runtime.sendMessage(channel.id, { content: "Check the ledger." });
	await expect.poll(() => server.runtime.isChannelRunning(channel.id)).toBe(false);
	expect(prompt).toContain(file.summary);
	expect(prompt).not.toContain("Print {{raw}}");
	expect(result).toContain(`${base}/SKILL.md`);
	expect(result).toContain("Compatibility: Node.js");
	expect(result).not.toContain("allowed-tools: read bash");
	expect(result).toContain("Print {{raw}}");
	expect(result).toContain("Multiply by eight.");
	expect(result).toContain("answer=184");
});

it("allows manual activation without discovery, treats Markdown literally and rechecks the approved file", async () => {
	const { server, faux, api, channel, file, source, commands, list, enable } = await folderSkill(
		"a",
		`description: ${"z".repeat(1024)}\ndisable-model-invocation: true`,
	);
	const reviewed = expectPresent((await list())[0]);
	expect((await enable(reviewed.revision)).status).toBe(200);
	const selected = expectPresent((await commands())[0]);
	const send = () =>
		api(`/api/channels/${channel.id}/messages`, {
			method: "POST",
			body: JSON.stringify({
				skillSlug: selected.slug,
				templateRevision: selected.template?.revision,
				content: "My data",
			}),
		});
	let request = "",
		prompt = "";
	faux.setResponses([
		(ctx) => {
			prompt = getCurrentSystemPrompt(ctx.messages);
			request = JSON.stringify(ctx.messages);
			return fauxAssistantMessage("Checked.");
		},
	]);
	expect((await send()).status).toBe(200);
	await expect.poll(() => server.runtime.isChannelRunning(channel.id)).toBe(false);
	expect(prompt).not.toContain(reviewed.summary);
	expect(request).toContain("Print {{raw}} $1.");
	expect(request).toContain("My data");
	await writeFile(file, `${source} changed`);
	expect(await commands()).toEqual([]);
	expect([403, 409]).toContain((await send()).status);
});

it("round trips international folder names through review, commands and Unicode slash parsing", async () => {
	const slug = "réviser-文件";
	const { file, source, list, enable, commands, root } = await folderSkill(
		slug,
		"description: 'Check a résumé: first pass'",
	);
	await writeFile(file, `\uFEFF${source.replaceAll("\n", "\r\n")}`);
	for (const [invalid, metadata] of [
		["unknown-", "description: Invalid"],
		["two--parts", "description: Invalid"],
		["broken", `description: ${"[".repeat(20000)}`],
		["oversize", `description: ${"z".repeat(1025)}`],
		["unbounded", `description: Test\ncompatibility: ${"z".repeat(501)}`],
	] as const) {
		const folder = join(root, "..", invalid);
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, "SKILL.md"), `---\nname: ${invalid}\n${metadata}\n---\nInvalid`);
	}
	const reviewed = await list();
	expect(reviewed).toMatchObject([{ slug, summary: "Check a résumé: first pass" }]);
	expect((await enable(expectPresent(reviewed[0]).revision)).status).toBe(200);
	expect(await commands()).toMatchObject([{ slug }]);
	expect(commandText(`/${slug} first pass`)).toEqual({ slug, args: "first pass" });
});
