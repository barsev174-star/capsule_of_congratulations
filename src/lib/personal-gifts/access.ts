import { recordAdminAction } from "@/lib/admin/audit";
import { giftUuidPattern, hashGiftSecret, recipientCapability, withPersonalGiftTransaction } from "./repository";

export const freeReasons = {
  promotion: "Реклама и продвижение", invitation: "Личное приглашение",
  compensation: "Компенсация клиенту", testing: "Тестирование", other: "Другая причина"
} as const;
export const giftOperations = {
  grant: "Предоставить бесплатный доступ", revoke: "Отозвать доступ", restore: "Восстановить доступ",
  extend: "Продлить хранение на 12 месяцев", rotate: "Заменить ссылку получателя",
  markTest: "Исключить из коммерческой аналитики",
  note: "Добавить внутреннюю заметку", delete: "Удалить подарок"
} as const;

export async function administerGift(id:string, operation:keyof typeof giftOperations, email:string, comment:string, reason:string) {
  if (!giftUuidPattern.test(id) || !Object.hasOwn(giftOperations,operation) || !comment.trim() || comment.length>240) return false;
  if (operation==="grant" && !Object.hasOwn(freeReasons,reason)) return false;
  return withPersonalGiftTransaction(async client=>{
    const {rows:[gift]}=await client.query("SELECT *, expires_at>now() AS current FROM personal_gifts WHERE id=$1 FOR UPDATE",[id]);
    if (!gift) return false;
    const entitled=gift.free_granted_at || gift.payment_status==="PAID";
    let success=false;
    if (operation==="grant" && gift.current && (gift.access_revoked_at || !entitled)) {
      await client.query(`UPDATE personal_gifts SET free_granted_at=now(),access_revoked_at=NULL,
        expires_at=greatest(expires_at,now()+make_interval(months=>retention_months)),is_test=is_test OR $2 WHERE id=$1`,[id,reason==="testing"]);
      success=true;
    } else if (operation==="revoke" && entitled && !gift.access_revoked_at) {
      await client.query("UPDATE personal_gifts SET access_revoked_at=now() WHERE id=$1",[id]);
      success=true;
    } else if (operation==="restore" && gift.current && entitled && gift.access_revoked_at) {
      await client.query("UPDATE personal_gifts SET access_revoked_at=NULL WHERE id=$1",[id]);
      success=true;
    } else if (operation==="extend" && entitled && gift.current) {
      await client.query("UPDATE personal_gifts SET expires_at=expires_at+interval '12 months' WHERE id=$1",[id]);
      success=true;
    } else if (operation==="rotate" && entitled && gift.current && !gift.access_revoked_at) {
      const {rows:[pub]}=await client.query("UPDATE personal_gift_publications SET link_version=link_version+1 WHERE gift_id=$1 AND kind<>'TEST' RETURNING id,link_version",[id]);
      if(pub) success=Boolean((await client.query("UPDATE personal_gift_tokens SET token_hash=$1 WHERE publication_id=$2 AND purpose='recipient'",[hashGiftSecret(recipientCapability(pub)),pub.id])).rowCount);
    } else if(operation==="delete") {
      await client.query("DELETE FROM personal_gifts WHERE id=$1",[id]);
      success=true;
    } else if(operation==="markTest") {
      await client.query("UPDATE personal_gifts SET analytics_test_at=COALESCE(analytics_test_at,now()) WHERE id=$1",[id]);
      success=true;
    } else if(operation==="note") success=true;
    if(success && (operation==="extend" || operation==="grant"))
      await client.query("UPDATE personal_gift_publications p SET expires_at=g.expires_at FROM personal_gifts g WHERE p.gift_id=g.id AND g.id=$1 AND p.kind<>'TEST'",[id]);
    await recordAdminAction({email,action:"gift."+operation,objectType:"personal_gift",objectId:id,
      reason:operation==="grant" ? freeReasons[reason as keyof typeof freeReasons]+" · "+comment : comment,
      result:success?"succeeded":"failed"},client);
    return success;
  });
}
