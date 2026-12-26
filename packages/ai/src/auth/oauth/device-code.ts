import { sleep } from "../../utils/sleep.ts";
type OAuthDeviceCodePollResult<T> =
	| { status: "pending" }
	| { status: "slow_down"; intervalSeconds?: number | undefined }
	| { status: "failed"; message: string }
	| { status: "complete"; value: T };
type OAuthDeviceCodePollOptions<T> = {
	intervalSeconds?: number;
	expiresInSeconds?: number;
	waitBeforeFirstPoll?: boolean;
	poll: () => Promise<OAuthDeviceCodePollResult<T>>;
	signal: AbortSignal;
};
function pollInterval(seconds: number | undefined) {
	return seconds !== undefined && Number.isFinite(seconds) && seconds >= 0
		? Math.max(1000, Math.ceil(seconds * 1000))
		: 5000;
}

export async function pollOAuthDeviceCodeFlow<T>(options: OAuthDeviceCodePollOptions<T>): Promise<T> {
	const deadline =
		typeof options.expiresInSeconds === "number" ? Date.now() + options.expiresInSeconds * 1000 : Infinity;
	let interval = pollInterval(options.intervalSeconds);
	let slowed = false;
	async function pause() {
		const ms = Math.min(interval, deadline - Date.now());
		if (ms > 2_147_483_647) throw new Error("Device polling interval exceeds the timer limit.");
		try {
			await sleep(ms, options.signal);
		} catch {
			throw new Error("Login cancelled");
		}
	}
	if (options.waitBeforeFirstPoll && deadline > Date.now()) await pause();
	while (Date.now() < deadline) {
		if (options.signal.aborted) throw new Error("Login cancelled");
		const response = await options.poll();
		if (options.signal.aborted) throw new Error("Login cancelled");
		if (response.status === "complete") return response.value;
		if (response.status === "failed") throw new Error(response.message);
		if (response.status === "slow_down") {
			slowed = true;
			// RFC 8628 §3.5 applies the longer wait to every remaining request.
			interval = Math.max(interval + 5000, pollInterval(response.intervalSeconds));
		}
		if (deadline <= Date.now()) break;
		await pause();
	}
	throw new Error(
		slowed
			? "Device flow timed out after the provider asked us to wait. Start sign-in again for a new code."
			: "Device flow timed out",
	);
}
