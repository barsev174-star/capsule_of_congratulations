import {getPostgresPool,isPostgresConfigured} from "@/lib/db/postgres";
import {getPersonalGiftProduct,listPersonalGiftProducts,type PersonalGiftProduct} from "./registry";
export async function configuredProduct(product:PersonalGiftProduct|undefined) {
  if(!product || !isPostgresConfigured()) return product;
  const {rows:[row]}=await getPostgresPool().query("SELECT * FROM gift_product_settings WHERE product_type=$1",[product.type]);
  return row?{...product,priceKopecks:Number(row.price_kopecks),settings:{
    catalog:Boolean(row.catalog),demo:Boolean(row.demo),creation:Boolean(row.creation),checkout:Boolean(row.checkout),months:Number(row.retention_months)
  }}:product;
}
export const configuredBySlug=(slug:string)=>configuredProduct(getPersonalGiftProduct(slug));
export async function configuredCatalog() {
  const products=await Promise.all(listPersonalGiftProducts().map(configuredProduct));
  return products.filter((p):p is PersonalGiftProduct=>Boolean(p && p.settings?.catalog!==false));
}
