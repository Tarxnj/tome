import type { A2aPeerConfig } from "@tome/shared";

export type PeerTarget = string | Pick<A2aPeerConfig, "id">;

export function peerAliases(peer: A2aPeerConfig) {
	return [peer.name.trim().toLowerCase(), peer.slug.toLowerCase()];
}

export function resolvePeer<T extends A2aPeerConfig>(peers: readonly T[], target: PeerTarget) {
	const key = typeof target === "string" ? target.trim().toLowerCase() : target.id;
	const byId = peers.find((peer) => peer.id === key);
	if (byId || typeof target !== "string" || /^a2a-[0-9a-f]{8}$/.test(key)) return byId?.enabled ? byId : undefined;
	const matches = peers.filter((peer) => peer.enabled && peerAliases(peer).includes(key));
	return matches.length === 1 ? matches[0] : undefined;
}
