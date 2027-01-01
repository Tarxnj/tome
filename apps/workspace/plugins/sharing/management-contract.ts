import { Type, type Static } from "typebox";

const strict = { additionalProperties: false };
const id = Type.String({ pattern: "^[a-f0-9-]{36}$" });
export const SharingNameSchema = Type.String({
	trim: true,
	minLength: 1,
	maxLength: 48,
	pattern: "^[^\\p{Cc}\\p{Cf}]+$",
});
export const SharingRoleIdSchema = Type.String({ pattern: "^[a-z][a-z0-9:._-]{0,127}$" });
export const SharingTargetSchema = Type.Union([
	Type.Object({ scope: Type.Enum(["workspace", "project", "conversation"]) }, strict),
	Type.Object(
		{
			scope: Type.Literal("resource"),
			extension: Type.String({ pattern: "^(?:[a-z][a-z0-9-]{0,63}|file)$" }),
			id: Type.String({ pattern: "^[a-zA-Z0-9_-]{1,96}$" }),
		},
		strict,
	),
]);
export type SharingTarget = Static<typeof SharingTargetSchema>;
export const InvitationOptions = {
	maxUses: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
	expiresInMs: Type.Optional(Type.Integer({ minimum: 60_000, maximum: 30 * 86400_000 })),
	sessionLifetimeMs: Type.Optional(Type.Integer({ minimum: 60_000, maximum: 30 * 86400_000 })),
	target: Type.Optional(SharingTargetSchema),
	accessRole: Type.Optional(SharingRoleIdSchema),
	group: Type.Optional(id),
};
const subject = Type.Object({ kind: Type.Enum(["member", "group"]), id }, strict);
const delegation = Type.Optional(Type.Object({ groups: Type.Boolean(), links: Type.Boolean() }, strict));
export const AssignSharingRoleSchema = Type.Object(
	{ target: SharingTargetSchema, subject, role: SharingRoleIdSchema, delegation },
	strict,
);
export const SharingGroupSchema = Type.Object(
	{
		name: SharingNameSchema,
		target: SharingTargetSchema,
		members: Type.Array(id, { maxItems: 1000, uniqueItems: true }),
		expected: Type.Optional(Type.Integer({ minimum: 1 })),
	},
	strict,
);
export const RevokeInvitationSchema = Type.Object({ removeAccess: Type.Boolean() }, strict);
export const MemberChangeSchema = Type.Union([
	Type.Object({ kind: Type.Literal("role"), target: SharingTargetSchema, role: SharingRoleIdSchema }, strict),
	Type.Object({ kind: Type.Literal("direct"), role: Type.Enum(["viewer", "collaborator"]) }, strict),
	Type.Object({ kind: Type.Literal("limit"), readOnly: Type.Boolean() }, strict),
]);
export type MemberChange = Static<typeof MemberChangeSchema>;
const revision = Type.String({ pattern: "^[a-f0-9]{64}$" });
export const SaveMemberChangeSchema = Type.Object({ change: MemberChangeSchema, revision }, strict);
export const MemberAccessSchema = Type.Object(
	{
		discussion: Type.Enum(["none", "read", "post"]),
		edits: Type.Boolean(),
		editableItems: Type.Optional(Type.Array(Type.String())),
		manage: Type.Boolean(),
		steer: Type.Boolean(),
		preview: Type.Enum(["none", "read", "edit"]),
		control: Type.Enum(["none", "status", "stop"]),
		readOnly: Type.Boolean(),
		joined: Type.Boolean(),
		item: Type.Optional(Type.Enum(["none", "read", "edit"])),
		sources: Type.Array(
			Type.Object(
				{
					scope: Type.Enum(["workspace", "project", "conversation", "resource"]),
					kind: Type.Enum(["direct", "invitation", "group", "limit", "rule", "audience"]),
					role: Type.String(),
					allowsEditing: Type.Optional(Type.Boolean()),
					label: Type.Optional(Type.String()),
					item: Type.Optional(Type.String()),
				},
				strict,
			),
		),
	},
	strict,
);
export type MemberAccess = Static<typeof MemberAccessSchema>;
export const MemberPreviewSchema = Type.Object({ access: MemberAccessSchema, revision }, strict);

export const SharingManagementSchema = Type.Object({
	local: Type.Boolean(),
	targets: Type.Array(SharingTargetSchema),
	groupTargets: Type.Optional(Type.Array(Type.Integer({ minimum: 0 }))),
	roles: Type.Array(
		Type.Object({
			id: SharingRoleIdSchema,
			label: Type.String(),
			allowed: Type.Array(Type.Integer({ minimum: 0 })),
			permissions: Type.Array(Type.String()),
		}),
	),
	assignments: Type.Array(
		Type.Object({
			id: Type.String(),
			target: SharingTargetSchema,
			subject,
			role: Type.String(),
			source: Type.String(),
			delegation,
		}),
	),
	groups: Type.Array(
		Type.Object({
			id,
			name: Type.String(),
			target: SharingTargetSchema,
			members: Type.Array(id),
			revision: Type.Integer(),
			canDelete: Type.Optional(Type.Boolean()),
		}),
	),
	invitations: Type.Array(
		Type.Object({
			id,
			name: Type.String(),
			role: Type.Enum(["viewer", "collaborator"]),
			accessRole: Type.Optional(Type.String()),
			target: SharingTargetSchema,
			group: Type.Optional(id),
			expires: Type.Number(),
			maxUses: Type.Number(),
			uses: Type.Number(),
			revoked: Type.Boolean(),
			members: Type.Number(),
			sessionLifetimeMs: Type.Number(),
			otherChat: Type.Optional(Type.Literal(true)),
		}),
	),
	members: Type.Array(
		Type.Object({
			id,
			name: Type.String(),
			role: Type.Enum(["viewer", "collaborator"]),
			joined: Type.Boolean(),
			target: Type.Optional(SharingTargetSchema),
		}),
	),
	audit: Type.Array(
		Type.Object({
			id: Type.Number(),
			actor: Type.String(),
			action: Type.String(),
			outcome: Type.Enum(["allowed", "denied"]),
			target: Type.String(),
			subject: Type.Union([Type.String(), Type.Null()]),
			at: Type.String(),
		}),
	),
});
export type SharingManagement = Static<typeof SharingManagementSchema>;
