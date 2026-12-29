import type { Api, Model, ModelThinkingLevel } from "../types.ts";

const levels: ModelThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
export function getSupportedThinkingLevels<A extends Api>(model: Model<A>): ModelThinkingLevel[] {
	return !model.reasoning
		? ["off"]
		: levels.filter((level) => {
				const mapped = model.thinkingLevelMap?.[level];
				return mapped !== null && ((level !== "xhigh" && level !== "max") || mapped !== undefined);
			});
}
export function clampThinkingLevel<A extends Api>(model: Model<A>, level: ModelThinkingLevel): ModelThinkingLevel {
	const supported = getSupportedThinkingLevels(model);
	if (supported.includes(level)) return level;
	const index = levels.indexOf(level);
	if (index < 0) return supported[0] ?? "off";
	return (
		levels.find((candidate, position) => position > index && supported.includes(candidate)) ??
		levels.findLast((candidate, position) => position < index && supported.includes(candidate)) ??
		supported[0] ??
		"off"
	);
}
