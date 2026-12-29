import { useId, useState, type FormEvent, useRef, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
	MachineFingerprintSchema,
	MachinePublicKeySchema,
	ManagedMachineSchema,
	type MachineFingerprint,
	type ManagedMachine,
} from "@tome/shared";
import { requestData, requestJson } from "@/lib/http-client";
import { useLabels } from "@/lib/language";
import { Button, Input, Modal, Textarea } from "@/components/ui/primitives";

const field = "grid min-w-0 gap-1.5 text-sm font-medium";
const select = "w-full rounded-md border border-border bg-background p-2 text-sm";
const post = (data: object, signal?: AbortSignal) => ({
	method: "POST",
	body: JSON.stringify(data),
	...(signal && { signal }),
});

export function AddSshMachine() {
	const t = useLabels();
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button size="sm" variant="outline" onClick={() => setOpen(true)}>
				{t("Add SSH machine")}
			</Button>
			{open && (
				<Modal open onOpenChange={setOpen} title={t("Add SSH machine")}>
					<Enrollment close={() => setOpen(false)} />
				</Modal>
			)}
		</>
	);
}

function Enrollment({ close }: { close: () => void }) {
	const t = useLabels();
	const cache = useQueryClient();
	const prefix = useId();
	const [host, setHost] = useState<MachineFingerprint>();
	const [confirmed, confirm] = useState(false);
	const [method, setMethod] = useState("system");
	const [publicKey, setKey] = useState("");
	const [error, setError] = useState("");
	const [busy, working] = useState(false);
	const request = useRef<AbortController | null>(null);
	useEffect(() => () => request.current?.abort(), []);
	async function run(action: (signal: AbortSignal) => Promise<void>) {
		if (request.current) return;
		const controller = new AbortController();
		request.current = controller;
		setError("");
		working(true);
		try {
			await action(controller.signal);
		} catch (cause) {
			if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t("SSH setup failed."));
		} finally {
			working(false);
			request.current = null;
		}
	}
	function generate() {
		if (!host) return;
		void run(async (signal) => {
			const result = await requestData(
				MachinePublicKeySchema,
				"/api/machines/identity",
				post({ attempt: host.attempt }, signal),
			);
			setKey(result.publicKey);
		});
	}
	async function submit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const values = new FormData(e.currentTarget);
		const text = (key: string) => String(values.get(key) ?? "");
		await run(async (signal) => {
			if (!host) {
				const address = { hostname: text("hostname").trim(), port: Number(text("port")) };
				setHost(await requestData(MachineFingerprintSchema, "/api/machines/fingerprint", post(address, signal)));
				return;
			}
			if (!confirmed || (method === "generate" && !publicKey)) return;
			const authentication =
				method === "password"
					? { kind: method, password: text("password") }
					: method === "identity"
						? {
								kind: method,
								privateKey: text("privateKey"),
								...(text("passphrase") && { passphrase: text("passphrase") }),
							}
						: { kind: method };
			await requestData(
				ManagedMachineSchema,
				"/api/machines/connect",
				post(
					{
						attempt: host.attempt,
						fingerprint: host.fingerprint,
						authentication,
						machine: text("machine").trim(),
						user: text("user").trim(),
						folder: text("folder").trim(),
						worker: text("worker"),
					},
					signal,
				),
			);
			await cache.invalidateQueries({ queryKey: ["machines"] });
			close();
		});
	}
	const address = host && `${host.hostname}:${host.port}`;
	return (
		<form onSubmit={submit} autoComplete="off" className="space-y-4">
			<fieldset disabled={busy} className="grid gap-4">
				{!host ? (
					<div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
						<label htmlFor={`${prefix}-hostname`} className={field}>
							{t("Host or IP address")}
							<Input
								id={`${prefix}-hostname`}
								name="hostname"
								placeholder="dev.example.net"
								required
								autoCapitalize="none"
								spellCheck={false}
								maxLength={253}
							/>
						</label>
						<label htmlFor={`${prefix}-port`} className={field}>
							{t("SSH port")}
							<Input
								id={`${prefix}-port`}
								name="port"
								type="number"
								min={1}
								max={65535}
								defaultValue={22}
								required
							/>
						</label>
						<p className="col-span-2 text-sm text-muted-foreground">
							{t(
								"Check the machine’s identity before sending your login. No credentials are sent in this step.",
							)}
						</p>
					</div>
				) : (
					<>
						<div className="grid min-w-0 gap-2">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<p className="break-all font-medium">{address}</p>
								<Button
									size="sm"
									variant="outline"
									onClick={() => {
										setHost(undefined);
										confirm(false);
										setKey("");
										setMethod("system");
										setError("");
									}}
								>
									{t("Change address")}
								</Button>
							</div>
							<code className="select-all break-all rounded-lg bg-muted px-3 py-2 text-xs" dir="ltr">
								{host.fingerprint}
							</code>
							<label className="flex gap-2 text-sm">
								<input
									type="checkbox"
									className="mt-0.5 size-4 shrink-0"
									checked={confirmed}
									onChange={(e) => confirm(e.target.checked)}
									required
								/>
								{t("I checked this fingerprint on the remote computer or with its administrator.")}
							</label>
						</div>
						{confirmed && (
							<>
								<div className="grid min-w-0 gap-3 sm:grid-cols-2">
									<label htmlFor={`${prefix}-machine`} className={field}>
										{t("Machine name")}
										<Input
											id={`${prefix}-machine`}
											name="machine"
											defaultValue={host.hostname
												.split(".")[0]
												?.replace(/[^a-zA-Z0-9_-]/g, "")
												.slice(0, 64)}
											pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]{0,63}"
											maxLength={64}
											required
										/>
									</label>
									<label htmlFor={`${prefix}-user`} className={field}>
										{t("SSH user")}
										<Input
											id={`${prefix}-user`}
											name="user"
											autoComplete="off"
											autoCapitalize="none"
											required
										/>
									</label>
									<label htmlFor={`${prefix}-folder`} className={`${field} sm:col-span-2`}>
										{t("Remote folder")}
										<Input
											id={`${prefix}-folder`}
											name="folder"
											placeholder="/srv/project"
											autoCapitalize="none"
											spellCheck={false}
											required
										/>
									</label>
								</div>
								<label className={field}>
									{t("Sign in with")}
									<select className={select} value={method} onChange={(e) => setMethod(e.target.value)}>
										<option value="system">{t("System SSH keys")}</option>
										<option value="generate">{t("Generate a new key")}</option>
										<option value="identity">{t("Paste a private key")}</option>
										<option value="password">{t("SSH password")}</option>
									</select>
								</label>
								{method === "password" && (
									<label htmlFor={`${prefix}-password`} className={field}>
										{t("SSH password")}
										<Input
											id={`${prefix}-password`}
											type="password"
											name="password"
											required
											autoComplete="new-password"
										/>
									</label>
								)}
								{method === "identity" && (
									<>
										<label htmlFor={`${prefix}-privateKey`} className={field}>
											{t("Private SSH key")}
											<Textarea
												id={`${prefix}-privateKey`}
												name="privateKey"
												className="font-mono text-xs"
												rows={4}
												required
												spellCheck={false}
												autoComplete="off"
											/>
										</label>
										<label htmlFor={`${prefix}-passphrase`} className={field}>
											{t("Passphrase, if needed")}
											<Input
												id={`${prefix}-passphrase`}
												name="passphrase"
												type="password"
												autoComplete="new-password"
											/>
										</label>
									</>
								)}
								{method === "generate" &&
									(publicKey ? (
										<label htmlFor={`${prefix}-publicKey`} className={field}>
											{t("Add this public key to your account on the remote machine.")}
											<Textarea
												id={`${prefix}-publicKey`}
												rows={3}
												value={publicKey}
												className="font-mono text-xs"
												readOnly
												onFocus={(e) => e.target.select()}
												dir="ltr"
											/>
										</label>
									) : (
										<Button variant="outline" onClick={generate}>
											{t("Generate public key")}
										</Button>
									))}
								<label className={field}>
									{t("Remote worker")}
									<select name="worker" className={select}>
										<option value="auto">{t("Install only if Node.js is unavailable")}</option>
										<option value="native">{t("Install the native worker")}</option>
										<option value="node">{t("Use Node.js only")}</option>
									</select>
								</label>
								<p className="text-xs leading-relaxed text-muted-foreground">
									{t(
										"tome encrypts your login on this computer. Agent access starts off. You can allow individual projects after connecting.",
									)}
								</p>
							</>
						)}
					</>
				)}
			</fieldset>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
			<div className="flex justify-end gap-2">
				<Button onClick={close} variant="outline">
					{t("Cancel")}
				</Button>
				<Button type="submit" disabled={busy || (!!host && (!confirmed || (method === "generate" && !publicKey)))}>
					{busy ? t("Checking…") : host ? t("Test and save") : t("Check fingerprint")}
				</Button>
			</div>
		</form>
	);
}

