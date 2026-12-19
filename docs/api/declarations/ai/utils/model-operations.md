# packages/ai/src/utils/model-operations.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/model-operations.ts`](../../../../../packages/ai/src/utils/model-operations.ts).

## Symbol `assertChatModel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/model-operations.ts#L23).

```ts
export declare function assertChatModel(model: AnyModel): asserts model is Model<Api>;
```

Referenced declarations: [`AnyModel`](../model-types.md#symbol-anymodel), [`Api`](../model-types.md#symbol-api), [`Model`](../model-types.md#symbol-model).

## Symbol `assertClassifierInputSupported`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/model-operations.ts#L35).

```ts
export declare function assertClassifierInputSupported(model: ClassifierModel<ClassifierApi>, context: ClassifierContext): void;
```

Referenced declarations: [`ClassifierApi`](../model-types.md#symbol-classifierapi), [`ClassifierContext`](../message-types.md#symbol-classifiercontext), [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `assertClassifierModel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/model-operations.ts#L31).

```ts
export declare function assertClassifierModel(model: AnyModel): asserts model is ClassifierModel<ClassifierApi>;
```

Referenced declarations: [`AnyModel`](../model-types.md#symbol-anymodel), [`ClassifierApi`](../model-types.md#symbol-classifierapi), [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `assertImageModel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/model-operations.ts#L27).

```ts
export declare function assertImageModel(model: AnyModel): asserts model is ImageModel<ImageApi>;
```

Referenced declarations: [`AnyModel`](../model-types.md#symbol-anymodel), [`ImageApi`](../model-types.md#symbol-imageapi), [`ImageModel`](../model-types.md#symbol-imagemodel).

## Symbol `classifierErrorResult`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/model-operations.ts#L58).

```ts
export declare function classifierErrorResult(model: ClassifierModel<ClassifierApi>, error: unknown, aborted?: boolean): ClassifierResult;
```

Referenced declarations: [`ClassifierApi`](../model-types.md#symbol-classifierapi), [`ClassifierModel`](../model-types.md#symbol-classifiermodel), [`ClassifierResult`](../message-types.md#symbol-classifierresult).

## Symbol `getModelType`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/model-operations.ts#L17).

```ts
export declare function getModelType(model: AnyModel): ModelType;
```

Referenced declarations: [`AnyModel`](../model-types.md#symbol-anymodel), [`ModelType`](../model-types.md#symbol-modeltype).

## Symbol `imageErrorResult`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/model-operations.ts#L54).

```ts
export declare function imageErrorResult(model: ImageModel<ImageApi>, error: unknown, aborted?: boolean): AssistantImages;
```

Referenced declarations: [`AssistantImages`](../message-types.md#symbol-assistantimages), [`ImageApi`](../model-types.md#symbol-imageapi), [`ImageModel`](../model-types.md#symbol-imagemodel).

## Symbol `isModelType`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/model-operations.ts#L20).

```ts
export declare function isModelType<T extends ModelType>(model: AnyModel, type: T): model is ModelTypeMap[T];
```

Referenced declarations: [`AnyModel`](../model-types.md#symbol-anymodel), [`ModelType`](../model-types.md#symbol-modeltype), [`ModelTypeMap`](../model-types.md#symbol-modeltypemap).
