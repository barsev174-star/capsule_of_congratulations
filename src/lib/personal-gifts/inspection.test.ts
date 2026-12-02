import { afterEach, expect, it, vi } from "vitest";
import { mayInspectGift } from "./inspection";
import { getPostgresPool } from "@/lib/db/postgres";

vi.mock("@/lib/db/postgres", () => ({ getPostgresPool: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it("blocks inspection in production before looking up reviewer privileges", async () => {
  vi.stubEnv("NODE_ENV", "production");
  expect(await mayInspectGift({email:"reviewer@example.test",role:"admin",exp:Date.now()+60_000})).toBe(false);
  expect(getPostgresPool).not.toHaveBeenCalled();
});
