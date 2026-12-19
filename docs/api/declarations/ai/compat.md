# packages/ai/src/compat.ts

[API index](../../README.md)

Source: [`packages/ai/src/compat.ts`](../../../../packages/ai/src/compat.ts).

## Symbol `ApiProvider`

Kind: interface.

[Source declaration](../../../../packages/ai/src/compat.ts#L64).

```ts
export interface ApiProvider<A extends Api = Api, O extends StreamOptions = StreamOptions> {
	api: A;
	stream: StreamFunction<A, O>;
	streamSimple: StreamFunction<A, SimpleStreamOptions>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `api` | [Source](../../../../packages/ai/src/compat.ts#L65) |
| `stream` | [Source](../../../../packages/ai/src/compat.ts#L66) |
| `streamSimple` | [Source](../../../../packages/ai/src/compat.ts#L67) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions), [`StreamFunction`](provider-options.md#symbol-streamfunction), [`StreamOptions`](provider-options.md#symbol-streamoptions).

## Symbol `ApiStreamFunction`

Kind: type.

[Source declaration](../../../../packages/ai/src/compat.ts#L54).

```ts
export type ApiStreamFunction = (model: Model<Api>, context: TranscriptContext, options?: StreamOptions) => AssistantMessageEventStream;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`Model`](model-types.md#symbol-model), [`StreamOptions`](provider-options.md#symbol-streamoptions), [`TranscriptContext`](message-types.md#symbol-transcriptcontext).

## Symbol `ApiStreamSimpleFunction`

Kind: type.

[Source declaration](../../../../packages/ai/src/compat.ts#L59).

```ts
export type ApiStreamSimpleFunction = (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => AssistantMessageEventStream;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions), [`TranscriptContext`](message-types.md#symbol-transcriptcontext).

## Symbol `RegisteredApi`

Kind: interface.

[Source declaration](../../../../packages/ai/src/compat.ts#L69).

```ts
interface RegisteredApi {
	api: Api;
	stream: ApiStreamFunction;
	streamSimple: ApiStreamSimpleFunction;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `api` | [Source](../../../../packages/ai/src/compat.ts#L70) |
| `stream` | [Source](../../../../packages/ai/src/compat.ts#L71) |
| `streamSimple` | [Source](../../../../packages/ai/src/compat.ts#L72) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ApiStreamFunction`](compat.md#symbol-apistreamfunction), [`ApiStreamSimpleFunction`](compat.md#symbol-apistreamsimplefunction).

## Symbol `complete`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L183).

```ts
export declare function complete<A extends Api>(model: Model<A>, context: Context, options?: ProviderStreamOptions): Promise<AssistantMessage>;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessage`](message-types.md#symbol-assistantmessage), [`Context`](message-types.md#symbol-context), [`Model`](model-types.md#symbol-model), [`ProviderStreamOptions`](provider-options.md#symbol-providerstreamoptions).

## Symbol `completeSimple`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L190).

```ts
export declare function completeSimple<A extends Api>(model: Model<A>, context: Context, options?: SimpleStreamOptions): Promise<AssistantMessage>;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessage`](message-types.md#symbol-assistantmessage), [`Context`](message-types.md#symbol-context), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions).

## Symbol `getApiProvider`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L98).

```ts
export declare function getApiProvider(api: Api): RegisteredApi | undefined;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`RegisteredApi`](compat.md#symbol-registeredapi).

## Symbol `getApiProviders`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L101).

```ts
export declare function getApiProviders(): RegisteredApi[];
```

Referenced declarations: [`RegisteredApi`](compat.md#symbol-registeredapi).

## Symbol `getModel`

Kind: value.

[Source declaration](../../../../packages/ai/src/compat.ts#L51).

```ts
declare const getModel: typeof getBuiltinModel;
```

Referenced declarations: [`getBuiltinModel`](providers/all.md#symbol-getbuiltinmodel).

## Symbol `getModels`

Kind: value.

[Source declaration](../../../../packages/ai/src/compat.ts#L52).

```ts
declare const getModels: typeof getBuiltinModels;
```

Referenced declarations: [`getBuiltinModels`](providers/all.md#symbol-getbuiltinmodels).

## Symbol `getProviders`

Kind: value.

[Source declaration](../../../../packages/ai/src/compat.ts#L53).

```ts
declare const getProviders: typeof getBuiltinProviders;
```

Referenced declarations: [`getBuiltinProviders`](providers/all.md#symbol-getbuiltinproviders).

## Symbol `registerApiProvider`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L75).

```ts
export declare function registerApiProvider<A extends Api, O extends StreamOptions>(provider: ApiProvider<A, O>, sourceId?: string): void;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ApiProvider`](compat.md#symbol-apiprovider), [`StreamOptions`](provider-options.md#symbol-streamoptions).

## Symbol `registerBuiltInApiProviders`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L121).

```ts
export declare function registerBuiltInApiProviders(): void;
```

## Symbol `registerFauxProvider`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L197).

```ts
export declare function registerFauxProvider(options?: RegisterFauxProviderOptions): FauxProviderRegistration;
```

Referenced declarations: [`FauxProviderRegistration`](providers/faux.md#symbol-fauxproviderregistration), [`RegisterFauxProviderOptions`](providers/faux.md#symbol-registerfauxprovideroptions).

## Symbol `resetApiProviders`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L127).

```ts
export declare function resetApiProviders(): void;
```

## Symbol `stream`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L157).

```ts
export declare function stream<A extends Api>(model: Model<A>, context: Context, options?: ProviderStreamOptions): AssistantMessageEventStream;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`Context`](message-types.md#symbol-context), [`Model`](model-types.md#symbol-model), [`ProviderStreamOptions`](provider-options.md#symbol-providerstreamoptions).

## Symbol `streamSimple`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L170).

```ts
export declare function streamSimple<A extends Api>(model: Model<A>, context: Context, options?: SimpleStreamOptions): AssistantMessageEventStream;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`Context`](message-types.md#symbol-context), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions).

## Symbol `unregisterApiProviders`

Kind: function.

[Source declaration](../../../../packages/ai/src/compat.ts#L104).

```ts
export declare function unregisterApiProviders(sourceId: string): void;
```
