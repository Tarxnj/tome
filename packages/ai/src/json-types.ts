export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;
export type JsonObject = { [key: string]: JsonValue };
type IsAny<T> = 0 extends 1 & T ? true : false;
type JsonProperty<T> =
	IsAny<T> extends true
		? false
		: unknown extends T
			? false
			: [Exclude<T, undefined>] extends [never]
				? true
				: JsonCompatible<Exclude<T, undefined>>;
type InvalidKeys<T extends object> = {
	[K in keyof T]-?: K extends string | number ? (JsonProperty<T[K]> extends true ? never : K) : K;
}[keyof T];
type ExactJson<T> = [T] extends [JsonValue] ? ([JsonValue] extends [T] ? true : false) : false;
export type JsonCompatible<T> =
	IsAny<T> extends true
		? false
		: unknown extends T
			? false
			: ExactJson<T> extends true
				? true
				: T extends null | boolean | number | string
					? true
					: T extends undefined
						? false
						: T extends readonly (infer E)[]
							? JsonCompatible<E>
							: T extends (...args: never[]) => unknown
								? false
								: T extends object
									? [InvalidKeys<T>] extends [never]
										? true
										: false
									: false;
export type JsonRepresentation<T> =
	IsAny<T> extends true
		? JsonValue
		: unknown extends T
			? JsonValue
			: [T] extends [JsonValue]
				? T
				: T extends object
					? { [K in keyof T]: JsonRepresentation<Exclude<T[K], undefined>> }
					: never;
