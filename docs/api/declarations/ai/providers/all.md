# packages/ai/src/providers/all.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/all.ts`](../../../../../packages/ai/src/providers/all.ts).

## Symbol `ApiOf`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L9).

```ts
type ApiOf<M> = M extends {
	api: infer A extends string;
} ? A : never;
```

## Symbol `BuiltinProvider`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L8).

```ts
export type BuiltinProvider = keyof typeof MODELS;
```

Referenced declarations: [`MODELS`](../models.generated.md#symbol-models).

## Symbol `ChatId`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L10).

```ts
type ChatId<P extends BuiltinProvider> = keyof (typeof MODELS)[P];
```

Referenced declarations: [`BuiltinProvider`](all.md#symbol-builtinprovider), [`MODELS`](../models.generated.md#symbol-models).

## Symbol `ClassifierId`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L12).

```ts
type ClassifierId<P extends BuiltinProvider> = keyof (typeof CLASSIFIER_MODELS)[P];
```

Referenced declarations: [`BuiltinProvider`](all.md#symbol-builtinprovider), [`CLASSIFIER_MODELS`](../models.generated.md#symbol-classifier_models).

## Symbol `ImageId`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L11).

```ts
type ImageId<P extends BuiltinProvider> = keyof (typeof IMAGE_MODELS)[P];
```

Referenced declarations: [`BuiltinProvider`](all.md#symbol-builtinprovider), [`IMAGE_MODELS`](../models.generated.md#symbol-image_models).

## Symbol `builtinModels`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L63).

```ts
export declare function builtinModels(options?: CreateModelsOptions): MutableModels;
```

Referenced declarations: [`CreateModelsOptions`](../model-registry.md#symbol-createmodelsoptions), [`MutableModels`](../model-registry.md#symbol-mutablemodels).

## Symbol `getAllBuiltinModels`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L56).

```ts
export declare function getAllBuiltinModels<P extends BuiltinProvider>(provider: P): AnyModel[];
```

Referenced declarations: [`AnyModel`](../model-types.md#symbol-anymodel), [`BuiltinProvider`](all.md#symbol-builtinprovider).

## Symbol `getBuiltinClassifierModel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L30).

```ts
export declare function getBuiltinClassifierModel<P extends BuiltinProvider, I extends ClassifierId<P>>(provider: P, id: I): ClassifierModel<ApiOf<(typeof CLASSIFIER_MODELS)[P][I]>>;
```

Referenced declarations: [`ApiOf`](all.md#symbol-apiof), [`BuiltinProvider`](all.md#symbol-builtinprovider), [`CLASSIFIER_MODELS`](../models.generated.md#symbol-classifier_models), [`ClassifierId`](all.md#symbol-classifierid), [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `getBuiltinClassifierModels`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L49).

```ts
export declare function getBuiltinClassifierModels<P extends BuiltinProvider>(provider: P): ClassifierModel<ApiOf<(typeof CLASSIFIER_MODELS)[P][ClassifierId<P>]>>[];
```

Referenced declarations: [`ApiOf`](all.md#symbol-apiof), [`BuiltinProvider`](all.md#symbol-builtinprovider), [`CLASSIFIER_MODELS`](../models.generated.md#symbol-classifier_models), [`ClassifierId`](all.md#symbol-classifierid), [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `getBuiltinImageModel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L24).

```ts
export declare function getBuiltinImageModel<P extends BuiltinProvider, I extends ImageId<P>>(provider: P, id: I): ImageModel<ApiOf<(typeof IMAGE_MODELS)[P][I]>>;
```

Referenced declarations: [`ApiOf`](all.md#symbol-apiof), [`BuiltinProvider`](all.md#symbol-builtinprovider), [`IMAGE_MODELS`](../models.generated.md#symbol-image_models), [`ImageId`](all.md#symbol-imageid), [`ImageModel`](../model-types.md#symbol-imagemodel).

## Symbol `getBuiltinImageModels`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L44).

```ts
export declare function getBuiltinImageModels<P extends BuiltinProvider>(provider: P): ImageModel<ApiOf<(typeof IMAGE_MODELS)[P][ImageId<P>]>>[];
```

Referenced declarations: [`ApiOf`](all.md#symbol-apiof), [`BuiltinProvider`](all.md#symbol-builtinprovider), [`IMAGE_MODELS`](../models.generated.md#symbol-image_models), [`ImageId`](all.md#symbol-imageid), [`ImageModel`](../model-types.md#symbol-imagemodel).

## Symbol `getBuiltinModel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L18).

```ts
export declare function getBuiltinModel<P extends BuiltinProvider, I extends ChatId<P>>(provider: P, id: I): Model<ApiOf<(typeof MODELS)[P][I]>>;
```

Referenced declarations: [`ApiOf`](all.md#symbol-apiof), [`BuiltinProvider`](all.md#symbol-builtinprovider), [`ChatId`](all.md#symbol-chatid), [`MODELS`](../models.generated.md#symbol-models), [`Model`](../model-types.md#symbol-model).

## Symbol `getBuiltinModelDataGeneratedAt`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L59).

```ts
export declare function getBuiltinModelDataGeneratedAt(): number | undefined;
```

## Symbol `getBuiltinModels`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L39).

```ts
export declare function getBuiltinModels<P extends BuiltinProvider>(provider: P): Model<ApiOf<(typeof MODELS)[P][ChatId<P>]>>[];
```

Referenced declarations: [`ApiOf`](all.md#symbol-apiof), [`BuiltinProvider`](all.md#symbol-builtinprovider), [`ChatId`](all.md#symbol-chatid), [`MODELS`](../models.generated.md#symbol-models), [`Model`](../model-types.md#symbol-model).

## Symbol `getBuiltinProviders`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/all.ts#L36).

```ts
export declare function getBuiltinProviders(): BuiltinProvider[];
```

Referenced declarations: [`BuiltinProvider`](all.md#symbol-builtinprovider).
