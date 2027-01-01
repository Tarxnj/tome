import { Type, type Static } from "typebox";
import { ProjectAccessSchema } from "../agents/contract.js";

export const PairedDeviceSchema = Type.Object({
	id: Type.String(),
	name: Type.String(),
	createdAt: Type.String(),
	notifications: Type.Boolean(),
	administration: Type.Optional(Type.Boolean()),
	pending: Type.Optional(Type.Boolean()),
});
export type PairedDevice = Static<typeof PairedDeviceSchema>;
export const TunnelActionSchema = Type.Union([
	Type.Object(
		{ action: Type.Literal("enroll"), invitation: Type.String({ minLength: 1, maxLength: 4096 }) },
		{ additionalProperties: false },
	),
	Type.Object({ action: Type.Literal("reconnect") }, { additionalProperties: false }),
]);
export type TunnelAction = Static<typeof TunnelActionSchema>;

export const MachineGrantsSchema = Type.Object(
	{
		projects: Type.Optional(ProjectAccessSchema),
		chats: Type.Union([
			Type.Literal("all"),
			Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 256, uniqueItems: true }),
		]),
		reply: Type.Boolean(),
		run: Type.Boolean(),
		imports: Type.Boolean(),
	},
	{ additionalProperties: false },
);
export type MachineGrants = Static<typeof MachineGrantsSchema>;
export function canReadChats(grants: MachineGrants) {
	return (
		!!grants.chats.length || grants.run || grants.imports || Object.values(grants.projects ?? {}).includes("allow")
	);
}
export const MachineStatusSchema = Type.Object({
	accessId: Type.String(),
	revision: Type.Number(),
	grants: MachineGrantsSchema,
	read: Type.Boolean(),
	reply: Type.Boolean(),
	id: Type.String(),
	online: Type.Boolean(),
	available: Type.Boolean(),
	imports: Type.Boolean(),
	busy: Type.Number(),
});
export type MachineStatus = Static<typeof MachineStatusSchema>;

export const MachineThreadSchema = Type.Object({
	historyOffer: Type.Optional(Type.String()),
	id: Type.String(),
	title: Type.String(),
	busy: Type.Boolean(),
	movedTo: Type.Optional(Type.String()),
	movePending: Type.Optional(Type.Boolean()),
});

export const MachineReviewSchema = Type.Object({
	digest: Type.String(),
	branch: Type.String(),
	head: Type.String(),
	bytes: Type.Number(),
	messages: Type.Integer({ minimum: 1 }),
	staged: Type.Array(Type.String()),
	unstaged: Type.Array(Type.String()),
	files: Type.Array(Type.String()),
	attachments: Type.Array(Type.Object({ filename: Type.String(), sizeBytes: Type.Number() })),
	text: Type.String(),
	title: Type.String(),
});
export type MachineReview = Static<typeof MachineReviewSchema>;

export const MachineReceiptSchema = Type.Object({ machine: Type.String(), id: Type.String() });
export type MachineReceipt = Static<typeof MachineReceiptSchema>;

export const TunnelSettingsSchema = Type.Object({
	machineInvitation: Type.Optional(Type.Boolean()),
	machines: Type.Optional(Type.Boolean()),
	gateway: Type.String(),
	status: Type.Enum(["invitation", "connecting", "connected", "reconnecting"]),
	addressInUse: Type.Optional(Type.Boolean()),
	certificateExpiresAt: Type.Optional(Type.String()),
});
export type TunnelSettings = Static<typeof TunnelSettingsSchema>;

export const TailscaleActionSchema = Type.Union([
	Type.Object({ enabled: Type.Boolean() }, { additionalProperties: false }),
	Type.Object({ sharing: Type.Boolean() }, { additionalProperties: false }),
	Type.Object({ requestOperator: Type.Literal(true) }, { additionalProperties: false }),
]);
export type TailscaleAction = Static<typeof TailscaleActionSchema>;
export const TailscaleApprovalSchema = Type.String({
	pattern: "^https://login\\.tailscale\\.com/f/serve\\?node=[\\w-]{1,100}$",
});
export const TailscaleSettingsSchema = Type.Union([
	Type.Object({ status: Type.Literal("off") }),
	Type.Object({ status: Type.Literal("connecting") }),
	Type.Object({ status: Type.Literal("connected"), sharing: Type.Optional(Type.Boolean()) }),
	Type.Object({
		status: Type.Literal("unavailable"),
		setup: Type.Optional(
			Type.Enum(["install", "login", "stopped", "device", "starting", "service", "operator", "disconnect"]),
		),
		linuxSetup: Type.Optional(Type.Enum(["prompt", "terminal"])),
		saved: Type.Optional(Type.Literal(true)),
		message: Type.Optional(Type.String()),
		approvalUrl: Type.Optional(TailscaleApprovalSchema),
	}),
]);
export type TailscaleSettings = Static<typeof TailscaleSettingsSchema>;

