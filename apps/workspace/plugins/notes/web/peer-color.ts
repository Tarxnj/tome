const colors = ["#86d6c8", "#d2adfa", "#80baf8", "#f6bc85", "#ef9db2"];
export function peerColor(peer: { clientID: string }) {
	return colors[Number.parseInt(peer.clientID.slice(0, 4), 16) % colors.length];
}
