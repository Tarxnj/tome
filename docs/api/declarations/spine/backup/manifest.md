# packages/spine/src/backup/manifest.ts

[API index](../../../README.md)

Source: [`packages/spine/src/backup/manifest.ts`](../../../../../packages/spine/src/backup/manifest.ts).

## Symbol `ReplicaManifest`

Kind: type.

[Source declaration](../../../../../packages/spine/src/backup/manifest.ts#L19).

```ts
export type ReplicaManifest = Static<typeof indexSchema>;
```

Referenced declarations: [`indexSchema`](manifest.md#symbol-indexschema).

## Symbol `indexSchema`

Kind: value.

[Source declaration](../../../../../packages/spine/src/backup/manifest.ts#L11).

```ts
declare const indexSchema: Type.TObject<{
	version: Type.TLiteral<1>;
	writer: Type.TString;
	origin: Type.TString;
	revision: Type.TInteger;
	createdAt: Type.TInteger;
	files: Type.TArray<Type.TObject<{
		path: Type.TString;
		mode: Type.TInteger;
		directory: Type.TBoolean;
		chunks: Type.TArray<Type.TString>;
	}>>;
}>;
```
