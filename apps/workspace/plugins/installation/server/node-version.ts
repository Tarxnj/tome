export function requireSupportedNode() {
	const version = process.versions.node;
	const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
	const supported = major > 22 || (major === 22 && minor >= 19);
	const patched = major !== 26 || minor > 15 || (minor === 15 && patch >= 1);
	if (!/^\d+\.\d+\.\d+$/.test(version) || !supported || !patched)
		throw new Error(`Unsupported Node.js ${version}. Use Node.js 22.19 or later. Node 26 requires 26.15.1 or later.`);
}
