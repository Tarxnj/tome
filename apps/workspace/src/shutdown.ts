/** Release resources in dependency order even after an earlier step failed. */
export async function closeInOrder(steps: readonly (() => unknown)[]) {
	const errors: unknown[] = [];
	for (const step of steps) {
		try {
			await step();
		} catch (error) {
			errors.push(error);
		}
	}
	if (errors.length === 1) throw errors[0];
	if (errors.length) throw new AggregateError(errors, "Workspace shutdown failed");
}
