export type SshAuthentication =
	| { kind: "system" }
	| { kind: "password"; password: string }
	| { kind: "identity"; privateKey: string; passphrase?: string };

export type SshTarget =
	| { host: string; config?: string; connection?: never }
	| { host: string; connection: TrustedSshConnection; config?: never };

export type SshAddress = { hostname: string; port: number };
export type TrustedSshConnection = SshAddress & {
	user: string;
	hostKey: string;
	authentication: SshAuthentication;
};

export type NativeWorkerOptions = { directory?: string };

export type RemoteWorker = "auto" | "node" | "native";
export type SshMachineOptions = SshTarget & {
	worker?: RemoteWorker;
	native?: NativeWorkerOptions;
	signal?: AbortSignal;
};
