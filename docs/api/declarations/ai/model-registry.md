# packages/ai/src/model-registry.ts

[API index](../../README.md)

Source: [`packages/ai/src/model-registry.ts`](../../../../packages/ai/src/model-registry.ts).

## Symbol `CreateModelsOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L209).

```ts
export interface CreateModelsOptions {
	identity?: ClientIdentity;
	credentials?: CredentialStore;
	modelsStore?: ModelsStore;
	authContext?: AuthContext;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `identity` | [Source](../../../../packages/ai/src/model-registry.ts#L210) |
| `credentials` | [Source](../../../../packages/ai/src/model-registry.ts#L211) |
| `modelsStore` | [Source](../../../../packages/ai/src/model-registry.ts#L212) |
| `authContext` | [Source](../../../../packages/ai/src/model-registry.ts#L213) |

Referenced declarations: [`AuthContext`](auth/auth-provider.md#symbol-authcontext), [`ClientIdentity`](utils/client-identity.md#symbol-clientidentity), [`CredentialStore`](auth/auth-provider.md#symbol-credentialstore), [`ModelsStore`](model-store.md#symbol-modelsstore).

## Symbol `CreateProviderOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L785).

```ts
export interface CreateProviderOptions<A extends Api = Api> {
	id: string;
	name?: string;
	baseUrl?: string;
	headers?: ProviderHeaders;
	auth: ProviderAuth;
	models: readonly ProviderModel<A>[];
	fetchModels?: (context: RefreshModelsContext) => Promise<readonly ProviderModel<A>[]>;
	filterModels?: (models: readonly Model<A>[], credential: Credential | undefined) => readonly Model<A>[];
	filterAllModels?: (models: readonly ProviderModel<A>[], credential: Credential | undefined) => readonly ProviderModel<A>[];
	api?: ProviderStreams | Partial<Record<A, ProviderStreams>>;
	images?: Partial<Record<ImageApi, ProviderImages>>;
	classifiers?: Partial<Record<ClassifierApi, ProviderClassifier>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../packages/ai/src/model-registry.ts#L786) |
| `name` | [Source](../../../../packages/ai/src/model-registry.ts#L787) |
| `baseUrl` | [Source](../../../../packages/ai/src/model-registry.ts#L788) |
| `headers` | [Source](../../../../packages/ai/src/model-registry.ts#L789) |
| `auth` | [Source](../../../../packages/ai/src/model-registry.ts#L790) |
| `models` | [Source](../../../../packages/ai/src/model-registry.ts#L791) |
| `fetchModels` | [Source](../../../../packages/ai/src/model-registry.ts#L792) |
| `filterModels` | [Source](../../../../packages/ai/src/model-registry.ts#L793) |
| `filterAllModels` | [Source](../../../../packages/ai/src/model-registry.ts#L794) |
| `api` | [Source](../../../../packages/ai/src/model-registry.ts#L798) |
| `images` | [Source](../../../../packages/ai/src/model-registry.ts#L799) |
| `classifiers` | [Source](../../../../packages/ai/src/model-registry.ts#L800) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`Credential`](auth/auth-provider.md#symbol-credential), [`ImageApi`](model-types.md#symbol-imageapi), [`Model`](model-types.md#symbol-model), [`ProviderAuth`](auth/auth-provider.md#symbol-providerauth), [`ProviderClassifier`](provider-options.md#symbol-providerclassifier), [`ProviderHeaders`](provider-options.md#symbol-providerheaders), [`ProviderImages`](provider-options.md#symbol-providerimages), [`ProviderModel`](model-registry.md#symbol-providermodel), [`ProviderStreams`](provider-options.md#symbol-providerstreams), [`RefreshModelsContext`](model-registry.md#symbol-refreshmodelscontext).

## Symbol `Models`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L149).

```ts
export interface Models {
	getProviders(): readonly Provider[];
	getProvider(id: string): Provider | undefined;
	getModels(provider?: string): readonly Model<Api>[];
	getModel(provider: string, id: string): Model<Api> | undefined;
	getModelsOfType<T extends ModelType>(type: T, provider?: string): readonly ModelTypeMap[T][];
	getModelOfType<T extends ModelType>(type: T, provider: string, id: string): ModelTypeMap[T] | undefined;
	getAllModels(provider?: string): readonly AnyModel[];
	refresh(options?: ModelsRefreshOptions): Promise<ModelsRefreshResult>;
	checkAuth(providerId: string, options?: AuthOperationOptions): Promise<AuthCheck | undefined>;
	getAvailable(providerId?: string, options?: AuthOperationOptions): Promise<readonly Model<Api>[]>;
	getAvailableOfType<T extends ModelType>(type: T, providerId?: string, options?: AuthOperationOptions): Promise<readonly ModelTypeMap[T][]>;
	getAllAvailable(providerId?: string, options?: AuthOperationOptions): Promise<readonly AnyModel[]>;
	getAuth(providerId: string, overrides?: AuthResolutionOverrides): Promise<AuthResult | undefined>;
	getAuth(model: AnyModel, overrides?: AuthResolutionOverrides): Promise<AuthResult | undefined>;
	login(providerId: string, type: AuthType, interaction: AuthInteraction, options?: LoginOptions): Promise<Credential>;
	logout(providerId: string, options?: AuthOperationOptions): Promise<void>;
	stream<A extends Api>(model: Model<A>, context: Context, options?: ModelsApiStreamOptions<A>): AssistantMessageEventStream;
	complete<A extends Api>(model: Model<A>, context: Context, options?: ModelsApiStreamOptions<A>): Promise<AssistantMessage>;
	streamSimple(model: Model<Api>, context: Context, options?: ModelsSimpleStreamOptions): AssistantMessageEventStream;
	completeSimple(model: Model<Api>, context: Context, options?: ModelsSimpleStreamOptions): Promise<AssistantMessage>;
	streamDeferred(model: Model<Api>, handle: DeferredHandle, options?: ModelsDeferredFetchOptions): AssistantMessageEventStream;
	fetchDeferred(model: Model<Api>, handle: DeferredHandle, options?: ModelsDeferredFetchOptions): Promise<AssistantMessage>;
	cancelDeferred(model: Model<Api>, handle: DeferredHandle, options?: ModelsDeferredCancelOptions): Promise<void>;
	generateImages(model: ImageModel<ImageApi>, context: ImagesContext, options?: ModelsImagesOptions): Promise<AssistantImages>;
	classify(model: ClassifierModel<ClassifierApi>, context: ClassifierContext, options?: ModelsClassifierOptions): Promise<ClassifierResult>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `getProviders` | [Source](../../../../packages/ai/src/model-registry.ts#L150) |
| `getProvider` | [Source](../../../../packages/ai/src/model-registry.ts#L151) |
| `getModels` | [Source](../../../../packages/ai/src/model-registry.ts#L152) |
| `getModel` | [Source](../../../../packages/ai/src/model-registry.ts#L153) |
| `getModelsOfType` | [Source](../../../../packages/ai/src/model-registry.ts#L154) |
| `getModelOfType` | [Source](../../../../packages/ai/src/model-registry.ts#L155) |
| `getAllModels` | [Source](../../../../packages/ai/src/model-registry.ts#L156) |
| `refresh` | [Source](../../../../packages/ai/src/model-registry.ts#L157) |
| `checkAuth` | [Source](../../../../packages/ai/src/model-registry.ts#L158) |
| `getAvailable` | [Source](../../../../packages/ai/src/model-registry.ts#L159) |
| `getAvailableOfType` | [Source](../../../../packages/ai/src/model-registry.ts#L160) |
| `getAllAvailable` | [Source](../../../../packages/ai/src/model-registry.ts#L165) |
| `getAuth` | [Source](../../../../packages/ai/src/model-registry.ts#L166) |
| `getAuth` | [Source](../../../../packages/ai/src/model-registry.ts#L167) |
| `login` | [Source](../../../../packages/ai/src/model-registry.ts#L168) |
| `logout` | [Source](../../../../packages/ai/src/model-registry.ts#L169) |
| `stream` | [Source](../../../../packages/ai/src/model-registry.ts#L170) |
| `complete` | [Source](../../../../packages/ai/src/model-registry.ts#L175) |
| `streamSimple` | [Source](../../../../packages/ai/src/model-registry.ts#L180) |
| `completeSimple` | [Source](../../../../packages/ai/src/model-registry.ts#L181) |
| `streamDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L182) |
| `fetchDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L187) |
| `cancelDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L192) |
| `generateImages` | [Source](../../../../packages/ai/src/model-registry.ts#L193) |
| `classify` | [Source](../../../../packages/ai/src/model-registry.ts#L198) |

Referenced declarations: [`AnyModel`](model-types.md#symbol-anymodel), [`Api`](model-types.md#symbol-api), [`AssistantImages`](message-types.md#symbol-assistantimages), [`AssistantMessage`](message-types.md#symbol-assistantmessage), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`AuthCheck`](auth/auth-provider.md#symbol-authcheck), [`AuthInteraction`](auth/auth-provider.md#symbol-authinteraction), [`AuthOperationOptions`](auth/auth-provider.md#symbol-authoperationoptions), [`AuthResolutionOverrides`](auth/resolve.md#symbol-authresolutionoverrides), [`AuthResult`](auth/auth-provider.md#symbol-authresult), [`AuthType`](auth/auth-provider.md#symbol-authtype), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierContext`](message-types.md#symbol-classifiercontext), [`ClassifierModel`](model-types.md#symbol-classifiermodel), [`ClassifierResult`](message-types.md#symbol-classifierresult), [`Context`](message-types.md#symbol-context), [`Credential`](auth/auth-provider.md#symbol-credential), [`DeferredHandle`](message-types.md#symbol-deferredhandle), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`ImagesContext`](message-types.md#symbol-imagescontext), [`LoginOptions`](auth/auth-provider.md#symbol-loginoptions), [`Model`](model-types.md#symbol-model), [`ModelType`](model-types.md#symbol-modeltype), [`ModelTypeMap`](model-types.md#symbol-modeltypemap), [`ModelsApiStreamOptions`](model-registry.md#symbol-modelsapistreamoptions), [`ModelsClassifierOptions`](model-registry.md#symbol-modelsclassifieroptions), [`ModelsDeferredCancelOptions`](model-registry.md#symbol-modelsdeferredcanceloptions), [`ModelsDeferredFetchOptions`](model-registry.md#symbol-modelsdeferredfetchoptions), [`ModelsImagesOptions`](model-registry.md#symbol-modelsimagesoptions), [`ModelsRefreshOptions`](model-registry.md#symbol-modelsrefreshoptions), [`ModelsRefreshResult`](model-registry.md#symbol-modelsrefreshresult), [`ModelsSimpleStreamOptions`](model-registry.md#symbol-modelssimplestreamoptions), [`Provider`](model-registry.md#symbol-provider).

## Symbol `ModelsApiStreamOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L103).

```ts
export type ModelsApiStreamOptions<A extends Api> = ApiStreamOptions<A> & ModelsRequestTransforms;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ApiStreamOptions`](provider-options.md#symbol-apistreamoptions), [`ModelsRequestTransforms`](model-registry.md#symbol-modelsrequesttransforms).

## Symbol `ModelsClassifierOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L108).

```ts
export type ModelsClassifierOptions = ClassifierOptions & ModelsRequestTransforms;
```

Referenced declarations: [`ClassifierOptions`](provider-options.md#symbol-classifieroptions), [`ModelsRequestTransforms`](model-registry.md#symbol-modelsrequesttransforms).

## Symbol `ModelsDeferredCancelOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L106).

```ts
export type ModelsDeferredCancelOptions = DeferredCancelOptions & ModelsRequestTransforms;
```

Referenced declarations: [`DeferredCancelOptions`](provider-options.md#symbol-deferredcanceloptions), [`ModelsRequestTransforms`](model-registry.md#symbol-modelsrequesttransforms).

## Symbol `ModelsDeferredFetchOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L105).

```ts
export type ModelsDeferredFetchOptions = DeferredFetchOptions & ModelsRequestTransforms;
```

Referenced declarations: [`DeferredFetchOptions`](provider-options.md#symbol-deferredfetchoptions), [`ModelsRequestTransforms`](model-registry.md#symbol-modelsrequesttransforms).

## Symbol `ModelsImagesOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L107).

```ts
export type ModelsImagesOptions = ImagesOptions & ModelsRequestTransforms;
```

Referenced declarations: [`ImagesOptions`](provider-options.md#symbol-imagesoptions), [`ModelsRequestTransforms`](model-registry.md#symbol-modelsrequesttransforms).

## Symbol `ModelsPublication`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L77).

```ts
export interface ModelsPublication {
	persist?: ModelsStoreEntry | null;
	update?: () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `persist` | [Source](../../../../packages/ai/src/model-registry.ts#L78) |
| `update` | [Source](../../../../packages/ai/src/model-registry.ts#L79) |

Referenced declarations: [`ModelsStoreEntry`](model-store.md#symbol-modelsstoreentry).

## Symbol `ModelsRefreshOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L90).

```ts
export interface ModelsRefreshOptions {
	allowNetwork?: boolean;
	providers?: readonly string[];
	force?: boolean;
	signal?: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `allowNetwork` | [Source](../../../../packages/ai/src/model-registry.ts#L91) |
| `providers` | [Source](../../../../packages/ai/src/model-registry.ts#L92) |
| `force` | [Source](../../../../packages/ai/src/model-registry.ts#L93) |
| `signal` | [Source](../../../../packages/ai/src/model-registry.ts#L94) |

## Symbol `ModelsRefreshResult`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L96).

```ts
export interface ModelsRefreshResult {
	aborted: boolean;
	errors: ReadonlyMap<string, Error>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `aborted` | [Source](../../../../packages/ai/src/model-registry.ts#L97) |
| `errors` | [Source](../../../../packages/ai/src/model-registry.ts#L98) |

## Symbol `ModelsRequestTransforms`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L100).

```ts
export interface ModelsRequestTransforms {
	transformHeaders?: (headers: ProviderHeaders) => ProviderHeaders | Promise<ProviderHeaders>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `transformHeaders` | [Source](../../../../packages/ai/src/model-registry.ts#L101) |

Referenced declarations: [`ProviderHeaders`](provider-options.md#symbol-providerheaders).

## Symbol `ModelsSimpleStreamOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L104).

```ts
export type ModelsSimpleStreamOptions = SimpleStreamOptions & ModelsRequestTransforms;
```

Referenced declarations: [`ModelsRequestTransforms`](model-registry.md#symbol-modelsrequesttransforms), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions).

## Symbol `MutableModels`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L204).

```ts
export interface MutableModels extends Models {
	setProvider(provider: Provider): void;
	deleteProvider(id: string): void;
	clearProviders(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `setProvider` | [Source](../../../../packages/ai/src/model-registry.ts#L205) |
| `deleteProvider` | [Source](../../../../packages/ai/src/model-registry.ts#L206) |
| `clearProviders` | [Source](../../../../packages/ai/src/model-registry.ts#L207) |

Referenced declarations: [`Models`](model-registry.md#symbol-models), [`Provider`](model-registry.md#symbol-provider).

## Symbol `Provider`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L110).

```ts
export interface Provider<A extends Api = Api> {
	readonly id: string;
	readonly name: string;
	readonly baseUrl?: string;
	readonly headers?: ProviderHeaders;
	readonly auth: ProviderAuth;
	getModels(): readonly Model<A>[];
	getAllModels?(): readonly ProviderModel<A>[];
	refreshModels?(context: RefreshModelsContext): Promise<void>;
	/** Configured catalogs need an auth check, but must not receive or refresh a request credential. */
	readonly refreshModelsAuth?: "credential" | "configured";
	filterModels?(models: readonly Model<A>[], credential: Credential | undefined): readonly Model<A>[];
	filterAllModels?(models: readonly ProviderModel<A>[], credential: Credential | undefined): readonly ProviderModel<A>[];
	stream<T extends A>(model: Model<T>, context: TranscriptContext, options?: ApiStreamOptions<T>): AssistantMessageEventStream;
	streamSimple(model: Model<A>, context: TranscriptContext, options?: SimpleStreamOptions): AssistantMessageEventStream;
	fetchDeferred?(model: Model<A>, handle: DeferredHandle, options?: DeferredFetchOptions): AssistantMessageEventStream;
	cancelDeferred?(model: Model<A>, handle: DeferredHandle, options?: DeferredCancelOptions): Promise<void>;
	generateImages?(model: ImageModel<ImageApi>, context: ImagesContext, options?: ImagesOptions): Promise<AssistantImages>;
	classify?(model: ClassifierModel<ClassifierApi>, context: ClassifierContext, options?: ClassifierOptions): Promise<ClassifierResult>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../packages/ai/src/model-registry.ts#L111) |
| `name` | [Source](../../../../packages/ai/src/model-registry.ts#L112) |
| `baseUrl` | [Source](../../../../packages/ai/src/model-registry.ts#L113) |
| `headers` | [Source](../../../../packages/ai/src/model-registry.ts#L114) |
| `auth` | [Source](../../../../packages/ai/src/model-registry.ts#L115) |
| `getModels` | [Source](../../../../packages/ai/src/model-registry.ts#L116) |
| `getAllModels` | [Source](../../../../packages/ai/src/model-registry.ts#L117) |
| `refreshModels` | [Source](../../../../packages/ai/src/model-registry.ts#L118) |
| `refreshModelsAuth` | [Source](../../../../packages/ai/src/model-registry.ts#L120) |
| `filterModels` | [Source](../../../../packages/ai/src/model-registry.ts#L121) |
| `filterAllModels` | [Source](../../../../packages/ai/src/model-registry.ts#L122) |
| `stream` | [Source](../../../../packages/ai/src/model-registry.ts#L126) |
| `streamSimple` | [Source](../../../../packages/ai/src/model-registry.ts#L131) |
| `fetchDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L136) |
| `cancelDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L137) |
| `generateImages` | [Source](../../../../packages/ai/src/model-registry.ts#L138) |
| `classify` | [Source](../../../../packages/ai/src/model-registry.ts#L143) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ApiStreamOptions`](provider-options.md#symbol-apistreamoptions), [`AssistantImages`](message-types.md#symbol-assistantimages), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierContext`](message-types.md#symbol-classifiercontext), [`ClassifierModel`](model-types.md#symbol-classifiermodel), [`ClassifierOptions`](provider-options.md#symbol-classifieroptions), [`ClassifierResult`](message-types.md#symbol-classifierresult), [`Credential`](auth/auth-provider.md#symbol-credential), [`DeferredCancelOptions`](provider-options.md#symbol-deferredcanceloptions), [`DeferredFetchOptions`](provider-options.md#symbol-deferredfetchoptions), [`DeferredHandle`](message-types.md#symbol-deferredhandle), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`ImagesContext`](message-types.md#symbol-imagescontext), [`ImagesOptions`](provider-options.md#symbol-imagesoptions), [`Model`](model-types.md#symbol-model), [`ProviderAuth`](auth/auth-provider.md#symbol-providerauth), [`ProviderHeaders`](provider-options.md#symbol-providerheaders), [`ProviderModel`](model-registry.md#symbol-providermodel), [`RefreshModelsContext`](model-registry.md#symbol-refreshmodelscontext), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions), [`TranscriptContext`](message-types.md#symbol-transcriptcontext).

## Symbol `ProviderModel`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L109).

```ts
type ProviderModel<A extends Api> = Model<A> | ImageModel<ImageApi> | ClassifierModel<ClassifierApi>;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierModel`](model-types.md#symbol-classifiermodel), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`Model`](model-types.md#symbol-model).

## Symbol `RefreshModelsContext`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L81).

```ts
export interface RefreshModelsContext {
	credential?: Credential;
	stored?: Readonly<ModelsStoreEntry>;
	publish(publication: ModelsPublication): Promise<boolean>;
	allowNetwork: boolean;
	force?: boolean;
	signal: AbortSignal;
	baseUrl?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `credential` | [Source](../../../../packages/ai/src/model-registry.ts#L82) |
| `stored` | [Source](../../../../packages/ai/src/model-registry.ts#L83) |
| `publish` | [Source](../../../../packages/ai/src/model-registry.ts#L84) |
| `allowNetwork` | [Source](../../../../packages/ai/src/model-registry.ts#L85) |
| `force` | [Source](../../../../packages/ai/src/model-registry.ts#L86) |
| `signal` | [Source](../../../../packages/ai/src/model-registry.ts#L87) |
| `baseUrl` | [Source](../../../../packages/ai/src/model-registry.ts#L88) |

Referenced declarations: [`Credential`](auth/auth-provider.md#symbol-credential), [`ModelsPublication`](model-registry.md#symbol-modelspublication), [`ModelsStoreEntry`](model-store.md#symbol-modelsstoreentry).

## Symbol `calculateCost`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L954).

```ts
export declare function calculateCost(model: AnyModel, usage: Usage): Usage["cost"];
```

Referenced declarations: [`AnyModel`](model-types.md#symbol-anymodel), [`Usage`](message-types.md#symbol-usage).

## Symbol `clampThinkingLevel`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L983).

```ts
export declare function clampThinkingLevel<A extends Api>(model: Model<A>, level: ModelThinkingLevel): ModelThinkingLevel;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model), [`ModelThinkingLevel`](providers/model-schema.md#symbol-modelthinkinglevel).

## Symbol `createModels`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L782).

```ts
export declare function createModels(options?: CreateModelsOptions): MutableModels;
```

Referenced declarations: [`CreateModelsOptions`](model-registry.md#symbol-createmodelsoptions), [`MutableModels`](model-registry.md#symbol-mutablemodels).

## Symbol `createProvider`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L808).

```ts
export declare function createProvider<A extends Api = Api>(input: CreateProviderOptions<A>): Provider<A>;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`CreateProviderOptions`](model-registry.md#symbol-createprovideroptions), [`Provider`](model-registry.md#symbol-provider).

## Symbol `getSupportedThinkingLevels`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L975).

```ts
export declare function getSupportedThinkingLevels<A extends Api>(model: Model<A>): ModelThinkingLevel[];
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model), [`ModelThinkingLevel`](providers/model-schema.md#symbol-modelthinkinglevel).

## Symbol `hasApi`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L951).

```ts
export declare function hasApi<A extends Api>(model: AnyModel, api: A): model is Model<A>;
```

Referenced declarations: [`AnyModel`](model-types.md#symbol-anymodel), [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model).

## Symbol `modelsAreEqual`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L995).

```ts
export declare function modelsAreEqual(a: AnyModel | null | undefined, b: AnyModel | null | undefined): boolean;
```

Referenced declarations: [`AnyModel`](model-types.md#symbol-anymodel).
