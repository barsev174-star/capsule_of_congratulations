export const toys: readonly string[];
type LetterContent = { body: string };

export function letterReadiness(draft: {
  notes: readonly LetterContent[];
  main: (LetterContent & { enabled: boolean }) | null;
}): { filled: number; hasMain: boolean; ready: boolean };