const id = Type.String({ pattern: "^[a-f0-9-]{36}$" });
const target = {
	machine: Type.String({ minLength: 1, maxLength: 253 }),
	accessId: Type.String({ pattern: "^[a-zA-Z0-9_-]{43}$" }),
};
const strict = { additionalProperties: false };
const chatId = Type.String({ minLength: 1, maxLength: 128 });
const revisionId = Type.String({ minLength: 1, maxLength: 256 });
export const ChatSyncActionSchema = Type.Union([
	Type.Object(
		{ kind: Type.Literal("empty"), requestId: id, title: Type.String({ minLength: 1, maxLength: 72 }) },
		strict,
	),
	Type.Object({ kind: Type.Literal("offer"), id: chatId }, strict),
	Type.Object({ kind: Type.Literal("link"), id: chatId, remote: chatId, offer: id }, strict),
	Type.Object({ kind: Type.Literal("inspect"), id, earlier: Type.Optional(revisionId) }, strict),
	Type.Object({ kind: Type.Enum(["sync", "stop"]), id }, strict),
	Type.Object(
		{
			kind: Type.Literal("choose"),
			id,
			expected: Type.Array(revisionId, { minItems: 2, uniqueItems: true }),
			keep: revisionId,
		},
		strict,
	),
]);
export type ChatSyncAction = Static<typeof ChatSyncActionSchema>;
export const ChatLinkSchema = Type.Object({
	id,
	channel: chatId,
	machine: Type.String(),
	accessId: Type.String(),
	title: Type.String(),
	remote: Type.Union([chatId, Type.Null()]),
	conflict: Type.Boolean(),
	paused: Type.Boolean(),
});
export type ChatLink = Static<typeof ChatLinkSchema>;
export const ChatVersionsSchema = Type.Object({
	versions: Type.Array(
		Type.Object({
			id: revisionId,
			current: Type.Boolean(),
			local: Type.Boolean(),
			at: Type.Number(),
			turns: Type.Optional(
				Type.Array(
					Type.Object({
						role: Type.Enum(["user", "assistant"]),
						content: Type.String(),
						createdAt: Type.String(),
					}),
				),
			),
		}),
	),
});

export const SignOutActionSchema = Type.Union([
	Type.Object({ action: Type.Literal("offers"), ...target }, strict),
	Type.Object({ action: Type.Literal("offer"), ...target, device: id }, strict),
	Type.Object({ action: Type.Literal("accept"), ...target, device: id, id }, strict),
	Type.Object({ action: Type.Literal("cancel"), id }, strict),
	Type.Object({ action: Type.Literal("retry") }, strict),
]);

export type SignOutAction = Static<typeof SignOutActionSchema>;
export const SignOutOffersSchema = Type.Object({
	offers: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), expires: Type.Integer() })),
});
const SignOutLinkSchema = Type.Object({
	id: Type.String(),
	session: Type.String(),
	address: Type.String(),
	state: Type.Enum(["offered", "joining", "linked", "ending"]),
	expires: Type.Union([Type.Integer(), Type.Null()]),
});
export const DeviceSettingsSchema = Type.Object({
	signOutLinks: Type.Optional(Type.Array(SignOutLinkSchema)),
	privateSharing: Type.Optional(Type.Boolean()),
	guestLinks: Type.Optional(Type.Boolean()),
	tailscale: Type.Optional(TailscaleSettingsSchema),
	temporary: Type.Optional(Type.Boolean()),
	tunnel: Type.Optional(TunnelSettingsSchema),
	relayConnected: Type.Optional(Type.Boolean()),
	origin: Type.Union([Type.String(), Type.Null()]),
	pairingExpiresAt: Type.Union([Type.String(), Type.Null()]),
	devices: Type.Array(PairedDeviceSchema),
});
export type DeviceSettings = Static<typeof DeviceSettingsSchema>;

export const PairingCodeSchema = Type.Object({ code: Type.String(), expiresAt: Type.String() });
export const PairingPassSchema = Type.Union([
	PairingCodeSchema,
	Type.Object({ link: Type.String(), expiresAt: Type.String() }),
]);
export type PairingPass = Static<typeof PairingPassSchema>;

export const PushSubscriptionSchema = Type.Object({
	endpoint: Type.String({ format: "uri", maxLength: 4096 }),
	keys: Type.Object({
		auth: Type.String({ pattern: "^[A-Za-z0-9_-]{22}$" }),
		p256dh: Type.String({ pattern: "^[A-Za-z0-9_-]{87}$" }),
	}),
});
export type DeviceSubscription = Static<typeof PushSubscriptionSchema>;

export const OwnerSchema = Type.Object({
	workspace: Type.Enum(["separate", "shared"]),
	id: Type.String(),
	name: Type.String(),
	enabled: Type.Boolean(),
	createdAt: Type.String(),
	running: Type.Boolean(),
});
export const WorkspaceOwnersSchema = Type.Object({
	owners: Type.Array(OwnerSchema),
	origin: Type.Union([Type.String(), Type.Null()]),
});
export const OwnerKeySchema = Type.Object({ id: Type.String(), key: Type.String() });
export type WorkspaceOwners = Static<typeof WorkspaceOwnersSchema>;
