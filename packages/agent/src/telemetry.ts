import { defineTelemetrySchema } from "@tome/telemetry";

const activityAttr = {
	type: "string",
	description: "Activity handler name.",
	required: true,
} as const;
const outcomeAttr = {
	type: "string",
	description: "Activity execution outcome.",
	values: ["ok", "error"],
	required: true,
} as const;

/** Event names and fields emitted by the agent runtime. */
export const AGENT_TELEMETRY_SCHEMA = defineTelemetrySchema({
	version: 1,
	spans: {
		"tome.agent.submit": {
			description: "Admit a submission to a conversation.",
			parents: { kind: "any" },
			startAttributes: {
				"conversation.id": { type: "number", description: "Conversation ID.", required: true },
				"submission.type": { type: "string", description: "Submission type.", required: true },
			},
			endAttributes: {
				"run.id": { type: "string", description: "Run admitted by this submission, when available." },
				"submission.id": { type: "number", description: "Allocated submission ID." },
				result: { type: "string", description: "Admission result action." },
			},
			status: {
				default: "ok",
				errorWhen: "Submission admission threw an error.",
			},
		},
		"tome.agent.step": {
			description: "Execute one named agent activity step.",
			parents: { kind: "any" },
			startAttributes: {
				"run.id": { type: "string", description: "Workflow run ID.", required: true },
				"step.key": { type: "string", description: "Deterministic step key.", required: true },
				activity: activityAttr,
				attempt: { type: "number", description: "Attempt number.", required: true },
			},
			endAttributes: {},
			status: {
				default: "ok",
				errorWhen: "Activity step threw an error.",
			},
		},
	},
	metrics: {
		"tome.agent.steps": {
			kind: "counter",
			description: "Count of executed agent activity steps.",
			unit: "step",
			attributes: {
				activity: activityAttr,
				outcome: outcomeAttr,
			},
		},
		"tome.agent.step.duration": {
			kind: "histogram",
			unit: "ms",
			description: "Duration of executed agent activity steps.",
			attributes: {
				activity: activityAttr,
				outcome: outcomeAttr,
			},
		},
	},
});
