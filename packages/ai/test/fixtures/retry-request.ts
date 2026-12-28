export function retryRequest(answer: () => Response) {
	const counts = { reads: 0, calls: 0 };
	const options = {
		apiKey: "test",
		maxRetries: 1,
		get timeoutMs() {
			counts.reads++;
			return 1000;
		},
		fetch: async () => {
			if (++counts.calls === 1)
				return Response.json({ error: { message: "Retry" } }, { status: 429, headers: { "retry-after-ms": "0" } });
			return answer();
		},
	};
	return { counts, options };
}
