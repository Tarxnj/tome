# packages/telemetry/src/index.ts

[API index](../../README.md)

Source: [`packages/telemetry/src/index.ts`](../../../../packages/telemetry/src/index.ts).

## Symbol `Attribute`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L137).

```ts
type Attribute<D extends TelemetryAttributeDefinition> = D extends {
	type: "string";
	values: readonly (infer V extends string)[];
} ? V : D extends {
	type: "string";
} ? string : D extends {
	type: "number";
	values: readonly (infer V extends number)[];
} ? V : D extends {
	type: "number";
} ? number : D extends {
	type: "boolean";
	values: readonly (infer V extends boolean)[];
} ? V : D extends {
	type: "boolean";
} ? boolean : D extends {
	type: "string[]";
	elementValues: readonly (infer V extends string)[];
} ? readonly V[] : D extends {
	type: "string[]";
} ? readonly string[] : D extends {
	type: "number[]";
	elementValues: readonly (infer V extends number)[];
} ? readonly V[] : D extends {
	type: "number[]";
} ? readonly number[] : D extends {
	type: "boolean[]";
	elementValues: readonly (infer V extends boolean)[];
} ? readonly V[] : readonly boolean[];
```

Referenced declarations: [`TelemetryAttributeDefinition`](index.md#symbol-telemetryattributedefinition).

## Symbol `AttributeValue`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L3).

```ts
export type AttributeValue = string | number | boolean | readonly string[] | readonly number[] | readonly boolean[];
```

## Symbol `Definitions`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L163).

```ts
type Definitions = Record<string, TelemetryStartAttributeDefinition | TelemetryEventAttributeDefinition>;
```

Referenced declarations: [`TelemetryEventAttributeDefinition`](index.md#symbol-telemetryeventattributedefinition), [`TelemetryStartAttributeDefinition`](index.md#symbol-telemetrystartattributedefinition).

## Symbol `Duplicates`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L244).

```ts
type Duplicates<S extends readonly TelemetrySchemaDefinition[], Seen extends string = never> = S extends readonly [
	infer First extends TelemetrySchemaDefinition,
	...infer Rest extends readonly TelemetrySchemaDefinition[]
] ? Extract<TelemetrySchemaSpanName<First>, Seen> | Duplicates<Rest, Seen | TelemetrySchemaSpanName<First>> : never;
```

Referenced declarations: [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `EventArguments`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L207).

```ts
type EventArguments<D extends Definitions, A extends InferEventAttributes<D>> = [RequiredNames<D>] extends [never] ? [attributes?: ExactTelemetryAttributes<InferEventAttributes<D>, A>] : [attributes: ExactTelemetryAttributes<InferEventAttributes<D>, A>];
```

Referenced declarations: [`Definitions`](index.md#symbol-definitions), [`ExactTelemetryAttributes`](index.md#symbol-exacttelemetryattributes), [`InferEventAttributes`](index.md#symbol-infereventattributes), [`RequiredNames`](index.md#symbol-requirednames).

## Symbol `EventDefs`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L195).

```ts
type EventDefs<S extends TelemetrySchemaDefinition, N extends TelemetrySchemaSpanName<S>, E extends TelemetrySchemaSpanEventName<S, N>> = Events<S, N>[E] extends {
	attributes: infer D extends Record<string, TelemetryEventAttributeDefinition>;
} ? D : Record<never, never>;
```

Referenced declarations: [`Events`](index.md#symbol-events), [`TelemetryEventAttributeDefinition`](index.md#symbol-telemetryeventattributedefinition), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanEventName`](index.md#symbol-telemetryschemaspaneventname), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `Events`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L186).

```ts
type Events<S extends TelemetrySchemaDefinition, N extends TelemetrySchemaSpanName<S>> = S["spans"][N] extends {
	events: infer E extends Record<string, TelemetryEventDefinition>;
} ? E : Record<never, never>;
```

Referenced declarations: [`TelemetryEventDefinition`](index.md#symbol-telemetryeventdefinition), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `ExactTelemetryAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L175).

```ts
export type ExactTelemetryAttributes<Expected, Actual extends Expected> = Actual & Record<Exclude<keyof Actual, keyof Expected>, never>;
```

## Symbol `InferEventAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L170).

```ts
export type InferEventAttributes<D extends Record<string, TelemetryEventAttributeDefinition>> = InferRequiredAndOptionalAttributes<D>;
```

Referenced declarations: [`InferRequiredAndOptionalAttributes`](index.md#symbol-inferrequiredandoptionalattributes), [`TelemetryEventAttributeDefinition`](index.md#symbol-telemetryeventattributedefinition).

## Symbol `InferOptionalAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L172).

```ts
export type InferOptionalAttributes<D extends Record<string, TelemetryAttributeDefinition>> = keyof D extends never ? Record<string, never> : {
	[K in keyof D]?: Attribute<D[K]>;
};
```

Referenced declarations: [`Attribute`](index.md#symbol-attribute), [`TelemetryAttributeDefinition`](index.md#symbol-telemetryattributedefinition).

## Symbol `InferRequiredAndOptionalAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L165).

```ts
export type InferRequiredAndOptionalAttributes<D extends Definitions> = keyof D extends never ? Record<string, never> : {
	[K in RequiredNames<D>]: Attribute<D[K]>;
} & {
	[K in Exclude<keyof D, RequiredNames<D>>]?: Attribute<D[K]>;
};
```

Referenced declarations: [`Attribute`](index.md#symbol-attribute), [`Definitions`](index.md#symbol-definitions), [`RequiredNames`](index.md#symbol-requirednames).

## Symbol `InferStartAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L168).

```ts
export type InferStartAttributes<D extends Record<string, TelemetryStartAttributeDefinition>> = InferRequiredAndOptionalAttributes<D>;
```

Referenced declarations: [`InferRequiredAndOptionalAttributes`](index.md#symbol-inferrequiredandoptionalattributes), [`TelemetryStartAttributeDefinition`](index.md#symbol-telemetrystartattributedefinition).

## Symbol `Intersection`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L253).

```ts
type Intersection<U> = (U extends unknown ? (value: U) => void : never) extends (value: infer I) => void ? I : never;
```

## Symbol `MetricQuery`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L51).

```ts
export interface MetricQuery {
	readonly name: string;
	readonly startMin?: number;
	readonly startMax?: number;
	readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/telemetry/src/index.ts#L52) |
| `startMin` | [Source](../../../../packages/telemetry/src/index.ts#L53) |
| `startMax` | [Source](../../../../packages/telemetry/src/index.ts#L54) |
| `attributes` | [Source](../../../../packages/telemetry/src/index.ts#L55) |

## Symbol `RequiredNames`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L164).

```ts
type RequiredNames<D extends Definitions> = {
	[K in keyof D]-?: D[K]["required"] extends true ? K : never;
}[keyof D];
```

Referenced declarations: [`Definitions`](index.md#symbol-definitions).

## Symbol `Scalars`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L99).

```ts
type Scalars = {
	string: string;
	number: number;
	boolean: boolean;
};
```

## Symbol `SchemaSpan`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L239).

```ts
type SchemaSpan<S extends TelemetrySchemaDefinition, N extends string> = S extends TelemetrySchemaDefinition ? N extends TelemetrySchemaSpanName<S> ? SchemaTelemetrySpan<S, N> : never : never;
```

Referenced declarations: [`SchemaTelemetrySpan`](index.md#symbol-schematelemetryspan), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `SchemaTelemetrySpan`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L210).

```ts
export type SchemaTelemetrySpan<S extends TelemetrySchemaDefinition, N extends TelemetrySchemaSpanName<S>> = Omit<TelemetrySpan, "addEvent" | "setAttributes"> & {
	addEvent<E extends TelemetrySchemaSpanEventName<S, N>, const A extends InferEventAttributes<EventDefs<S, N, E>> = InferEventAttributes<EventDefs<S, N, E>>>(name: E, ...args: EventArguments<EventDefs<S, N, E>, A>): void;
	setAttributes<const A extends TelemetrySchemaSpanEndAttributes<S, N>>(attributes: ExactTelemetryAttributes<TelemetrySchemaSpanEndAttributes<S, N>, A>): void;
};
```

Referenced declarations: [`EventArguments`](index.md#symbol-eventarguments), [`EventDefs`](index.md#symbol-eventdefs), [`ExactTelemetryAttributes`](index.md#symbol-exacttelemetryattributes), [`InferEventAttributes`](index.md#symbol-infereventattributes), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanEndAttributes`](index.md#symbol-telemetryschemaspanendattributes), [`TelemetrySchemaSpanEventName`](index.md#symbol-telemetryschemaspaneventname), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname), [`TelemetrySpan`](index.md#symbol-telemetryspan).

## Symbol `Schemas`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L230).

```ts
type Schemas = readonly [TelemetrySchemaDefinition, ...TelemetrySchemaDefinition[]];
```

Referenced declarations: [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition).

## Symbol `SpanAttributes`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L4).

```ts
export interface SpanAttributes {
	[name: string]: AttributeValue | undefined;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `[name: string]: AttributeValue \| undefined;` | [Source](../../../../packages/telemetry/src/index.ts#L5) |

Referenced declarations: [`AttributeValue`](index.md#symbol-attributevalue).

## Symbol `SpanLink`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L12).

```ts
export interface SpanLink {
	context: TelemetryContext;
	attributes?: SpanAttributes;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `context` | [Source](../../../../packages/telemetry/src/index.ts#L13) |
| `attributes` | [Source](../../../../packages/telemetry/src/index.ts#L14) |

Referenced declarations: [`SpanAttributes`](index.md#symbol-spanattributes), [`TelemetryContext`](index.md#symbol-telemetrycontext).

## Symbol `SpanNames`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L231).

```ts
type SpanNames<S extends TelemetrySchemaDefinition> = S extends TelemetrySchemaDefinition ? TelemetrySchemaSpanName<S> : never;
```

Referenced declarations: [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `SpanOptions`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L16).

```ts
export interface SpanOptions {
	name: string;
	attributes?: SpanAttributes;
	links?: readonly SpanLink[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/telemetry/src/index.ts#L17) |
| `attributes` | [Source](../../../../packages/telemetry/src/index.ts#L18) |
| `links` | [Source](../../../../packages/telemetry/src/index.ts#L19) |

Referenced declarations: [`SpanAttributes`](index.md#symbol-spanattributes), [`SpanLink`](index.md#symbol-spanlink).

## Symbol `SpanStartAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L234).

```ts
type SpanStartAttributes<S extends TelemetrySchemaDefinition, N extends string> = S extends TelemetrySchemaDefinition ? N extends TelemetrySchemaSpanName<S> ? TelemetrySchemaSpanStartAttributes<S, N> : never : never;
```

Referenced declarations: [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname), [`TelemetrySchemaSpanStartAttributes`](index.md#symbol-telemetryschemaspanstartattributes).

## Symbol `SpanStatus`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L21).

```ts
export type SpanStatus = {
	status: "ok";
} | {
	status: "error";
	error?: {
		name: string;
		message: string;
	};
};
```

## Symbol `StartSpan`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L254).

```ts
type StartSpan<S extends Schemas, N extends SpanNames<S[number]>> = <const A extends SpanStartAttributes<S[number], N>, R>(name: N, attributes: ExactTelemetryAttributes<SpanStartAttributes<S[number], N>, A>, callback: (span: SchemaSpan<S[number], N>, child: TypedSpanStarter<S>) => R | Promise<R>) => Promise<R>;
```

Referenced declarations: [`ExactTelemetryAttributes`](index.md#symbol-exacttelemetryattributes), [`SchemaSpan`](index.md#symbol-schemaspan), [`Schemas`](index.md#symbol-schemas), [`SpanNames`](index.md#symbol-spannames), [`SpanStartAttributes`](index.md#symbol-spanstartattributes), [`TypedSpanStarter`](index.md#symbol-typedspanstarter).

## Symbol `StoredMetric`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L57).

```ts
export interface StoredMetric {
	readonly intervalMs: number;
	readonly name: string;
	readonly kind: "counter" | "upDownCounter" | "histogram";
	readonly unit?: string;
	readonly attributes: SpanAttributes;
	readonly count: number;
	readonly sum: number;
	readonly min: number;
	readonly max: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `intervalMs` | [Source](../../../../packages/telemetry/src/index.ts#L58) |
| `name` | [Source](../../../../packages/telemetry/src/index.ts#L59) |
| `kind` | [Source](../../../../packages/telemetry/src/index.ts#L60) |
| `unit` | [Source](../../../../packages/telemetry/src/index.ts#L61) |
| `attributes` | [Source](../../../../packages/telemetry/src/index.ts#L62) |
| `count` | [Source](../../../../packages/telemetry/src/index.ts#L63) |
| `sum` | [Source](../../../../packages/telemetry/src/index.ts#L64) |
| `min` | [Source](../../../../packages/telemetry/src/index.ts#L65) |
| `max` | [Source](../../../../packages/telemetry/src/index.ts#L66) |

Referenced declarations: [`SpanAttributes`](index.md#symbol-spanattributes).

## Symbol `StoredSpan`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L22).

```ts
export interface StoredSpan {
	readonly id: string;
	readonly traceId: string;
	readonly parentId?: string;
	readonly name: string;
	readonly startedMs: number;
	readonly endedMs: number;
	readonly attributes: SpanAttributes;
	readonly events: readonly {
		readonly name: string;
		readonly timeMs: number;
		readonly attributes: SpanAttributes;
	}[];
	readonly links: readonly {
		readonly traceId: string;
		readonly spanId: string;
		readonly attributes?: SpanAttributes;
	}[];
	readonly status: SpanStatus;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../packages/telemetry/src/index.ts#L23) |
| `traceId` | [Source](../../../../packages/telemetry/src/index.ts#L24) |
| `parentId` | [Source](../../../../packages/telemetry/src/index.ts#L25) |
| `name` | [Source](../../../../packages/telemetry/src/index.ts#L26) |
| `startedMs` | [Source](../../../../packages/telemetry/src/index.ts#L27) |
| `endedMs` | [Source](../../../../packages/telemetry/src/index.ts#L28) |
| `attributes` | [Source](../../../../packages/telemetry/src/index.ts#L29) |
| `events` | [Source](../../../../packages/telemetry/src/index.ts#L30) |
| `links` | [Source](../../../../packages/telemetry/src/index.ts#L31) |
| `status` | [Source](../../../../packages/telemetry/src/index.ts#L36) |

Referenced declarations: [`SpanAttributes`](index.md#symbol-spanattributes), [`SpanStatus`](index.md#symbol-spanstatus).

## Symbol `StoredTrace`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L38).

```ts
export interface StoredTrace {
	readonly traceId: string;
	readonly spans: readonly StoredSpan[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `traceId` | [Source](../../../../packages/telemetry/src/index.ts#L39) |
| `spans` | [Source](../../../../packages/telemetry/src/index.ts#L40) |

Referenced declarations: [`StoredSpan`](index.md#symbol-storedspan).

## Symbol `TelemetryAttributeDefinition`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L106).

```ts
export type TelemetryAttributeDefinition = TelemetryAttributeMetadata & {
	[K in keyof Scalars]: {
		type: K;
		values?: readonly Scalars[K][];
		examples?: readonly Scalars[K][];
	} | {
		type: `${K}[]`;
		elementValues?: readonly Scalars[K][];
		examples?: readonly (readonly Scalars[K][])[];
	};
}[keyof Scalars];
```

Referenced declarations: [`Scalars`](index.md#symbol-scalars), [`TelemetryAttributeMetadata`](index.md#symbol-telemetryattributemetadata).

## Symbol `TelemetryAttributeMetadata`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L101).

```ts
export interface TelemetryAttributeMetadata {
	description: string;
	sensitive?: boolean;
	cardinality?: "low" | "high";
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `description` | [Source](../../../../packages/telemetry/src/index.ts#L102) |
| `sensitive` | [Source](../../../../packages/telemetry/src/index.ts#L103) |
| `cardinality` | [Source](../../../../packages/telemetry/src/index.ts#L104) |

## Symbol `TelemetryAttributeType`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L100).

```ts
export type TelemetryAttributeType = keyof Scalars | `${keyof Scalars}[]`;
```

Referenced declarations: [`Scalars`](index.md#symbol-scalars).

## Symbol `TelemetryCarrier`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L7).

```ts
export type TelemetryCarrier = Record<string, string>;
```

## Symbol `TelemetryContext`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L73).

```ts
export interface TelemetryContext {
	readonly metrics?: TelemetryMetrics;
	readonly propagation?: TelemetryPropagation;
	startSpan<T>(options: SpanOptions, callback: (span: TelemetrySpan) => T | Promise<T>): Promise<T>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `metrics` | [Source](../../../../packages/telemetry/src/index.ts#L74) |
| `propagation` | [Source](../../../../packages/telemetry/src/index.ts#L75) |
| `startSpan` | [Source](../../../../packages/telemetry/src/index.ts#L76) |

Referenced declarations: [`SpanOptions`](index.md#symbol-spanoptions), [`TelemetryMetrics`](metrics.md#symbol-telemetrymetrics), [`TelemetryPropagation`](index.md#symbol-telemetrypropagation), [`TelemetrySpan`](index.md#symbol-telemetryspan).

## Symbol `TelemetryEventAttributeDefinition`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L113).

```ts
export type TelemetryEventAttributeDefinition = TelemetryAttributeDefinition & {
	required: boolean;
};
```

Referenced declarations: [`TelemetryAttributeDefinition`](index.md#symbol-telemetryattributedefinition).

## Symbol `TelemetryEventDefinition`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L114).

```ts
export interface TelemetryEventDefinition {
	description: string;
	attributes: Record<string, TelemetryEventAttributeDefinition>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `description` | [Source](../../../../packages/telemetry/src/index.ts#L115) |
| `attributes` | [Source](../../../../packages/telemetry/src/index.ts#L116) |

Referenced declarations: [`TelemetryEventAttributeDefinition`](index.md#symbol-telemetryeventattributedefinition).

## Symbol `TelemetryParentDefinition`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L118).

```ts
export type TelemetryParentDefinition = {
	kind: "any";
} | {
	kind: "root_or_external";
} | {
	kind: "spans";
	spans: readonly string[];
};
```

## Symbol `TelemetryPropagation`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L8).

```ts
export interface TelemetryPropagation {
	inject(context: TelemetryContext): TelemetryCarrier | undefined;
	extract(carrier: TelemetryCarrier | undefined): TelemetryContext;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `inject` | [Source](../../../../packages/telemetry/src/index.ts#L9) |
| `extract` | [Source](../../../../packages/telemetry/src/index.ts#L10) |

Referenced declarations: [`TelemetryCarrier`](index.md#symbol-telemetrycarrier), [`TelemetryContext`](index.md#symbol-telemetrycontext).

## Symbol `TelemetrySchemaDefinition`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L128).

```ts
export interface TelemetrySchemaDefinition {
	version: number;
	spans: Record<string, TelemetrySpanDefinition>;
	metrics?: Record<string, TelemetryMetricDefinition>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `version` | [Source](../../../../packages/telemetry/src/index.ts#L129) |
| `spans` | [Source](../../../../packages/telemetry/src/index.ts#L130) |
| `metrics` | [Source](../../../../packages/telemetry/src/index.ts#L131) |

Referenced declarations: [`TelemetryMetricDefinition`](metrics.md#symbol-telemetrymetricdefinition), [`TelemetrySpanDefinition`](index.md#symbol-telemetryspandefinition).

## Symbol `TelemetrySchemaSpanEndAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L182).

```ts
export type TelemetrySchemaSpanEndAttributes<S extends TelemetrySchemaDefinition, N extends TelemetrySchemaSpanName<S>> = InferOptionalAttributes<S["spans"][N]["endAttributes"]>;
```

Referenced declarations: [`InferOptionalAttributes`](index.md#symbol-inferoptionalattributes), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `TelemetrySchemaSpanEventAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L202).

```ts
export type TelemetrySchemaSpanEventAttributes<S extends TelemetrySchemaDefinition, N extends TelemetrySchemaSpanName<S>, E extends TelemetrySchemaSpanEventName<S, N>> = InferEventAttributes<EventDefs<S, N, E>>;
```

Referenced declarations: [`EventDefs`](index.md#symbol-eventdefs), [`InferEventAttributes`](index.md#symbol-infereventattributes), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanEventName`](index.md#symbol-telemetryschemaspaneventname), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `TelemetrySchemaSpanEventName`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L191).

```ts
export type TelemetrySchemaSpanEventName<S extends TelemetrySchemaDefinition, N extends TelemetrySchemaSpanName<S>> = keyof Events<S, N> & string;
```

Referenced declarations: [`Events`](index.md#symbol-events), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `TelemetrySchemaSpanName`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L177).

```ts
export type TelemetrySchemaSpanName<S extends TelemetrySchemaDefinition> = keyof S["spans"] & string;
```

Referenced declarations: [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition).

## Symbol `TelemetrySchemaSpanStartAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L178).

```ts
export type TelemetrySchemaSpanStartAttributes<S extends TelemetrySchemaDefinition, N extends TelemetrySchemaSpanName<S>> = InferStartAttributes<S["spans"][N]["startAttributes"]>;
```

Referenced declarations: [`InferStartAttributes`](index.md#symbol-inferstartattributes), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname).

## Symbol `TelemetrySchemaSpanUnion`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L222).

```ts
export type TelemetrySchemaSpanUnion<S extends TelemetrySchemaDefinition> = {
	[N in TelemetrySchemaSpanName<S>]: {
		name: N;
		startAttributes: TelemetrySchemaSpanStartAttributes<S, N>;
		endAttributes: TelemetrySchemaSpanEndAttributes<S, N>;
		events: {
			[E in TelemetrySchemaSpanEventName<S, N>]: TelemetrySchemaSpanEventAttributes<S, N, E>;
		};
	};
}[TelemetrySchemaSpanName<S>];
```

Referenced declarations: [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition), [`TelemetrySchemaSpanEndAttributes`](index.md#symbol-telemetryschemaspanendattributes), [`TelemetrySchemaSpanEventAttributes`](index.md#symbol-telemetryschemaspaneventattributes), [`TelemetrySchemaSpanEventName`](index.md#symbol-telemetryschemaspaneventname), [`TelemetrySchemaSpanName`](index.md#symbol-telemetryschemaspanname), [`TelemetrySchemaSpanStartAttributes`](index.md#symbol-telemetryschemaspanstartattributes).

## Symbol `TelemetrySpan`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L78).

```ts
export interface TelemetrySpan extends TelemetryContext {
	addLink(link: SpanLink): void;
	addEvent(name: string, attributes?: SpanAttributes): void;
	setAttributes(attributes: SpanAttributes): void;
	setStatus(status: SpanStatus): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `addLink` | [Source](../../../../packages/telemetry/src/index.ts#L79) |
| `addEvent` | [Source](../../../../packages/telemetry/src/index.ts#L80) |
| `setAttributes` | [Source](../../../../packages/telemetry/src/index.ts#L81) |
| `setStatus` | [Source](../../../../packages/telemetry/src/index.ts#L82) |

Referenced declarations: [`SpanAttributes`](index.md#symbol-spanattributes), [`SpanLink`](index.md#symbol-spanlink), [`SpanStatus`](index.md#symbol-spanstatus), [`TelemetryContext`](index.md#symbol-telemetrycontext).

## Symbol `TelemetrySpanDefinition`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L120).

```ts
export interface TelemetrySpanDefinition {
	description: string;
	parents: TelemetryParentDefinition;
	startAttributes: Record<string, TelemetryStartAttributeDefinition>;
	endAttributes: Record<string, TelemetryAttributeDefinition>;
	events?: Record<string, TelemetryEventDefinition>;
	status: {
		default: "ok";
		errorWhen: string;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `description` | [Source](../../../../packages/telemetry/src/index.ts#L121) |
| `parents` | [Source](../../../../packages/telemetry/src/index.ts#L122) |
| `startAttributes` | [Source](../../../../packages/telemetry/src/index.ts#L123) |
| `endAttributes` | [Source](../../../../packages/telemetry/src/index.ts#L124) |
| `events` | [Source](../../../../packages/telemetry/src/index.ts#L125) |
| `status` | [Source](../../../../packages/telemetry/src/index.ts#L126) |

Referenced declarations: [`TelemetryAttributeDefinition`](index.md#symbol-telemetryattributedefinition), [`TelemetryEventDefinition`](index.md#symbol-telemetryeventdefinition), [`TelemetryParentDefinition`](index.md#symbol-telemetryparentdefinition), [`TelemetryStartAttributeDefinition`](index.md#symbol-telemetrystartattributedefinition).

## Symbol `TelemetryStartAttributeDefinition`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L112).

```ts
export type TelemetryStartAttributeDefinition = TelemetryAttributeDefinition & {
	required: boolean;
};
```

Referenced declarations: [`TelemetryAttributeDefinition`](index.md#symbol-telemetryattributedefinition).

## Symbol `TelemetryStore`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L68).

```ts
export interface TelemetryStore {
	findTraces(query?: TraceQuery): Promise<{
		traces: readonly StoredTrace[];
		cursor?: string;
	}>;
	getTrace(traceId: string): Promise<StoredTrace | undefined>;
	findMetrics(query: MetricQuery): Promise<readonly StoredMetric[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `findTraces` | [Source](../../../../packages/telemetry/src/index.ts#L69) |
| `getTrace` | [Source](../../../../packages/telemetry/src/index.ts#L70) |
| `findMetrics` | [Source](../../../../packages/telemetry/src/index.ts#L71) |

Referenced declarations: [`MetricQuery`](index.md#symbol-metricquery), [`StoredMetric`](index.md#symbol-storedmetric), [`StoredTrace`](index.md#symbol-storedtrace), [`TraceQuery`](index.md#symbol-tracequery).

## Symbol `TraceQuery`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/index.ts#L42).

```ts
export interface TraceQuery {
	readonly name?: string;
	readonly attributes?: Readonly<Record<string, string | number | boolean>>;
	readonly errors?: true;
	readonly startMin?: number;
	readonly startMax?: number;
	readonly limit?: number;
	readonly cursor?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/telemetry/src/index.ts#L43) |
| `attributes` | [Source](../../../../packages/telemetry/src/index.ts#L44) |
| `errors` | [Source](../../../../packages/telemetry/src/index.ts#L45) |
| `startMin` | [Source](../../../../packages/telemetry/src/index.ts#L46) |
| `startMax` | [Source](../../../../packages/telemetry/src/index.ts#L47) |
| `limit` | [Source](../../../../packages/telemetry/src/index.ts#L48) |
| `cursor` | [Source](../../../../packages/telemetry/src/index.ts#L49) |

## Symbol `TypedSpanStarter`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L262).

```ts
export type TypedSpanStarter<S extends Schemas> = Intersection<{
	[N in SpanNames<S[number]>]: StartSpan<S, N>;
}[SpanNames<S[number]>]>;
```

Referenced declarations: [`Intersection`](index.md#symbol-intersection), [`Schemas`](index.md#symbol-schemas), [`SpanNames`](index.md#symbol-spannames), [`StartSpan`](index.md#symbol-startspan).

## Symbol `Unique`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/index.ts#L250).

```ts
type Unique<S extends Schemas> = [Duplicates<S>] extends [never] ? unknown : {
	readonly "duplicate telemetry span names": Duplicates<S>;
};
```

Referenced declarations: [`Duplicates`](index.md#symbol-duplicates), [`Schemas`](index.md#symbol-schemas).

## Symbol `createTypedSpanStarter`

Kind: function.

[Source declaration](../../../../packages/telemetry/src/index.ts#L276).

```ts
export declare function createTypedSpanStarter<const S extends Schemas>(context: TelemetryContext, _schemas: S & Unique<S>): TypedSpanStarter<S>;
```

Referenced declarations: [`Schemas`](index.md#symbol-schemas), [`TelemetryContext`](index.md#symbol-telemetrycontext), [`TypedSpanStarter`](index.md#symbol-typedspanstarter), [`Unique`](index.md#symbol-unique).

## Symbol `defineTelemetrySchema`

Kind: function.

[Source declaration](../../../../packages/telemetry/src/index.ts#L133).

```ts
export declare function defineTelemetrySchema<const T extends TelemetrySchemaDefinition>(schema: T): T;
```

Referenced declarations: [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition).
