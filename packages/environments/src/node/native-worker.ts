import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NativeWorkerOptions } from "./ssh-options.ts";
import { isRecord } from "@tome/kit/json";

/** Platforms supported by the bundled standalone worker. */
type RemoteSystem =
	{ platform: "linux" | "darwin" | "windows"; arch: "amd64" | "arm64" } | { platform: "android"; arch: "arm64" };
type RemoteRun = (
	command: string,
	options?: { input?: Uint8Array; signal?: AbortSignal | undefined },
) => Promise<{ stdout: string; stderr: string }>;

export function quotePosix(value: string) {
	if (value.includes("\0")) throw new Error("Invalid remote command argument.");
	return `'${value.replaceAll("'", "'\\''")}'`;
}
function powershellCommand(script: string) {
	return `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`;
}
export function quotePowerShell(value: string) {
	if (value.includes("\0")) throw new Error("Invalid remote command argument.");
	return `'${value.replaceAll("'", "''")}'`;
}

/** Detect the target using only tools supplied by its operating system. */
export async function detectRemoteSystem(run: RemoteRun, signal?: AbortSignal): Promise<RemoteSystem> {
	let unix = "";
	try {
		unix = (await run("uname -sm", { signal })).stdout.trim();
	} catch (error) {
		if (signal?.aborted) throw error;
	}
	const [os, cpu] = unix.split(/\s+/);
	if (os === "Linux" || os === "Darwin") {
		const arch =
			cpu === "x86_64" || cpu === "amd64" ? "amd64" : cpu === "aarch64" || cpu === "arm64" ? "arm64" : undefined;
		if (os === "Linux") {
			// Android also identifies its kernel as Linux. Its executable needs the Android loader.
			const { stdout } = await run(
				'if [ -x /system/bin/getprop ]; then sdk=$(/system/bin/getprop ro.build.version.sdk) && printf "android:%s" "$sdk"; fi',
				{ signal },
			);
			if (stdout.trim()) {
				if (!/^android:\d+$/.test(stdout.trim()) || arch !== "arm64")
					throw new Error(`No native worker is available for this Android host (${cpu}).`);
				return { platform: "android", arch };
			}
		}
		if (!arch) throw new Error(`No native worker is available for ${os} ${cpu}.`);
		return { platform: os === "Darwin" ? "darwin" : "linux", arch };
	}
	const { stdout } = await run(
		powershellCommand(
			"$ErrorActionPreference='Stop'; if ($env:OS -ne 'Windows_NT') { throw 'Not Windows' }; [Console]::Out.Write('tome-windows:' + [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant())",
		),
		{ signal },
	);
	const result = /^tome-windows:(x64|arm64)$/.exec(stdout.trim());
	if (!result) throw new Error("The remote operating system or architecture is not supported.");
	return { platform: "windows", arch: result[1] === "x64" ? "amd64" : "arm64" };
}

/** Read an artifact from the trusted application bundle and verify it before transfer. */
export async function nativeWorkerArtifact(system: RemoteSystem, options: NativeWorkerOptions = {}) {
	const directory = options.directory ?? fileURLToPath(new URL("../../dist/native/", import.meta.url));
	let manifest: unknown;
	try {
		manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
	} catch (error) {
		throw new Error(
			"No verified native SSH worker is bundled. Build the workers with npm run build:native -w @tome/environments, or explicitly choose a supported remote Node runtime.",
			{ cause: error },
		);
	}
	if (!isRecord(manifest) || manifest.format !== 1 || manifest.protocol !== 1 || !Array.isArray(manifest.artifacts))
		throw new Error("Invalid native SSH worker manifest.");
	const matches = manifest.artifacts.filter(
		(item: unknown) => isRecord(item) && item.platform === system.platform && item.arch === system.arch,
	);
	const artifact: unknown = matches[0];
	if (
		matches.length !== 1 ||
		!isRecord(artifact) ||
		typeof artifact.file !== "string" ||
		!/^tome-worker-(?:(linux|darwin|windows)-(amd64|arm64)(\.exe)?|android-arm64)$/.test(artifact.file) ||
		typeof artifact.sha256 !== "string" ||
		!/^[a-f0-9]{64}$/.test(artifact.sha256) ||
		typeof artifact.bytes !== "number" ||
		!Number.isSafeInteger(artifact.bytes) ||
		artifact.bytes < 1
	)
		throw new Error(`No verified native SSH worker is available for ${system.platform}/${system.arch}.`);
	if (artifact.file !== `tome-worker-${system.platform}-${system.arch}${system.platform === "windows" ? ".exe" : ""}`)
		throw new Error("The worker manifest contains an unexpected artifact path.");
	const body = await readFile(join(directory, artifact.file));
	if (body.byteLength !== artifact.bytes || createHash("sha256").update(body).digest("hex") !== artifact.sha256)
		throw new Error("The bundled native SSH worker failed verification. Rebuild or restore the application bundle.");
	return { body, sha256: artifact.sha256 };
}

