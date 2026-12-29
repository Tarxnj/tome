import { Type, type Static } from "typebox";
import { InvitationOptions, SharingNameSchema } from "./management-contract.js";
export * from "./management-contract.js";

const readAccess = Type.Enum(["read", "edit"]);
const sharedActions = Type.Array(Type.Object({ id: Type.String(), label: Type.String() }));
const role = Type.Enum(["viewer", "collaborator"]);
const strict = { additionalProperties: false };
export const InviteSchema = Type.Object({ name: SharingNameSchema, role, ...InvitationOptions }, strict);
const controls = Type.Enum(["none", "status", "stop"]);
const history = Type.Enum(["none", "answers", "conversation"]);
export const ChangeRoleSchema = Type.Object(
	{
		role,
		control: Type.Optional(controls),
		history: Type.Optional(history),
		expected: Type.Optional(Type.Object({ role, control: controls, history }, strict)),
	},
	strict,
);
export const JoinSchema = Type.Object(
	{ token: Type.String({ pattern: "^[A-Za-z0-9_-]{43}$" }), name: Type.Optional(SharingNameSchema) },
	strict,
);
const post = {
	nonce: Type.String({ pattern: "^[a-zA-Z0-9_-]{16,64}$" }),
	body: Type.String({ trim: true, minLength: 1, maxLength: 6000 }),
};
export const PostSchema = Type.Object(post, strict);
export const WithdrawRequestSchema = Type.Object({ nonce: post.nonce }, strict);
export const AgentRequestSchema = Type.Object({ ...post, delivery: Type.Enum(["steer", "followUp"]) }, strict);
export type AgentRequest = Static<typeof AgentRequestSchema>;
export const GuestAuthorSchema = Type.Object({ name: Type.String(), delivery: AgentRequestSchema.properties.delivery });
export type GuestAuthor = Static<typeof GuestAuthorSchema>;

export const SessionGrantSchema = Type.Union([
	Type.Object({ steer: Type.Boolean() }, strict),
	Type.Object(
		{ preview: Type.Enum(["none", "read", "edit"]), previewId: Type.String({ pattern: "^[a-f0-9-]{36}$" }) },
		strict,
	),
]);
export type SessionGrant = Static<typeof SessionGrantSchema>;
export type Invite = Static<typeof InviteSchema>;
export const MemberSchema = Type.Object({
	name: SharingNameSchema,
	role,
	effectiveRole: Type.Optional(role),
	managed: Type.Optional(Type.Boolean()),
	resourceOnly: Type.Optional(Type.Boolean()),
	control: Type.Optional(controls),
	history: Type.Optional(history),
	id: Type.String(),
	joined: Type.Boolean(),
	online: Type.Boolean(),
	steer: Type.Boolean(),
	blocked: Type.Boolean(),
	preview: Type.Optional(readAccess),
	expires: Type.Number(),
});
export type Member = Static<typeof MemberSchema>;

export const DiscussionPostSchema = Type.Object({
	id: Type.Number(),
	author: Type.String(),
	owner: Type.Boolean(),
	body: Type.String(),
	createdAt: Type.String(),
});
export type DiscussionPost = Static<typeof DiscussionPostSchema>;

const SharedFileSchema = Type.Object({ id: Type.String(), filename: Type.String() });
type SharedFile = Static<typeof SharedFileSchema>;

export const ProjectSharingSchema = Type.Object(
	{
		posting: Type.Boolean(),
		history: Type.Boolean(),
		downloads: Type.Boolean(),
		stop: Type.Boolean(),
	},
	strict,
);

export const SharingLimitChangeSchema = Type.Partial(ProjectSharingSchema, {
	...strict,
	minProperties: 1,
	maxProperties: 1,
});

const scope = Type.Enum(["conversation", "project", "workspace"]);
export const AccessRuleSchema = Type.Object(
	{
		scope,
		members: Type.Array(Type.String({ pattern: "^[a-f0-9-]{36}$" }), {
			minItems: 1,
			maxItems: 100,
			uniqueItems: true,
		}),
		group: Type.String({ maxLength: 48, trim: true }),
		role: Type.Enum(["viewer", "editor", "blocked", "remove"]),
	},
	strict,
);
export const AudienceSchema = Type.Object(
	{
		extension: Type.String({ pattern: "^[a-z][a-z0-9-]{0,63}$" }),
		id: Type.String({ pattern: "^[a-zA-Z0-9_-]{1,96}$" }),
		access: Type.Enum(["private", "read", "edit"]),
	},
	strict,
);
export type AccessRule = Static<typeof AccessRuleSchema>;
export type Audience = Static<typeof AudienceSchema>;
export const PresenceSchema = Type.Object(
	{ through: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }) },
	strict,
);
export const DiscussionReaderSchema = Type.Object({
	name: Type.String(),
	online: Type.Boolean(),
	through: Type.Number(),
});
export type DiscussionReader = Static<typeof DiscussionReaderSchema>;

