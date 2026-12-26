/** Only recognize model-step deadlines. Tool timeouts and provider errors have different remedies. */
export function modelTimeout(error: string | null | undefined) {
	const match = error?.match(/^Step turn:\d+:model:\d+ (timed out after|missed its heartbeat for) (\d+)ms$/);
	if (!match) return;
	const ms = Number(match[2]);
	if (!Number.isSafeInteger(ms) || ms < 1) return;
	return { error: match[0], idle: match[1] === "missed its heartbeat for", ms };
}
