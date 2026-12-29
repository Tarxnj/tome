import { mkdir, realpath, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";

/** A local OpenSSH substitute. Only runs the bundled worker in a fresh test folder. */
export async function privateSsh(dataDir: string) {
	const bin = join(dataDir, "ssh-tools");
	const target = join(dataDir, "ssh-project");
	await mkdir(bin);
	await mkdir(target);
	await writeFile(join(target, "remote.txt"), "Remote workspace");
	const raw = Buffer.concat([
		Buffer.from([0, 0, 0, 11]),
		Buffer.from("ssh-ed25519"),
		Buffer.from([0, 0, 0, 32]),
		Buffer.alloc(32, 11),
	]);
	await writeFile(join(bin, "ssh-keyscan"), `#!/bin/sh\necho "dev.example ssh-ed25519 ${raw.toString("base64")}"\n`, {
		mode: 0o700,
	});
	await writeFile(
		join(bin, "ssh"),
		`#!/bin/sh
set -eu
pinned=0
for arg do
	case "$arg" in HostKeyAlias=tome) pinned=1 ;; esac
done
[ "$pinned" = 1 ] || exit 4
failure=$(dirname "$0")/failure
if [ -f "$failure" ]; then cat "$failure" >&2; exit 1; fi
if [ "$SSH_ASKPASS_REQUIRE" = force ]; then
	[ "$("$SSH_ASKPASS" "Password:")" = "only on this computer" ] || { echo "Permission denied" >&2; exit 1; }
fi
case "$arg" in
  "if command -v node"*) exec node -p process.versions.node ;;
  "node -e "*) exec /bin/sh -c "$arg" ;;
  "cd "*) echo "SSH shell connected"; exec /bin/cat ;;
  *) exit 2 ;;
esac
`,
		{ mode: 0o700 },
	);
	const previous = process.env.PATH;
	process.env.PATH = `${bin}:${previous}`;
	return {
		folder: await realpath(target),
		fail: (message?: string) =>
			message ? writeFile(join(bin, "failure"), message) : rm(join(bin, "failure"), { force: true }),
		disableKeygen: (disabled: boolean) =>
			disabled
				? writeFile(join(bin, "ssh-keygen"), "#!/bin/sh\nexit 1\n", { mode: 0o700 })
				: rm(join(bin, "ssh-keygen"), { force: true }),
		restore: () => {
			process.env.PATH = previous;
		},
	};
}
