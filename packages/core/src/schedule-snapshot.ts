import { validateScheduleOptions, type CreateScheduleOptions, type UpdateScheduleOptions } from "./engine/schedules.ts";
import { cloneJson } from "@tome/spine/json";

/**
 * Capture the definition or patch before waiting for a transaction. Use this same value
 * for the deadline calculation and the stored record.
 */
export function snapshotScheduleOptions(options: CreateScheduleOptions): CreateScheduleOptions;
export function snapshotScheduleOptions(options: UpdateScheduleOptions): UpdateScheduleOptions;
export function snapshotScheduleOptions(request: CreateScheduleOptions | UpdateScheduleOptions) {
	const options = cloneJson(request);
	validateScheduleOptions(options);
	if ("scheduleId" in options && options.input === undefined) {
		throw new TypeError("Schedule input must be JSON. Use null for an empty input.");
	}
	return options;
}
