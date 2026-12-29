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

export const DeviceSettingsSchema = Type.Object({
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
export type PairingCode = Static<typeof PairingCodeSchema>;

export const PushSubscriptionSchema = Type.Object({
	endpoint: Type.String({ format: "uri", maxLength: 4096 }),
	keys: Type.Object({
		auth: Type.String({ pattern: "^[A-Za-z0-9_-]{22}$" }),
		p256dh: Type.String({ pattern: "^[A-Za-z0-9_-]{87}$" }),
	}),
});
export type DeviceSubscription = Static<typeof PushSubscriptionSchema>;

export const OwnerSchema = Type.Object({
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
