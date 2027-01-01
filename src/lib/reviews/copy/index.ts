import { sk } from "./sk";

export { counted, filled, type Forms } from "./text";

export type ReviewsCopy = typeof sk;

/** Only languages somebody has written and checked. A market without its texts stays off. */
const COPY: Readonly<Record<string, ReviewsCopy>> = { "sk-SK": sk };

export const reviewsCopy = (locale: string): ReviewsCopy | null => COPY[locale] ?? null;
