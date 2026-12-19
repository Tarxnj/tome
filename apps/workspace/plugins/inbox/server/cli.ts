export const inboxFlags = {
	id: { type: "string" },
	at: { type: "string" },
	every: { type: "string" },
	deliver: { type: "boolean" },
	cancel: { type: "boolean" },
	retry: { type: "boolean" },
} as const;

export function inboxRequest(
	[channel, ...words]: string[],
	flags: { id?: string; at?: string; every?: string; deliver?: boolean; cancel?: boolean; retry?: boolean },
) {
	if (!channel || !/^[-a-z0-9]+$/.test(channel)) throw new Error("Supply one chat ID.");
	const path = `channels/${channel}/inbox`;
	const { id, at, every, deliver, cancel, retry } = flags;
	if (id !== undefined && !/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/.test(id)) throw new Error("Invalid event ID.");
	if (!words.length) {
		if (at !== undefined || every !== undefined || deliver) throw new Error("Supply the task to schedule.");
		const item = id ? `${path}/${id}` : path;
		if (!retry && !cancel) return { path: item };
		if (!id || (retry && cancel)) throw new Error("Supply one event ID and either --retry or --cancel.");
		return { path: item + (cancel ? "/cancel" : "/retry"), body: {} };
	}
	if (!id || cancel || retry) throw new Error("Use --id with a new task.");
	const start = at === undefined ? undefined : Date.parse(at);
	if (at !== undefined && (!Number.isFinite(start) || !/(?:Z|[+-]\d\d:\d\d)$/i.test(at)))
		throw new Error("Invalid start time. Supply a timestamp with a timezone.");
	return {
		path,
		body: {
			id,
			content: words.join(" "),
			at: start,
			everyMinutes: every === undefined ? undefined : Number(every),
			deliver,
		},
	};
}
