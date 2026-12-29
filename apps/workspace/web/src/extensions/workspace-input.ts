import { raceWithAbort } from "@tome/kit/platform";

type Scope = {
	readonly agentId: string;
	readonly profileId: string;
	readonly channelId: string | null;
};
type Choice = { title: string; text: string; detail?: string };
type Input = Scope & { signal: AbortSignal };
type Result<T> = T | Promise<T>;
export type InputHandler =
	| { kind: "suggest"; trigger: string; suggest: (context: Input & { query: string }) => Result<readonly Choice[]> }
	| { kind: "file"; extensions: readonly string[]; prepare: (context: Input & { file: File }) => Result<File> };

const triggers = "!#$%&*+:=?^~";
function isHandler(value: unknown): value is InputHandler {
	if (!value || typeof value !== "object" || !("kind" in value)) return false;
	if (value.kind === "suggest")
		return (
			"trigger" in value &&
			typeof value.trigger === "string" &&
			value.trigger.length === 1 &&
			triggers.includes(value.trigger) &&
			"suggest" in value &&
			typeof value.suggest === "function"
		);
	return (
		value.kind === "file" &&
		"prepare" in value &&
		typeof value.prepare === "function" &&
		"extensions" in value &&
		Array.isArray(value.extensions) &&
		value.extensions.length > 0 &&
		Array.from(value.extensions).every((ext) => typeof ext === "string" && /^[a-z0-9][a-z0-9_+-]*$/i.test(ext))
	);
}

export function isInputHandlerList(value: unknown): value is readonly InputHandler[] {
	return Array.isArray(value) && value.length > 0 && Array.from(value).every(isHandler);
}

export type Insertion = { kind: "Insertion"; name: string; id: string; text: string; detail?: string };

export function inputQuery(handlers: readonly InputHandler[], text: string, caret: number) {
	if (caret < 1 || caret > text.length || (caret < text.length && !/\s/u.test(text[caret] ?? ""))) return;
	let start = caret;
	while (start > 0 && !/\s/u.test(text[start - 1] ?? "")) {
		if (caret - start > 256) return;
		start--;
	}
	const trigger = text[start];
	if (!trigger || !triggers.includes(trigger)) return;
	const providers = handlers.filter((h) => h.kind === "suggest" && h.trigger === trigger);
	if (!providers.length || /^\s*>/.test(text.slice(text.lastIndexOf("\n", caret - 1) + 1, caret))) return;
	return { start, providers, query: text.slice(start + 1, caret) };
}

// Keep the current keyboard selection stable as each module answers.
export function suggestInput(
	query: NonNullable<ReturnType<typeof inputQuery>>,
	scope: Scope,
	publish: (items: Insertion[]) => void,
) {
	const controller = new AbortController();
	const { signal } = controller;
	const items: Insertion[] = [];
	for (const provider of query.providers) {
		if (provider.kind !== "suggest") continue;
		void Promise.resolve()
			.then(() => {
				return signal.aborted ? undefined : provider.suggest({ ...scope, signal, query: query.query });
			})
			.then((choices) => {
				if (signal.aborted || !Array.isArray(choices)) return;
				const before = items.length;
				for (const choice of choices.slice(0, 12)) {
					if (items.length === 12) break;
					if (
						typeof choice?.title !== "string" ||
						!choice.title.trim() ||
						typeof choice.text !== "string" ||
						!choice.text
					)
						continue;
					items.push({
						kind: "Insertion",
						name: choice.title.trim(),
						id: String(items.length),
						text: choice.text,
						...(typeof choice.detail === "string" && { detail: choice.detail }),
					});
				}
				if (items.length > before) publish([...items]);
			})
			.catch(() => undefined);
	}
	return () => controller.abort();
}

export async function prepareFile(handlers: readonly InputHandler[] | undefined, file: File, scope: Input) {
	const extension = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase();
	if (!extension) return file;
	const handler = handlers?.find(
		(h) => h.kind === "file" && h.extensions.some((ext) => ext.toLowerCase() === extension),
	);
	if (handler?.kind !== "file") return file;
	scope.signal.throwIfAborted();
	const prepared = await raceWithAbort(Promise.resolve(handler.prepare({ ...scope, file })), scope.signal);
	scope.signal.throwIfAborted();
	return prepared instanceof File ? prepared : null;
}
