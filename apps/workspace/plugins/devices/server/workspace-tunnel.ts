import { X509Certificate } from "node:crypto";
import { existsSync } from "node:fs";
import {
	machineNetwork,
	type MachineNetwork,
	connectRelay,
	enrollHost,
	readGrant,
	type RelayConnection,
} from "@tome/tunnel";
import type { TunnelAction, TunnelSettings } from "@tome/shared";
import { HttpError } from "@tome/kit/http";
import { systemErrorCode } from "../../../src/system-error.js";

export interface TunnelOptions {
	file: string;
	gateway?: string;
	machineGateway?: string;
	ca?: Buffer;
}

export class WorkspaceTunnel {
	#connection?: RelayConnection;
	network: MachineNetwork | undefined;
	#enrolling = false;
	#closed = false;
	readonly #gateway: string;
	readonly #certificateExpiresAt?: string;

	constructor(
		private readonly options: TunnelOptions,
		private readonly origin: string,
		private readonly port: number,
		cert?: Buffer,
	) {
		const { file, machineGateway } = options;
		const gateway = machineGateway ?? options.gateway;
		if (machineGateway && (options.gateway || cert)) throw new Error("Choose one gateway mode.");
		if (gateway) {
			const url = new URL(gateway);
			if (url.protocol !== "https:" || url.origin !== gateway || (!cert && !machineGateway))
				throw new Error("Use an HTTPS gateway and a host certificate for private TLS.");
		}
		if (cert) {
			const leaf = new X509Certificate(cert);
			if (!leaf.checkHost(new URL(origin).hostname))
				throw new Error("The phone certificate must match the workspace hostname.");
			this.#certificateExpiresAt = new Date(leaf.validTo).toISOString();
		}
		if (gateway && !existsSync(file)) {
			this.#gateway = gateway;
		} else {
			const grant = readGrant(file);
			this.#gateway =
				gateway ??
				grant.gateway ??
				grant.machine ??
				new URL(`https://${new URL(origin).hostname}:${grant.control}`).origin;
			this.#connect(grant);
		}
	}

	get settings(): TunnelSettings {
		const status = this.#connection?.status;
		return {
			gateway: this.#gateway,
			...(this.network ? { machines: true } : {}),
			...(this.options.machineGateway && !this.network ? { machineInvitation: true } : {}),
			status: status && status !== "closed" ? status : "invitation",
			...(this.#connection?.addressInUse && { addressInUse: true }),
			...(this.#certificateExpiresAt !== undefined && { certificateExpiresAt: this.#certificateExpiresAt }),
		};
	}

	#connect(grant: ReturnType<typeof readGrant>) {
		if (
			grant.origin !== this.origin ||
			Boolean(grant.gateway) !== Boolean(this.#certificateExpiresAt) ||
			(grant.gateway && grant.gateway !== this.#gateway) ||
			(this.options.machineGateway && grant.machine !== this.#gateway)
		)
			throw new Error("The grant does not match this workspace and gateway.");
		this.#connection?.close();
		this.network = grant.machine ? machineNetwork(grant, this.options.ca) : undefined;
		this.#connection = connectRelay({
			grant,
			port: this.port,
			...(this.options.ca !== undefined && { ca: this.options.ca }),
		});
	}

	async update(input: TunnelAction) {
		if (this.#closed || this.#enrolling) throw new HttpError(409, "Tunnel setup is busy.");
		if (input.action === "reconnect") {
			if (!this.#connection) throw new HttpError(409, "Enter the invitation first.");
			try {
				this.#connect(readGrant(this.options.file));
			} catch {
				throw new HttpError(409, "Check the private tunnel file and the configured gateway.");
			}
			return;
		}
		if (this.#connection) throw new HttpError(409, "This host is already enrolled.");
		const url = URL.parse(input.invitation);
		if (!url || url.origin !== this.#gateway || new URLSearchParams(url.hash.slice(1)).get("origin") !== this.origin)
			throw new HttpError(400, "Use an invitation for this workspace and gateway.");
		this.#enrolling = true;
		try {
			await enrollHost(input.invitation, this.options.file, this.options.ca, Boolean(this.options.machineGateway));
			if (!this.#closed) this.#connect(readGrant(this.options.file));
		} catch (error) {
			const code = systemErrorCode(error);
			if (code === "ENOENT" || code === "ENOTDIR" || code === "EACCES" || code === "EROFS")
				throw new HttpError(409, "Check that the private tunnel folder exists and is writable.");
			throw new HttpError(400, "Check the gateway address and use a fresh 10-minute invitation.");
		} finally {
			this.#enrolling = false;
		}
	}

	close() {
		this.#closed = true;
		this.#connection?.close();
	}
}
