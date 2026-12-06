import { beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/lib/db/postgres", () => ({ getPostgresPool: () => ({ query }) }));

import { getCardDraftById, getCardDraftByLegacyManageToken } from "./repository-postgres";

describe("card identifier lookups", () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [] });
  });

  it("does not pass a non-UUID management identifier to a UUID lookup", async () => {
    await expect(getCardDraftById("qa-invalid-format")).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it("still queries UUID card IDs and text-only legacy tokens", async () => {
    const uuid = "00000000-0000-4000-8000-000000000001";
    await getCardDraftById(uuid);
    expect(query).toHaveBeenLastCalledWith(expect.stringMatching(/WHERE id = \$1/), [uuid]);
    await getCardDraftByLegacyManageToken("legacy-fixture");
    expect(query).toHaveBeenLastCalledWith(expect.stringMatching(/WHERE manage_token = \$1/), ["legacy-fixture"]);
  });
});
