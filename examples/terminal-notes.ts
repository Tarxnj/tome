import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { CodemodeSandbox } from "@tome/codemode";
import { createCallClient, createCallHandler } from "@tome/spine/calls";
import { connectReference, createReferenceHost, type ReferenceRequest } from "@tome/spine/references";
import { launchTerminalExtension } from "@tome/spine/terminal";
import { Type } from "typebox";

const line = Type.String({ minLength: 1, maxLength: 240 });
const notes = { view: Type.Array(line), change: line, result: Type.Integer() };

function serve() {
	const items = ["A note from the child process."];
	const host = createReferenceHost(notes);
	const key = host.publish(() => ({
		read: async () => items,
		change: async (text) => {
			if (items.length === 100) items.shift();
			return items.push(text);
		},
	}));
	const handler = createCallHandler(host.call, (response) => process.send?.(response));
	process.on("message", handler.receive);
	process.once("disconnect", () => {
		handler.close();
		host.close();
	});
	process.send?.(key);
}

async function open() {
	const child = fork(import.meta.filename, ["--host"]);
	const exited = once(child, "exit");
	const lifetime = new AbortController();
	const terminal = createReferenceHost(notes);
	const client = createCallClient<ReferenceRequest>((request) => child.send(request));
	child.once("disconnect", () => {
		lifetime.abort();
		client.close();
	});
	try {
		const [key] = await Promise.race([once(child, "message"), exited]);
		if (typeof key !== "string") throw new Error("Notes host exited before it was ready.");
		child.on("message", client.receive);
		const terminalKey = terminal.forward(client, key, {
			signal: lifetime.signal,
			allow: (op) => op === "read" || !process.argv.includes("--read-only"),
		});
		const ref = connectReference(notes, terminalKey, terminal, { signal: lifetime.signal });
		const unsubscribe = ref.subscribe(() => {});
		const read = async () => {
			await ref.refresh();
			const snapshot = ref.getSnapshot();
			if (snapshot.status !== "ready") throw new Error("Notes unavailable.");
			return snapshot.value;
		};
		try {
			if (process.argv.includes("--read-only")) {
				await assert.rejects(ref.change("declined"), /unavailable/);
				console.log(...(await read()));
				return;
			}
			if (!process.stdin.isTTY || !process.stdout.isTTY) {
				assert.equal(await ref.change("Read across processes."), 2);
				assert.equal((await read()).at(-1), "Read across processes.");
				console.log("Notes host and client agreed.");
				return;
			}
			await launchTerminalExtension(
				{
					Sandbox: CodemodeSandbox,
					source:
						'return {title:"Shared notes", lines:load("view"), status:"Type a note or /quit. This session lasts five minutes."}',
					read,
					async submit(text) {
						await ref.change(text);
					},
				},
				{ signal: lifetime.signal },
			);
		} finally {
			unsubscribe();
			await ref.release();
		}
	} finally {
		terminal.close();
		client.close();
		if (child.connected) child.disconnect();
		const [code] = await exited;
		assert.equal(code, 0, "Notes host failed.");
	}
}

if (process.argv.includes("--host")) serve();
else await open();
