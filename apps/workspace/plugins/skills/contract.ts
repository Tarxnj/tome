import { Type, type Static } from "typebox";

export function commandText(text: string) {
	const match = /^\/([\p{L}\p{Nd}-]+)(?:\s+([\s\S]*))?$/u.exec(text.trimEnd());
	return match?.[1] ? { slug: match[1].toLowerCase(), args: match[2] ?? "" } : undefined;
}

export const SkillSchema = Type.Object({
	slug: Type.String(),
	title: Type.String(),
	summary: Type.String(),
	instructions: Type.String(),
	template: Type.Optional(
		Type.Object({
			revision: Type.String({ pattern: "^[0-9a-f]{64}$" }),
			arguments: Type.Optional(Type.Enum(["positional", "skill"])),
		}),
	),
	discoverable: Type.Boolean(),
	shareWithPeers: Type.Boolean(),
	agentIds: Type.Array(Type.String()),
	createdAt: Type.String(),
	updatedAt: Type.String(),
});
export type Skill = Static<typeof SkillSchema>;

export const CreateSkillSchema = Type.Object({
	slug: Type.String({
		trim: true,
		minLength: 2,
		maxLength: 40,
		pattern: /^[a-z0-9][a-z0-9-]*$/.source,
		errorMessage: "Use lowercase letters, numbers, and hyphens.",
	}),
	title: Type.String({ trim: true, minLength: 1, maxLength: 80 }),
	summary: Type.String({ trim: true, maxLength: 240, default: "" }),
	instructions: Type.String({ trim: true, minLength: 1, maxLength: 16_000 }),
	discoverable: Type.Optional(Type.Boolean()),
	shareWithPeers: Type.Optional(Type.Boolean()),
	agentIds: Type.Array(Type.String(), { default: [] }),
});

export type CreateSkillInput = Static<typeof CreateSkillSchema>;

export const UpdateSkillSchema = Type.Object({
	title: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 80 })),
	summary: Type.Optional(Type.String({ trim: true, maxLength: 240 })),
	instructions: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 16_000 })),
	discoverable: Type.Optional(Type.Boolean()),
	shareWithPeers: Type.Optional(Type.Boolean()),
	agentIds: Type.Optional(Type.Array(Type.String())),
});

export type UpdateSkillInput = Static<typeof UpdateSkillSchema>;

export const skillName = /^[\p{Ll}\p{Lo}\p{Nd}]+(?:-[\p{Ll}\p{Lo}\p{Nd}]+)*$/u;

export const ProjectSkillChoice = Type.Object(
	{
		slug: Type.String({ minLength: 1, maxLength: 64, pattern: skillName.source }),
		revision: Type.String({ pattern: "^[0-9a-f]{64}$" }),
		enabled: Type.Boolean(),
	},
	{ additionalProperties: false },
);
export const ProjectSkillSchema = Type.Object({
	...ProjectSkillChoice.properties,
	frontmatter: Type.String(),
	manual: Type.Optional(Type.Boolean()),
	summary: Type.String(),
	instructions: Type.String(),
});
export type ProjectSkill = Static<typeof ProjectSkillSchema>;
