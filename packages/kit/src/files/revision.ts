import { createHash } from "node:crypto";
/** Identify a saved revision by file metadata. Use only after granting access to the path. */
export function fileRevision(file: { ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }) {
	return createHash("sha256").update([file.ino, file.size, file.mtimeNs, file.ctimeNs].join(":")).digest("hex");
}
