import { Worker } from "node:worker_threads";
import { awaitWithContext, type Context } from "@tome/spine/context";

export class SearchPatternTimeout extends Error {}

interface SearchLine {
	line: number;
	text: string;
}

const workerSource = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const pattern = new RegExp(workerData.source, workerData.flags);
parentPort.on("message", ({ text, max }) => {
	const matches = [];
	for (const [index, line] of text.split("\n").entries()) {
		if (pattern.test(line)) matches.push({ line: index + 1, text: line.slice(0, 220) });
		if (matches.length > max) break;
	}
	parentPort.postMessage(matches);
});
`;

export function createSearchMatcher(pattern: RegExp, ctx: Context) {
	ctx.abortSignal?.throwIfAborted();
	const worker = new Worker(workerSource, {
		eval: true,
		execArgv: [],
		workerData: { source: pattern.source, flags: pattern.flags },
	});
	let failure: Error | undefined;
	let pending: { resolve: (matches: SearchLine[]) => void; reject: (error: unknown) => void } | undefined;
	const fail = (error: Error) => {
		failure ??= error;
		pending?.reject(failure);
	};
	worker.on("error", fail);
	worker.on("exit", (code) => {
		fail(new Error(`Search worker stopped (${code}).`));
	});
	worker.on("message", (matches: SearchLine[]) => pending?.resolve(matches));
	return {
		async matchLines(text: string, max: number): Promise<SearchLine[]> {
			ctx.abortSignal?.throwIfAborted();
			if (failure) throw failure;
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				return await awaitWithContext(
					new Promise<SearchLine[]>((resolve, reject) => {
						pending = { resolve, reject };
						timer = setTimeout(
							() => fail(new SearchPatternTimeout("Search pattern exceeded the one second matching limit.")),
							1_000,
						);
						worker.postMessage({ text, max });
					}),
					ctx,
				);
			} finally {
				clearTimeout(timer);
				pending = undefined;
			}
		},
		async close() {
			await worker.terminate();
		},
	};
}
