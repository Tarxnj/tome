# packages/kit/src/auth/sign-in-attempts.ts

[API index](../../../README.md)

Source: [`packages/kit/src/auth/sign-in-attempts.ts`](../../../../../packages/kit/src/auth/sign-in-attempts.ts).

## Symbol `SignInAttempts`

Kind: class.

[Source declaration](../../../../../packages/kit/src/auth/sign-in-attempts.ts#L16).

```ts
export declare class SignInAttempts<T extends object> {
	start(id: string, prepare: (state: string, signal: AbortSignal) => Promise<T>): Promise<{
		state: string;
		details: Awaited<T>;
	}>;
	redeem<R>(state: string, exchange: (details: T, signal: AbortSignal) => Promise<R>): Promise<R>;
	cancel(id: string): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `start` | [Source](../../../../../packages/kit/src/auth/sign-in-attempts.ts#L20) |
| `redeem` | [Source](../../../../../packages/kit/src/auth/sign-in-attempts.ts#L46) |
| `cancel` | [Source](../../../../../packages/kit/src/auth/sign-in-attempts.ts#L82) |
| `close` | [Source](../../../../../packages/kit/src/auth/sign-in-attempts.ts#L86) |
