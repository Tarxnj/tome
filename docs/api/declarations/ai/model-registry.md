# packages/ai/src/model-registry.ts

[API index](../../README.md)

Source: [`packages/ai/src/model-registry.ts`](../../../../packages/ai/src/model-registry.ts).

## Symbol `CreateModelsOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L220).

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
| `identity` | [Source](../../../../packages/ai/src/model-registry.ts#L221) |
| `credentials` | [Source](../../../../packages/ai/src/model-registry.ts#L222) |
| `modelsStore` | [Source](../../../../packages/ai/src/model-registry.ts#L223) |
| `authContext` | [Source](../../../../packages/ai/src/model-registry.ts#L224) |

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
	/** Default suggestion when a refresh returns a plain list. This never selects a model for the user. */
	recommendedModel?: string;
	/** APIs implemented by a shared chat adapter when its initial catalog is empty. Adapter maps use their keys. */
	chatApis?: readonly A[];
	fetchModels?: (context: RefreshModelsContext) => Promise<readonly ProviderModel<A>[] | ProviderCatalogUpdate<A>>;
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
| `recommendedModel` | [Source](../../../../packages/ai/src/model-registry.ts#L793) |
| `chatApis` | [Source](../../../../packages/ai/src/model-registry.ts#L795) |
| `fetchModels` | [Source](../../../../packages/ai/src/model-registry.ts#L796) |
| `filterModels` | [Source](../../../../packages/ai/src/model-registry.ts#L797) |
| `filterAllModels` | [Source](../../../../packages/ai/src/model-registry.ts#L798) |
| `api` | [Source](../../../../packages/ai/src/model-registry.ts#L802) |
| `images` | [Source](../../../../packages/ai/src/model-registry.ts#L803) |
| `classifiers` | [Source](../../../../packages/ai/src/model-registry.ts#L804) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`Credential`](auth/auth-provider.md#symbol-credential), [`ImageApi`](model-types.md#symbol-imageapi), [`Model`](model-types.md#symbol-model), [`ProviderAuth`](auth/auth-provider.md#symbol-providerauth), [`ProviderCatalogUpdate`](model-registry.md#symbol-providercatalogupdate), [`ProviderClassifier`](provider-options.md#symbol-providerclassifier), [`ProviderHeaders`](provider-options.md#symbol-providerheaders), [`ProviderImages`](provider-options.md#symbol-providerimages), [`ProviderModel`](model-registry.md#symbol-providermodel), [`ProviderStreams`](provider-options.md#symbol-providerstreams), [`RefreshModelsContext`](model-registry.md#symbol-refreshmodelscontext).

## Symbol `Models`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L160).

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
| `getProviders` | [Source](../../../../packages/ai/src/model-registry.ts#L161) |
| `getProvider` | [Source](../../../../packages/ai/src/model-registry.ts#L162) |
| `getModels` | [Source](../../../../packages/ai/src/model-registry.ts#L163) |
| `getModel` | [Source](../../../../packages/ai/src/model-registry.ts#L164) |
| `getModelsOfType` | [Source](../../../../packages/ai/src/model-registry.ts#L165) |
| `getModelOfType` | [Source](../../../../packages/ai/src/model-registry.ts#L166) |
| `getAllModels` | [Source](../../../../packages/ai/src/model-registry.ts#L167) |
| `refresh` | [Source](../../../../packages/ai/src/model-registry.ts#L168) |
| `checkAuth` | [Source](../../../../packages/ai/src/model-registry.ts#L169) |
| `getAvailable` | [Source](../../../../packages/ai/src/model-registry.ts#L170) |
| `getAvailableOfType` | [Source](../../../../packages/ai/src/model-registry.ts#L171) |
| `getAllAvailable` | [Source](../../../../packages/ai/src/model-registry.ts#L176) |
| `getAuth` | [Source](../../../../packages/ai/src/model-registry.ts#L177) |
| `getAuth` | [Source](../../../../packages/ai/src/model-registry.ts#L178) |
| `login` | [Source](../../../../packages/ai/src/model-registry.ts#L179) |
| `logout` | [Source](../../../../packages/ai/src/model-registry.ts#L180) |
| `stream` | [Source](../../../../packages/ai/src/model-registry.ts#L181) |
| `complete` | [Source](../../../../packages/ai/src/model-registry.ts#L186) |
| `streamSimple` | [Source](../../../../packages/ai/src/model-registry.ts#L191) |
| `completeSimple` | [Source](../../../../packages/ai/src/model-registry.ts#L192) |
| `streamDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L193) |
| `fetchDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L198) |
| `cancelDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L203) |
| `generateImages` | [Source](../../../../packages/ai/src/model-registry.ts#L204) |
| `classify` | [Source](../../../../packages/ai/src/model-registry.ts#L209) |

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

[Source declaration](../../../../packages/ai/src/model-registry.ts#L215).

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
| `setProvider` | [Source](../../../../packages/ai/src/model-registry.ts#L216) |
| `deleteProvider` | [Source](../../../../packages/ai/src/model-registry.ts#L217) |
| `clearProviders` | [Source](../../../../packages/ai/src/model-registry.ts#L218) |

Referenced declarations: [`Models`](model-registry.md#symbol-models), [`Provider`](model-registry.md#symbol-provider).

## Symbol `Provider`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L119).

```ts
export interface Provider<A extends Api = Api> {
	readonly id: string;
	readonly name: string;
	readonly baseUrl?: string;
	readonly headers?: ProviderHeaders;
	readonly auth: ProviderAuth;
	/** Optional for hand-authored providers. createProvider always supplies this snapshot. */
	getMetadata?(): ProviderMetadata<A>;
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
| `id` | [Source](../../../../packages/ai/src/model-registry.ts#L120) |
| `name` | [Source](../../../../packages/ai/src/model-registry.ts#L121) |
| `baseUrl` | [Source](../../../../packages/ai/src/model-registry.ts#L122) |
| `headers` | [Source](../../../../packages/ai/src/model-registry.ts#L123) |
| `auth` | [Source](../../../../packages/ai/src/model-registry.ts#L124) |
| `getMetadata` | [Source](../../../../packages/ai/src/model-registry.ts#L126) |
| `getModels` | [Source](../../../../packages/ai/src/model-registry.ts#L127) |
| `getAllModels` | [Source](../../../../packages/ai/src/model-registry.ts#L128) |
| `refreshModels` | [Source](../../../../packages/ai/src/model-registry.ts#L129) |
| `refreshModelsAuth` | [Source](../../../../packages/ai/src/model-registry.ts#L131) |
| `filterModels` | [Source](../../../../packages/ai/src/model-registry.ts#L132) |
| `filterAllModels` | [Source](../../../../packages/ai/src/model-registry.ts#L133) |
| `stream` | [Source](../../../../packages/ai/src/model-registry.ts#L137) |
| `streamSimple` | [Source](../../../../packages/ai/src/model-registry.ts#L142) |
| `fetchDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L147) |
| `cancelDeferred` | [Source](../../../../packages/ai/src/model-registry.ts#L148) |
| `generateImages` | [Source](../../../../packages/ai/src/model-registry.ts#L149) |
| `classify` | [Source](../../../../packages/ai/src/model-registry.ts#L154) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ApiStreamOptions`](provider-options.md#symbol-apistreamoptions), [`AssistantImages`](message-types.md#symbol-assistantimages), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierContext`](message-types.md#symbol-classifiercontext), [`ClassifierModel`](model-types.md#symbol-classifiermodel), [`ClassifierOptions`](provider-options.md#symbol-classifieroptions), [`ClassifierResult`](message-types.md#symbol-classifierresult), [`Credential`](auth/auth-provider.md#symbol-credential), [`DeferredCancelOptions`](provider-options.md#symbol-deferredcanceloptions), [`DeferredFetchOptions`](provider-options.md#symbol-deferredfetchoptions), [`DeferredHandle`](message-types.md#symbol-deferredhandle), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`ImagesContext`](message-types.md#symbol-imagescontext), [`ImagesOptions`](provider-options.md#symbol-imagesoptions), [`Model`](model-types.md#symbol-model), [`ProviderAuth`](auth/auth-provider.md#symbol-providerauth), [`ProviderHeaders`](provider-options.md#symbol-providerheaders), [`ProviderMetadata`](model-registry.md#symbol-providermetadata), [`ProviderModel`](model-registry.md#symbol-providermodel), [`RefreshModelsContext`](model-registry.md#symbol-refreshmodelscontext), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions), [`TranscriptContext`](message-types.md#symbol-transcriptcontext).

## Symbol `ProviderCatalogUpdate`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L781).

```ts
export interface ProviderCatalogUpdate<A extends Api = Api> {
	readonly models: readonly ProviderModel<A>[];
	readonly recommendedModel: string | null;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `models` | [Source](../../../../packages/ai/src/model-registry.ts#L782) |
| `recommendedModel` | [Source](../../../../packages/ai/src/model-registry.ts#L783) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ProviderModel`](model-registry.md#symbol-providermodel).

## Symbol `ProviderMetadata`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L111).

```ts
export interface ProviderMetadata<A extends Api = Api> {
	readonly recommendedModel: string | null;
	readonly apis: {
		readonly chat: readonly A[];
		readonly image: readonly ImageApi[];
		readonly classifier: readonly ClassifierApi[];
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `recommendedModel` | [Source](../../../../packages/ai/src/model-registry.ts#L112) |
| `apis` | [Source](../../../../packages/ai/src/model-registry.ts#L113) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ImageApi`](model-types.md#symbol-imageapi).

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

## Symbol `createModels`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L777).

```ts
export declare function createModels(options?: CreateModelsOptions): MutableModels;
```

Referenced declarations: [`CreateModelsOptions`](model-registry.md#symbol-createmodelsoptions), [`MutableModels`](model-registry.md#symbol-mutablemodels).

## Symbol `createProvider`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L812).

```ts
export declare function createProvider<A extends Api = Api>(input: CreateProviderOptions<A>): Provider<A>;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`CreateProviderOptions`](model-registry.md#symbol-createprovideroptions), [`Provider`](model-registry.md#symbol-provider).

## Symbol `hasApi`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L981).

```ts
export declare function hasApi<A extends Api>(model: AnyModel, api: A): model is Model<A>;
```

Referenced declarations: [`AnyModel`](model-types.md#symbol-anymodel), [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model).

## Symbol `modelsAreEqual`

Kind: function.

[Source declaration](../../../../packages/ai/src/model-registry.ts#L985).

```ts
export declare function modelsAreEqual(a: AnyModel | null | undefined, b: AnyModel | null | undefined): boolean;
```

Referenced declarations: [`AnyModel`](model-types.md#symbol-anymodel).
