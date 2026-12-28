import type { createLabels } from "@tome/spine/messages";

export type Phrases = typeof import("./fr.js").default;
export type Phrase = keyof Phrases;
export type Label = Exclude<Phrase, `${string}{${string}`>;

/** The labels and locale used by formatters outside the component tree. */
export interface DisplayLanguage {
	locale: "en" | "fr";
	t: ReturnType<typeof createLabels<Phrase>>;
}
