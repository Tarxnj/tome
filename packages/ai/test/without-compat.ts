export function withoutCompat<T extends { compat?: unknown }>({ compat: _compat, ...base }: T) {
	return base;
}
