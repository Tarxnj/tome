import { Type, type Static } from "typebox";

export const SavedToolSchema = Type.Object({
	name: Type.String({ pattern: /^custom_[a-z][a-z0-9_]{0,39}$/.source }),
	agentId: Type.String({ minLength: 1 }),
	description: Type.String({ trim: true, minLength: 1, maxLength: 1000 }),
	code: Type.String({ trim: true, minLength: 1, maxLength: 16000 }),
});

export type SavedTool = Static<typeof SavedToolSchema>;
