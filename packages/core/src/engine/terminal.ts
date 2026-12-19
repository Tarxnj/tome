import type { RunStartTransition, RunTerminalParticipant, RunTerminalTransition } from "./durable-engine.ts";
import type { ApplicationTransactionScope } from "./transactions.ts";

export async function prepareMemoryStart(
	participants: readonly RunTerminalParticipant[],
	transition: RunStartTransition,
	applicationScope?: ApplicationTransactionScope,
): Promise<() => void> {
	const staged: Array<() => void> = [];
	for (const participant of participants) {
		await participant.beforeStart?.(transition, {
			kind: "memory",
			...(applicationScope === undefined ? {} : { applicationScope }),
			stage: (apply) => staged.push(apply),
		});
	}
	return () => {
		for (const apply of staged) apply();
	};
}

export async function prepareMemoryTerminal(
	participants: readonly RunTerminalParticipant[],
	transition: RunTerminalTransition,
): Promise<() => void> {
	const staged: Array<() => void> = [];
	for (const participant of participants) {
		await participant.beforeTerminal(transition, { kind: "memory", stage: (apply) => staged.push(apply) });
	}
	return () => {
		for (const apply of staged) apply();
	};
}
