import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

export async function packageRepository(root: string) {
	const repo = join(root, "package");
	const marker = join(root, "loaded");
	await mkdir(repo);
	const git = async (...args: string[]) =>
		(
			await promisify(execFile)(
				"git",
				[
					"-c",
					"user.name=example",
					"-c",
					"user.email=example@localhost",
					"-c",
					"commit.gpgsign=false",
					"-c",
					"core.hooksPath=/dev/null",
					...args,
				],
				{ cwd: repo },
			)
		).stdout.trim();
	await git("init", "--template=", "--initial-branch=main", ".");
	async function source(version: string, broken = false, plugin?: string, dependency?: string) {
		const manifest = {
			name: "test-post",
			version,
			tome: {
				apiVersion: 1,
				entry: "plugin.ts",
				...(dependency && {
					requires: [
						{ name: "calendar", source: { kind: "sibling", plugin: "calendar" }, minimumVersion: "1.0.0" },
					],
				}),
			},
			scripts: { install: "exit 1" },
		};
		const path = plugin ? join(repo, "plugins", plugin) : repo;
		if (plugin) {
			await mkdir(path, { recursive: true });
			await writeFile(join(path, "package.json"), JSON.stringify(manifest));
		}
		if (dependency) {
			const calendar = join(repo, "plugins", "calendar");
			await mkdir(calendar, { recursive: true });
			await writeFile(
				join(calendar, "package.json"),
				JSON.stringify({ name: "calendar", version: dependency, tome: { apiVersion: 1, entry: "calendar.ts" } }),
			);
			await writeFile(
				join(calendar, "calendar.ts"),
				`import {definePlugin} from "@tome/server/v1"; export default definePlugin({name:"calendar",version:${JSON.stringify(dependency)},start(){return {handle({res}){res.end(${JSON.stringify(dependency)});return true}}}});`,
			);
		}
		const root = plugin
			? {
					...manifest,
					tome: {
						apiVersion: 1,
						plugins: { [plugin]: `plugins/${plugin}`, ...(dependency && { calendar: "plugins/calendar" }) },
					},
				}
			: manifest;
		await writeFile(join(repo, "package.json"), JSON.stringify(root));
		await writeFile(
			join(repo, "package-lock.json"),
			JSON.stringify({ lockfileVersion: 3, packages: { "": { name: manifest.name, version } } }),
		);
		await writeFile(
			join(path, "plugin.ts"),
			`import {appendFileSync} from "node:fs";
import {definePlugin} from "@tome/server/v1";
const version:string="${version}";
appendFileSync(${JSON.stringify(marker)},version)
export default definePlugin({version,name:"test-post",agent:{ui:{id:"test-post",name:"Post",views:["panel"],html:version}},start(){${broken ? 'throw Error("Bad configuration");' : ""}return {handle({res}){res.end(version);return true}}}})`,
		);
		await git("add", ".");
		await git("commit", "-m", version);
		const source = { kind: "git", repository: repo, commit: await git("rev-parse", "HEAD") };
		return source;
	}
	return { source, marker };
}
