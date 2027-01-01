import { Type, type Static } from "typebox";
import { ProjectAccessSchema } from "../agents/contract.js";

export const remoteTransferLimit = 8 * 1024 * 1024;

const name = Type.String({ maxLength: 40, pattern: "^[^\\p{Cc}\\p{Cf}]*$" });
export const OpenForwardSchema = Type.Object(
	{
		machine: Type.String(),
		port: Type.Integer({ minimum: 1, maximum: 65535, description: "Port on the project’s SSH machine" }),
		name: Type.Optional(name),
	},
	{ additionalProperties: false },
);
export const RenameForwardSchema = Type.Object({ name }, { additionalProperties: false });

export const AgentWorkSchema = Type.Union([
	Type.Literal("all"),
	Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 256, uniqueItems: true }),
]);
export type AgentWork = Static<typeof AgentWorkSchema>;
const machineMember = Type.String({ pattern: "^(?:device|owner):[a-f0-9-]{36}$" });
const machinePermission = Type.Object(
	{
		all: Type.Boolean(),
		adminsOnly: Type.Boolean(),
		projects: Type.Optional(ProjectAccessSchema),
		members: Type.Optional(Type.Array(machineMember, { maxItems: 256, uniqueItems: true })),
	},
	{ additionalProperties: false },
);
export const MachineAccessSchema = Type.Object(
	{ read: machinePermission, upload: machinePermission, write: machinePermission, terminal: machinePermission },
	{ additionalProperties: false },
);
export type MachineAccess = Static<typeof MachineAccessSchema>;
export function hasMemberRules(access?: MachineAccess) {
	return !!access && Object.values(access).some(({ members }) => members !== undefined);
}
export const defaultMachineAccess: MachineAccess = {
	read: { all: true, adminsOnly: false },
	upload: { all: true, adminsOnly: false },
	write: { all: false, adminsOnly: false },
	terminal: { all: true, adminsOnly: false },
};
export const MachineWorkSchema = Type.Object(
	{
		machine: Type.String({ minLength: 1 }),
		projects: Type.Optional(ProjectAccessSchema),
		agents: AgentWorkSchema,
		access: Type.Optional(MachineAccessSchema),
		revision: Type.Integer({ minimum: 0 }),
	},
	{ additionalProperties: false },
);
const alias = Type.String({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$" });
const serverName = Type.String({ minLength: 1, maxLength: 253 });
const sshPort = Type.Integer({ minimum: 1, maximum: 65535 });
const attempt = Type.String({ minLength: 1, maxLength: 48 });
const user = Type.String({ minLength: 1, maxLength: 128 });
const folder = Type.String({ minLength: 1, maxLength: 4096 });
const worker = Type.Enum(["auto", "native", "node"]);
const sshKey = Type.String({ minLength: 1, maxLength: 65536 });
const password = Type.String({ minLength: 1, maxLength: 4096 });
const sshAddress = { hostname: serverName, port: sshPort };
const keyId = Type.String({ minLength: 1, maxLength: 128 });
export const MachineAddressSchema = Type.Object(sshAddress, { additionalProperties: false });
export const MachineFingerprintSchema = Type.Object({ ...sshAddress, attempt, fingerprint: keyId });
export const MachinePublicKeySchema = Type.Object({ publicKey: sshKey });
export const MachineSecretSchema = Type.Union([
	Type.Object({ kind: Type.Literal("system") }, { additionalProperties: false }),
	Type.Object({ kind: Type.Literal("password"), password }, { additionalProperties: false }),
	Type.Object(
		{ kind: Type.Literal("identity"), privateKey: sshKey, passphrase: Type.Optional(password) },
		{ additionalProperties: false },
	),
]);
const machineOptions = { machine: alias, user, folder, worker };
export const ConnectMachineSchema = Type.Object(
	{
		...machineOptions,
		attempt,
		fingerprint: keyId,
		authentication: Type.Union([
			MachineSecretSchema,
			Type.Object({ kind: Type.Literal("generate") }, { additionalProperties: false }),
		]),
	},
	{ additionalProperties: false },
);
export const MachineAttemptSchema = Type.Object({ attempt }, { additionalProperties: false });
export const MachineActionSchema = Type.Object(
	{ machine: alias, id: attempt, action: Type.Enum(["test", "removeWorker", "forget"]) },
	{ additionalProperties: false },
);
export const ManagedMachineSchema = Type.Object(
	{
		...machineOptions,
		...sshAddress,
		id: attempt,
		fingerprint: keyId,
		method: Type.Enum(["system", "password", "identity", "generate"]),
		publicKey: Type.Optional(sshKey),
	},
	{ additionalProperties: false },
);
export type MachineFingerprint = Static<typeof MachineFingerprintSchema>;
export type ManagedMachine = Static<typeof ManagedMachineSchema>;
export const MachineListSchema = Type.Object({
	members: Type.Optional(Type.Array(Type.Object({ id: machineMember, name: Type.String() }))),
	connections: Type.Optional(Type.Array(ManagedMachineSchema)),
	work: Type.Record(Type.String(), Type.Omit(MachineWorkSchema, ["machine"])),
	machines: Type.Array(Type.String()),
	workspaces: Type.Array(Type.String()),
	forwards: Type.Array(
		Type.Object({ machine: Type.String(), remote: Type.Number(), port: Type.Number(), name: Type.String() }),
	),
});
export type MachineList = Static<typeof MachineListSchema>;
