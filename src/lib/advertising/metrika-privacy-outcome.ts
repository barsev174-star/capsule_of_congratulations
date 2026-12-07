export const metrikaPrivacyOutcomes = [
  "allowed", "page_context", "page_fragment", "page_query",
  "entry_context", "entry_fragment", "entry_query", "referrer"
] as const;

export type MetrikaPrivacyOutcome = (typeof metrikaPrivacyOutcomes)[number];
export const isMetrikaPrivacyOutcome = (value: string): value is MetrikaPrivacyOutcome =>
  metrikaPrivacyOutcomes.some((outcome) => outcome === value);