function posixHash() {
	return `hash_file() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d ' ' -f 1; elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d ' ' -f 1; else echo 'A SHA-256 verification tool is required on the SSH machine.' >&2; return 1; fi; }`;
}
type NativeInstallation = RemoteSystem & { command: string; sha256: string; removeCommand: string };

function installScripts(system: RemoteSystem, sha256: string) {
	const part = randomUUID();
	if (system.platform === "windows") {
		const begin = `$ErrorActionPreference='Stop'
$dir=Join-Path $env:LOCALAPPDATA 'tome\\workers\\${sha256}'
$file=Join-Path $dir 'worker.exe'
function TrustedFile {
	if (!(Test-Path -LiteralPath $file -PathType Leaf)) { return $false }
	foreach ($path in @($dir,$file)) {
		if ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing a reparse point' }
	}
	return (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -eq '${sha256}'
}
`;
		const checked = `${begin}if (!(TrustedFile)) { throw 'Installed worker failed verification' }\n`;
		return {
			check: powershellCommand(`${begin}if (TrustedFile) { [Console]::Out.Write('ready') }`),
			install: powershellCommand(
				begin +
					`New-Item -ItemType Directory -Force -Path $dir | Out-Null
if ((Get-Item -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing a reparse point' }
$tmp=Join-Path $dir '${part}.part'
try {
	$bytes=[Convert]::FromBase64String([Console]::In.ReadLine())
	$stream=[IO.File]::Open($tmp, [IO.FileMode]::CreateNew)
	try { $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
	if ((Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash.ToLowerInvariant() -ne '${sha256}') { throw 'Transferred worker failed verification' }
	if (!(TrustedFile)) { Move-Item -Force -LiteralPath $tmp -Destination $file }
} finally { Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $tmp }`,
			),
			command: powershellCommand(
				checked +
					`$start=New-Object System.Diagnostics.ProcessStartInfo
$start.FileName=$file
$start.UseShellExecute=$false
$worker=[System.Diagnostics.Process]::Start($start)
$worker.WaitForExit()
exit $worker.ExitCode`,
			),
			removeCommand: powershellCommand(`${checked}Remove-Item -LiteralPath $file; [IO.Directory]::Delete($dir)`),
		};
	}
	const begin = `set -eu; umask 077; ${posixHash()}; dir="$HOME/.local/share/tome/workers/${sha256}"; file="$dir/worker"; [ ! -L "$dir" ] && [ ! -L "$file" ] || { echo 'Refusing a symbolic link.' >&2; exit 1; };`;
	const ready = `[ -f "$file" ] && [ -x "$file" ] && [ "$(hash_file "$file")" = '${sha256}' ]`;
	const checked = `${begin} ${ready} || { echo 'Installed worker failed verification.' >&2; exit 1; };`;
	const prepare =
		system.platform === "android"
			? `if [ -z "\${TMPDIR:-}" ]; then export TMPDIR="$HOME/.cache/tome/tmp"; mkdir -p "$TMPDIR"; fi; [ -d "$TMPDIR" ] && [ -w "$TMPDIR" ] || { echo "Android requires a writable TMPDIR." >&2; exit 1; }; `
			: "";
	return {
		check: `${begin} if ${ready}; then printf ready; fi`,
		install: `${begin} mkdir -p "$dir"; chmod 700 "$dir"; tmp="$dir/${part}.part"; trap 'rm -f "$tmp"' EXIT HUP INT TERM; set -C; cat > "$tmp"; [ "$(hash_file "$tmp")" = '${sha256}' ] || { echo 'Transferred worker failed verification.' >&2; exit 1; }; chmod 700 "$tmp"; [ ! -d "$file" ]; mv -f "$tmp" "$file"`,
		command: `${checked} ${prepare}exec "$file"`,
		removeCommand: `${checked} rm "$file"; rmdir "$dir"`,
	};
}

/** Upload once to a private content-addressed location and verify every launch. */
export async function provisionNativeWorker(
	run: RemoteRun,
	cwd: string,
	options: NativeWorkerOptions = {},
	signal?: AbortSignal,
): Promise<NativeInstallation> {
	const system = await detectRemoteSystem(run, signal);
	if ((system.platform === "windows") === cwd.startsWith("/"))
		throw new Error("Check the remote folder for this operating system.");
	const { body, sha256 } = await nativeWorkerArtifact(system, options);
	const { check, install, command, removeCommand } = installScripts(system, sha256);
	if ((await run(check, { signal })).stdout.trim() !== "ready") {
		await run(install, {
			// End the base64 record explicitly. Windows SSH servers can keep stdin open.
			input: system.platform === "windows" ? Buffer.from(`${body.toString("base64")}\n`) : body,
			signal,
		});
	}
	return { ...system, sha256, command, removeCommand };
}

export async function removeNativeWorker(run: RemoteRun, options: NativeWorkerOptions, signal?: AbortSignal) {
	const system = await detectRemoteSystem(run, signal);
	const { sha256 } = await nativeWorkerArtifact(system, options);
	const { check, removeCommand } = installScripts(system, sha256);
	if ((await run(check, { signal })).stdout.trim() !== "ready") return false;
	await run(removeCommand, { signal });
	return true;
}
