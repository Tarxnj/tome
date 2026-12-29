import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export function npmInvocation(args: string[]): [string, string[]] {
	if (process.platform !== "win32") return ["npm", args];
	const directory = dirname(process.execPath);
	const cli = [
		process.env.npm_execpath,
		join(directory, "node_modules/npm/bin/npm-cli.js"),
		resolve(directory, "../lib/node_modules/npm/bin/npm-cli.js"),
	].find((file) => file && existsSync(file));
	if (!cli) throw new Error("Install npm beside Node.js or run the installer with npm run install:app.");
	return [process.execPath, [cli, ...args]];
}

export function nodeLicense() {
	const directory = dirname(process.execPath);
	const file = [
		process.env.TOME_NODE_LICENSE_FILE,
		join(directory, "LICENSE"),
		resolve(directory, "../LICENSE"),
		resolve(directory, "../share/doc/node/LICENSE"),
		"/usr/share/licenses/nodejs/LICENSE",
		"/usr/share/doc/nodejs/copyright",
	].find((candidate) => candidate && existsSync(candidate));
	if (!file) throw new Error("Set TOME_NODE_LICENSE_FILE to the license shipped with this Node.js runtime.");
	return readFileSync(file);
}
