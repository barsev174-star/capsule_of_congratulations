const apiOrigin = "https://api-metrika.yandex.net";
const timeoutMs = 8_000;

export type MetrikaGoal = "card_created" | "card_first_participant" | "card_activated" | "card_paid"
  | "gift_demo_opened" | "gift_created" | "gift_started" | "gift_ready"
  | "gift_previewed" | "gift_checkout_started" | "gift_paid";
type Conversion = {
  goal: MetrikaGoal;
  at: Date;
  yclid: string | null;
  clientId: string | null;
  amountKopecks?: number;
  currency?: string;
};

const uploadStatuses = ["PREPARED", "UPLOADED", "EXPORTED", "MATCHED", "PROCESSED", "LINKAGE_FAILURE"] as const;
type UploadStatus = (typeof uploadStatuses)[number];

type Uploading = {
  id: string;
  status?: UploadStatus;
  sourceQuantity?: number;
  lineQuantity?: number;
};

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

function parseUploading(value: unknown): Uploading | undefined {
  const body = record(value);
  const id = typeof body?.id === "string" || count(body?.id) !== undefined ? String(body?.id) : "";
  if (!/^[1-9][0-9]{0,19}$/.test(id)) return;
  const status = uploadStatuses.find((value) => value === body?.status);
  return { id, status, sourceQuantity: count(body?.source_quantity), lineQuantity: count(body?.line_quantity) };
}

export function buildMetrikaCsv(conversion: Conversion) {
  const { yclid, clientId, goal, at, amountKopecks, currency } = conversion;
  const id = yclid ?? clientId;
  if (!id || !/^[1-9][0-9]{0,24}$/.test(id)) throw new Error("Missing conversion identifier");
  const header = `${yclid ? "Yclid" : "ClientId"},Target,DateTime`;
  const row = `${id},${goal},${Math.floor(at.getTime() / 1_000)}`;
  if (goal !== "card_paid" && goal !== "gift_paid") return `${header}\n${row}\n`;
  if (!Number.isSafeInteger(amountKopecks) || !amountKopecks || amountKopecks < 0 || currency !== "RUB") {
    throw new Error("Invalid confirmed amount");
  }
  const rubles = (amountKopecks / 100).toFixed(2);
  return `${header},Price,Currency\n${row},${rubles},${currency}\n`;
}

export const metrikaUploadComment = (id: string) => `Slovesto${id.replaceAll("-", "")}`;

export class MetrikaApi {
  constructor(private readonly token: string, private readonly fetcher: typeof fetch = fetch) {}

  private request(counter: string, path: string, options?: RequestInit) {
    return this.fetcher(`${apiOrigin}/management/v1/counter/${counter}/offline_conversions/${path}`, {
      ...options, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `OAuth ${this.token}` }
    });
  }

  async submit(counter: string, comment: string, csv: string) {
    const form = new FormData();
    form.set("file", new Blob([csv], { type: "text/csv" }), "conversion.csv");
    const response = await this.request(counter, `upload?${new URLSearchParams({ comment })}`, { method: "POST", body: form });
    if (!response.ok) return { httpStatus: response.status };
    const body: unknown = await response.json();
    return { uploading: parseUploading(record(body)?.uploading) };
  }

  async getUpload(counter: string, id: string) {
    const response = await this.request(counter, `uploading/${id}`);
    if (!response.ok) throw new Error("Metrika upload status unavailable");
    const body: unknown = await response.json();
    const uploading = parseUploading(record(body)?.uploading);
    if (uploading?.id !== id) throw new Error("Metrika upload status invalid");
    return uploading;
  }

  async findUpload(counter: string, comment: string) {
    // A bounded search is enough for automatic recovery of recent uploads. Absence is inconclusive.
    const limit = 100;
    for (let offset = 0; offset < 500; offset += limit) {
      const response = await this.request(counter, `uploadings?${new URLSearchParams({
        limit: String(limit), offset: String(offset), type: "BASIC"
      })}`);
      if (!response.ok) throw new Error("Metrika upload list unavailable");
      const body: unknown = await response.json();
      const uploads = record(body)?.uploadings;
      if (!Array.isArray(uploads)) throw new Error("Metrika upload list invalid");
      const matches = uploads.filter((upload: unknown) => record(upload)?.comment === comment);
      if (matches.length > 1) throw new Error("Metrika upload comment is not unique");
      if (matches.length === 1) return parseUploading(matches[0]);
      if (uploads.length < limit) return;
    }
  }
}
