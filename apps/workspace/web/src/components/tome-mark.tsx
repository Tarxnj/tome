export function TomeMark({ size = 24 }: { size?: number }) {
	return (
		<svg viewBox="0 0 32 32" width={size} height={size} aria-hidden>
			<path
				fill="currentColor"
				d="M1 3H9C12.5 3 15 5 16 8C17 5 19.5 3 23 3H31L28 9H23C19.5 9 17.5 10 16 12C14.5 10 12.5 9 9 9H4Z M5 11H9C12 11 14.4 12 16 14.6C17.6 12 20 11 23 11H27L24 17H20V30L16 27L12 30V17H8Z"
			/>
		</svg>
	);
}