export function SshDetails({ target }: { target: ManagedMachine }) {
	const t = useLabels();
	const cache = useQueryClient();
	const [pending, setPending] = useState(false);
	const [confirm, setConfirm] = useState<"removeWorker" | "forget">();
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
	async function run(action: "test" | "removeWorker" | "forget") {
		setPending(true);
		setError("");
		setMessage("");
		setConfirm(undefined);
		try {
			const result = await requestJson(
				"/api/machines/connection",
				post({ machine: target.machine, id: target.id, action }),
			);
			if (action === "forget") await cache.invalidateQueries({ queryKey: ["machines"] });
			else if (action === "test") setMessage(t("Connection verified."));
			else
				setMessage(
					result && typeof result === "object" && "removed" in result && result.removed
						? t("Remote worker removed.")
						: t("This worker version was not found."),
				);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("SSH setup failed."));
		} finally {
			setPending(false);
		}
	}
	return (
		<details className="mt-1 text-xs">
			<summary className="cursor-pointer">{t("SSH connection")}</summary>
			<div className="mt-2 grid gap-1.5">
				<code dir="ltr" className="break-all">
					{target.user}@{target.hostname}:{target.port} · {target.folder}
				</code>
				<code dir="ltr" className="select-all break-all text-muted-foreground">
					{target.fingerprint}
				</code>
				{target.publicKey && (
					<code dir="ltr" className="select-all break-all">
						{target.publicKey}
					</code>
				)}
				{confirm ? (
					<div>
						<p className="mb-2">
							{confirm === "forget"
								? t("Disconnect this machine and erase its saved credentials? Remote files will stay in place.")
								: t(
										"Remove the current worker executable on the remote computer? Connecting again may reinstall it.",
									)}
						</p>
						<div className="flex flex-wrap gap-2">
							<Button size="sm" variant="outline" onClick={() => setConfirm(undefined)}>
								{t("Cancel")}
							</Button>
							<Button size="sm" onClick={() => void run(confirm)}>
								{confirm === "forget" ? t("Disconnect and forget") : t("Remove worker")}
							</Button>
						</div>
					</div>
				) : (
					<fieldset disabled={pending} className="flex flex-wrap gap-2">
						<Button size="sm" variant="outline" onClick={() => void run("test")}>
							{t("Test connection")}
						</Button>
						{target.worker !== "node" && (
							<Button size="sm" variant="outline" onClick={() => setConfirm("removeWorker")}>
								{t("Remove worker")}
							</Button>
						)}
						<Button size="sm" variant="outline" onClick={() => setConfirm("forget")}>
							{t("Forget machine")}
						</Button>
					</fieldset>
				)}
				{error && (
					<p role="alert" className="text-destructive">
						{error}
					</p>
				)}
				{message && <p role="status">{message}</p>}
			</div>
		</details>
	);
}
