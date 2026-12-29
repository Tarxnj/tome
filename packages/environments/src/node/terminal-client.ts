import { pipeline } from "node:stream/promises";
import { TerminalService } from "./terminal-connection.ts";

const [root, scope, name] = process.argv.slice(2);
if (!root || !scope || !name) throw new Error("Expected a named terminal.");
const target = await new TerminalService(root, scope).attach(name);
const { stdin, stdout } = process;
const resize = () => {
	if (stdout.columns && stdout.rows) target.resize(stdout.columns, stdout.rows);
};
if (stdin.isTTY) stdin.setRawMode(true);
stdout.on("resize", resize);
resize();
let writing = Promise.resolve();
let closed = false;
function forward(chunk: Buffer) {
	stdin.pause();
	writing = target.write(chunk).then(() => {
		if (!closed) stdin.resume();
	}, target.detach);
}
const end = () => void writing.then(target.endInput);
stdin.once("end", end);
stdin.on("data", forward);
try {
	await pipeline(target.output, stdout, { end: false });
} catch (error) {
	if (!(error instanceof Error && "code" in error && (error.code === "EPIPE" || error.code === "EOF"))) throw error;
} finally {
	closed = true;
	stdout.off("resize", resize);
	stdin.off("end", end);
	stdin.off("data", forward);
	stdin.pause();
	if (stdin.isTTY) stdin.setRawMode(false);
	target.detach();
}
