export { toys } from "../../../gift-runtime/snow-globe/v1/draft-letters.js";
import { letterReadiness } from "../../../gift-runtime/snow-globe/v1/draft-letters.js";

type Letter = { toy: number; title: string; body: string };
type SnowGlobeDraft = {
  recipient: string;
  sender: string;
  title: string;
  theme: "dawn" | "evening";
  notes: Letter[];
  main: { enabled: boolean; title: string; body: string } | null;
};

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, maxLength: number): value is string =>
  typeof value === "string" && Array.from(value).length <= maxLength;

const isLetter = (value: unknown): value is Letter =>
  record(value) && typeof value.toy === "number" && Number.isInteger(value.toy)
  && value.toy >= 1 && value.toy <= 7 && text(value.title, 50) && text(value.body, 500);

export function isSnowGlobeDraft(value: unknown): value is SnowGlobeDraft {
  if (!record(value) || !text(value.recipient, 50) || !text(value.sender, 50) || !text(value.title, 50)) return false;
  if (value.theme !== "dawn" && value.theme !== "evening") return false;
  if (!Array.isArray(value.notes) || value.notes.length > 7 || !value.notes.every(isLetter)) return false;
  if (new Set(value.notes.map((note) => note.toy)).size !== value.notes.length) return false;
  return value.main === null || (record(value.main) && typeof value.main.enabled === "boolean"
    && text(value.main.title, 50) && text(value.main.body, 2500));
}

export function isSnowGlobeReady(value: unknown) {
  return isSnowGlobeDraft(value) && Boolean(value.recipient.trim() && value.sender.trim() && value.title.trim())
    && letterReadiness(value).ready;
}
