import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getAdminSession } from "@/lib/admin/session";
import { getAdminAuthEnv, type AdminSession } from "@/lib/admin/auth";
import { getPostgresPool } from "@/lib/db/postgres";
import { giftUuidPattern } from "./repository";

export async function mayInspectGift(session:AdminSession|null,id?:string) {
  if(session?.role!=="admin") return false;
  if (process.env.NODE_ENV === "production") {
    if (!id || !giftUuidPattern.test(id)) return false;
    return Boolean((await getPostgresPool().query(
      `SELECT 1 FROM personal_gift_review_permissions r JOIN personal_gifts g ON g.id=r.gift_id
       WHERE r.gift_id=$1 AND r.admin_email=$2 AND r.expires_at>now() AND (g.is_test OR $3)`,
      [id,session.email.toLowerCase(),process.env.SLOVESTO_GIFT_SUPPORT_REVIEW === "1"]
    )).rowCount);
  }
  return Boolean((await getPostgresPool().query("SELECT 1 FROM gift_content_reviewers WHERE admin_email=$1",[session.email.toLowerCase()])).rowCount);
}
const signature=(session:AdminSession,id:string,expires:number)=>createHmac("sha256",getAdminAuthEnv().sessionSecret)
  .update(JSON.stringify(["gift-inspection",session.email,session.exp,id,expires])).digest("hex");
export async function beginInspection(session:AdminSession,id:string) {
  const expires=Date.now()+10*60_000;
  (await cookies()).set("slv_gift_inspection",expires+"."+signature(session,id,expires), {
    path:"/admin/personal-gifts/"+id,httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict",maxAge:600
  });
}
export async function inspectGift(id:string) {
  const session=await getAdminSession();
  if(!giftUuidPattern.test(id) || !session || !await mayInspectGift(session,id)) return null;
  const [stamp,mac]=( (await cookies()).get("slv_gift_inspection")?.value ?? "").split(".");
  if(!/^\d{13}$/.test(stamp) || Number(stamp)<=Date.now() || !/^[0-9a-f]{64}$/.test(mac ?? "")) return null;
  if(!timingSafeEqual(Buffer.from(mac,"hex"),Buffer.from(signature(session,id,Number(stamp)),"hex"))) return null;
  const {rows:[row]}=await getPostgresPool().query(`SELECT g.product_type,g.template_version,g.id,g.readiness,
    CASE WHEN p.id IS NULL THEN g.draft ELSE p.draft END AS draft,
    CASE WHEN p.id IS NULL THEN g.photo_id ELSE p.photo_id END AS photo_id,
    CASE WHEN p.id IS NULL THEN g.photo_crop ELSE p.photo_crop END AS crop
    FROM personal_gifts g LEFT JOIN personal_gift_publications p ON p.gift_id=g.id AND p.kind<>'TEST'
    WHERE g.id=$1 AND g.expires_at>now() AND (g.publication_status='DRAFT' OR p.id IS NOT NULL)`,[id]);
  return row ?? null;
}
