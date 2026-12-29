import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const brotli = promisify(brotliCompress);
const zip = promisify(gzip);
const variants = ["br", "gzip"] as const;
export type AssetEncoding = (typeof variants)[number];

/** Build both representations once, from the final public asset bytes. */
export async function compressAsset(source: Uint8Array): Promise<Record<AssetEncoding, Buffer>> {
	const [br, gzip] = await Promise.all([
		brotli(source, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }),
		zip(source),
	]);
	return { br, gzip };
}

/** Select a public asset variant. A missing result means no available encoding is acceptable. */
export function assetEncoding(
	accept: string | undefined,
	available: (encoding: AssetEncoding) => boolean,
): AssetEncoding | "identity" | undefined {
	if (!accept) return "identity";
	const weights = new Map<string, number>();
	for (const item of accept.toLowerCase().split(",")) {
		const match = /^(br|gzip|identity|\*)(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/.exec(item.trim());
		if (!match?.[1]) continue;
		const coding = match[1];
		// A repeated preference cannot override an explicit refusal.
		weights.set(coding, Math.min(weights.get(coding) ?? 1, Number(match[2] ?? 1)));
	}
	const wildcard = weights.get("*");
	let best: AssetEncoding | undefined;
	let quality = 0;
	for (const coding of variants) {
		const q = weights.get(coding) ?? wildcard ?? 0;
		if (q > quality && available(coding)) {
			best = coding;
			quality = q;
		}
	}
	const identity = weights.get("identity");
	if (identity !== undefined) return identity > quality ? "identity" : best;
	return best ?? (wildcard === 0 ? undefined : "identity");
}
