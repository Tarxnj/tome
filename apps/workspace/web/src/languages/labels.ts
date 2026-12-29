import type { createLabels } from "@tome/kit/messages";
import type { TextDirection } from "@tome/kit/web";
/** English text doubles as the stable key in every device catalog. */
export type Phrase = keyof typeof import("./fr.js").default;
export type Phrases = Readonly<Record<Phrase, string>>;
export type Label = Exclude<Phrase, `${string}{${string}`>;

/** The labels and formatting locale used outside the component tree. */
export interface DisplayLanguage {
	locale: string;
	direction?: TextDirection;
	t: ReturnType<typeof createLabels<Phrase>>;
}