export type GuestDiscussion = Pick<Invite, "name" | "role"> & {
	canManage?: boolean;
	resourceOnly?: boolean;
	messageQueue?: AgentRequest[];
	canSteer?: boolean;
	preview?: { id: string; access: ResourceAccess };
	discussions?: { id: string; name: string }[];
	resources?: (ResourceKey & Pick<SharedText, "access" | "actions">)[];
	files?: SharedFile[];
	hasNotes?: boolean;
	history?: Static<typeof history>;
	messages?: { id: string; role: "user" | "assistant"; content: string; guest?: GuestAuthor }[];
	work?: { active: boolean; canStop: boolean; runId?: string };
	posts: DiscussionPost[];
};

export const ResourceKeySchema = Type.Object({
	extension: Type.String(),
	id: Type.String(),
	title: Type.String(),
	kind: Type.Optional(Type.Enum(["text", "json", "download"])),
});
export type ResourceKey = Static<typeof ResourceKeySchema>;

export const FileGrantSchema = Type.Object({ access: Type.Optional(Type.Enum(["read", "blocked"])) }, strict);
const actionId = Type.String({ pattern: "^[a-zA-Z0-9_-]{1,96}$" });
export const ResourceGrantSchema = Type.Object(
	{
		access: Type.Enum(["read", "edit", "blocked"]),
		actions: Type.Optional(Type.Array(actionId, { minItems: 1, maxItems: 64, uniqueItems: true })),
	},
	strict,
);
export type ResourceGrant = Static<typeof ResourceGrantSchema>["access"];
export type ResourceAccess = Static<typeof readAccess>;
const revision = Type.String({ pattern: "^[0-9a-f]{64}$" });
export const ResourceEditSchema = Type.Union([
	Type.Object({ text: Type.String({ maxLength: 65536 }), revision }, strict),
	Type.Object({ action: actionId, revision }, strict),
]);
export type SharedText = {
	text: string;
	revision: string;
	access: ResourceAccess;
	actions?: Static<typeof sharedActions>;
};
export const SharedDiscussionSchema = Type.Object({
	guestLinks: Type.Optional(Type.Enum(["optional", "only"])),
	lastGuestRequest: Type.Optional(GuestAuthorSchema),
	previewId: Type.Optional(Type.String()),
	inheritedMembers: Type.Array(
		Type.Object({
			...Type.Pick(MemberSchema, ["id", "name", "role", "online", "joined"]).properties,
			source: Type.String(),
		}),
	),
	people: Type.Optional(Type.Array(Type.Object({ id: Type.String(), name: Type.String(), source: Type.String() }))),
	rules: Type.Optional(
		Type.Array(
			Type.Object({
				...AccessRuleSchema.properties,
				inherited: Type.Boolean(),
				sourceProject: Type.Optional(Type.Object({ id: Type.String(), name: Type.String() })),
			}),
		),
	),
	audience: Type.Optional(Type.Array(AudienceSchema)),
	resources: Type.Optional(
		Type.Array(
			Type.Object({
				...ResourceKeySchema.properties,
				editable: Type.Boolean(),
				actions: Type.Optional(sharedActions),
				grants: Type.Record(Type.String(), ResourceGrantSchema.properties.access),
				actionGrants: Type.Record(Type.String(), Type.Array(Type.String())),
			}),
		),
	),
	workspace: ProjectSharingSchema,
	project: ProjectSharingSchema,
	conversation: ProjectSharingSchema,
	effective: ProjectSharingSchema,
	files: Type.Array(
		Type.Object({
			...SharedFileSchema.properties,
			members: Type.Array(Type.String()),
			blocked: Type.Array(Type.String()),
		}),
	),
	posts: Type.Array(DiscussionPostSchema),
	members: Type.Array(MemberSchema),
});
export type SharedDiscussion = Static<typeof SharedDiscussionSchema>;
