import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";

// Read the verified requester address on stdin to keep it out of shell history and process arguments.
const address = readFileSync(0, "utf8").trim().toLowerCase();
const secret = process.env.PERSONAL_GIFT_TOKEN_SECRET;
if (!secret || !process.env.DATABASE_URL || address.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address)) {
  throw new Error("Provide one verified email on stdin and the production service configuration.");
}
const key = createHmac("sha256", secret).update("recipient-mail:" + address).digest("hex");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query("INSERT INTO personal_gift_email_suppressions(address_key) VALUES($1) ON CONFLICT DO NOTHING", [key]);
  console.log("Recipient invitations blocked.");
} finally {
  await db.end();
}
