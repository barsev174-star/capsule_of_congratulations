import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";

const origin = process.env.SLOVESTO_TEST_ORIGIN ?? "http://127.0.0.1:4368";
assert(["127.0.0.1","localhost"].includes(new URL(origin).hostname),"Use the isolated local gift server.");
const product = "/podarki/snezhnyy-shar";
const api = "/api/personal-gifts/snezhnyy-shar/server";
const password = process.env.SLOVESTO_LOCAL_TEST_RESULT_PASSWORD;
const paid = Boolean(password);
const out = paid ? "outputs/personal-gifts-11-1" : "outputs/personal-gifts-10-3";
const recordVideo = process.env.SLOVESTO_RECORD_FLOW === "1" ? { dir: out + "/video", size: { width: 900, height: 900 } } : undefined;
await mkdir(out, { recursive: true });
const browser = await chromium.launch({channel:"chrome",args:["--no-proxy-server","--use-angle=d3d11","--disable-software-rasterizer"]});
const log = (event) => console.log(event);
const proof = {};
const headers = (token) => ({Authorization:"Bearer "+token,Origin:origin});
const hiddenDevTools = (page) => page.addStyleTag({content:"nextjs-portal{display:none!important}"});
const saved = async (frame) => frame.locator("#saveStatus[data-state=saved]").waitFor({state:"attached"});
const fram = (page) => page.frameLocator("iframe");
try {
  let buyer = await browser.newContext({viewport:{width:1440,height:1000},recordVideo});
  let page = await buyer.newPage();
  page.on("pageerror",error=>console.error("Page error:",error.message));
  await page.goto(origin+"/");
  assert.match(await page.locator("h1").innerText(),/Соберите открытку/);
  await hiddenDevTools(page);
  await page.locator("header").first().screenshot({path:out+"/navigation-desktop.png"});
  await page.locator("#personal-gifts").scrollIntoViewIfNeeded();
  await hiddenDevTools(page);
  await page.locator("#personal-gifts").screenshot({path:out+"/home-seasonal-desktop.png"});
  await page.locator("#personal-gifts").getByRole("link",{name:"Все личные подарки"}).click();
  await page.waitForURL(origin+"/podarki");
  await hiddenDevTools(page);
  await page.screenshot({path:out+"/catalog-desktop.png",fullPage:true});
  await page.getByRole("link",{name:/О подарке «Снежный шар»/}).click();
  await page.getByRole("link",{name:"Создать подарок бесплатно"}).first().click();
  await page.waitForURL("**/p/edit/*",{timeout:30000});
  let editor = fram(page);
  await saved(editor);
  const edit = page.url();
  const token = new URL(edit).pathname.split("/").at(-1);
  log("Created draft");
  for (const [id,value] of [["recipient","Для Маши"],["sender","От Андрея"],["title","Тепло этой зимы"]]) {
    await editor.locator("#"+id).fill(value);
  }
  await editor.locator("#pickPhoto").setInputFiles("public/examples/team-editorial/team-evening.jpg");
  await editor.locator("#cropDialog[open]").waitFor();
  assert.equal(await editor.locator("#photoConsent").isChecked(),false);
  assert.equal(await editor.locator("#applyCrop").isDisabled(),true);
  await editor.locator("#photoConsent").check();
  await editor.locator("#applyCrop").click();
  await saved(editor);
  await hiddenDevTools(page);
  await page.screenshot({path:out+"/editor-desktop.png"});
  await editor.locator('.sections [data-section-button="messages"]').click();
  for(let i=0;i<3;i++){
    const section = editor.locator('[data-note="toggle"]').nth(i);
    if(await section.getAttribute("aria-expanded")!=="true") await section.click();
    await editor.locator('[data-note="body"]').nth(i).fill(["До встречи у ёлки.","Спасибо за этот год.","Лови снежинку."][i]);
  }
  await saved(editor);
  await editor.locator('.sections [data-section-button="preview"]').click();
  const editorScene = editor.frameLocator(".scene-mount iframe");
  await editorScene.locator('#stage[data-gift-state="ready"]').waitFor({timeout:45000});
  await editor.locator("#startRun").waitFor({state:"visible"});
  await saved(editor);
  const initial = await (await buyer.request.get(origin+api,{headers:headers(token)})).json();
  assert(initial.ready && initial.photo && initial.manage);
  const manage = origin+"/p/manage/"+initial.manage;
  log("Edited, uploaded with consent and opened preview");
  const browserProfile = await buyer.storageState();
  await buyer.close();
  buyer = await browser.newContext({storageState:browserProfile,viewport:{width:1440,height:1000},recordVideo});
  page = await buyer.newPage();
  await page.goto(edit);
  editor = fram(page);
  await saved(editor);
  assert.equal(await editor.locator("#title").inputValue(),"Тепло этой зимы");

  const creationKey = randomUUID();
  const independent = await buyer.request.post(origin+api, {headers:{Origin:origin},data:{creationKey}});
  assert.equal(independent.status(),201);
  const separate = await independent.json();
  assert.notEqual(separate.id,initial.id);
  const retried = await buyer.request.post(origin+api,{headers:{Origin:origin},data:{creationKey}});
  assert.equal((await retried.json()).id,separate.id);

  const reopened = await (await buyer.request.get(origin+api,{headers:headers(token)})).json();
  const change = {revision:reopened.revision,mutation:randomUUID(),draft:{...reopened.draft,title:"Тепло этой зимы"},photo:reopened.photo};
  const ack = await buyer.request.put(origin+api,{data:change,headers:headers(token)});
  assert.equal(ack.status(),200);
  assert.equal((await buyer.request.put(origin+api,{data:change,headers:headers(token)})).status(),200);
  assert.equal((await buyer.request.put(origin+api,{data:{...change,mutation:randomUUID()},headers:headers(token)})).status(),409);

  await page.reload();
  await saved(editor);
  await editor.locator('.sections [data-section-button="design"]').click();
  await saved(editor);
  await buyer.setOffline(true);
  await editor.locator("#title").fill("Тепло зимы");
  await editor.getByText(/Изменения в браузере/).waitFor();
  await buyer.setOffline(false);
  await saved(editor);
  assert.equal((await (await buyer.request.get(origin+api,{headers:headers(token)})).json()).draft.title,"Тепло зимы");
  log("Verified offline save, idempotency and stale revision");

  const beforeEmail = await browser.newContext();
  assert.equal((await beforeEmail.request.get(edit)).status(),404);
  assert.equal((await beforeEmail.request.get(manage)).status(),404);
  assert.equal((await beforeEmail.request.get(origin+api,{headers:headers(token)})).status(),404);
  assert.equal((await beforeEmail.request.get(origin+api+"?photo=1",{headers:headers(token)})).status(),404);
  assert.equal((await beforeEmail.request.put(origin+api,{data:change,headers:headers(token)})).status(),404);
  assert.equal((await beforeEmail.request.get(origin+api+"?photo=1")).status(),404);
  assert.equal((await beforeEmail.request.get(origin+api+"?photo=1",{headers:headers(separate.edit)})).status(),404);
  assert.equal((await beforeEmail.request.get(origin+api,{headers:headers(initial.manage)})).status(),404);
  await beforeEmail.close();

  await page.goto(manage);
  const email = "review-10-3-"+Date.now()+"@example.test";
  await page.getByRole("textbox",{name:"Email для восстановления доступа"}).fill(email);
  await page.getByRole("button",{name:"Отправить ссылку"}).click();
  await page.waitForURL("**/p/manage/*?status=sent#verify=*");
  const confirm = new URLSearchParams(new URL(page.url()).hash.slice(1)).get("verify");
  assert(confirm);
  const second = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,recordVideo});
  const phone = await second.newPage();
  await phone.goto(confirm);
  await phone.waitForURL(origin+"/account");
  await phone.getByRole("link",{name:"Редактировать"}).click();
  await phone.waitForURL(edit);
  await saved(fram(phone));
  assert.equal(await fram(phone).locator("#title").inputValue(),"Тепло зимы");
  await hiddenDevTools(phone);
  await phone.screenshot({path:out+"/editor-mobile.png"});
  assert.equal((await second.request.get(confirm,{maxRedirects:0})).headers().location,origin+"/account/login?error=expired");
  assert.equal((await buyer.request.get(origin+api,{headers:headers(token)})).status(),404);
  log("Verified email claim, replay rejection and second browser");

  await phone.goto(manage);
  let receive;
  if (paid) {
    assert.equal(await phone.getByRole("link",{name:"Открыть ссылку получателя"}).count(),0);
    assert.equal(await phone.getByRole("button",{name:"Подготовить к вручению"}).count(),0);
    let checkout;
    await second.route("https://auth.robokassa.ru/**", async route => {
      checkout = new URL(route.request().url());
      await route.fulfill({body:"<p>Тестовый счёт Robokassa перехвачен локальным стендом.</p>",contentType:"text/html"});
    });
    const requestCheckout = async () => {
      await phone.goto(manage);
      await phone.locator('[name=offer]').check();
      await phone.locator('[name=privacy]').check();
      await phone.getByRole("button",{name:/^Оплатить ·/}).click();
      await phone.waitForURL("https://auth.robokassa.ru/**");
      assert(checkout);
      return checkout;
    };
    const first = await requestCheckout();
    assert.equal(first.searchParams.get("OutSum"),"249.00");
    assert.equal(first.searchParams.get("Email"),email);
    assert.equal(first.searchParams.get("IsTest"),"1");
    const receipt = JSON.parse(decodeURIComponent(first.searchParams.get("Receipt")));
    assert.equal(receipt.items[0].cost,249);
    assert.equal(receipt.items[0].payment_method,"full_payment");
    assert.equal(receipt.items[0].payment_object,"service");
    assert.equal((await requestCheckout()).searchParams.get("InvId"),first.searchParams.get("InvId"));
    const signed = Object.fromEntries([...first.searchParams].filter(([key]) => key.startsWith("Shp_")));
    const invoice = first.searchParams.get("InvId");
    const notify = async (outSum, updates = {}, sign = true) => {
      const fields = {...signed,...updates};
      const parts = Object.entries(fields).sort(([a],[b]) => a.localeCompare(b)).map(([key,value]) => key+"="+value);
      const hash = createHash("sha256").update([outSum,invoice,password,...parts].join(":")).digest("hex");
      return second.request.post(origin+"/api/payments/robokassa/result", {
        form: {...fields,OutSum:outSum,InvId:invoice,SignatureValue:sign ? hash : "invalid"}
      });
    };
    await phone.goto(decodeURIComponent(first.searchParams.get("FailUrl2")));
    await phone.getByRole("heading",{name:"Оплата не завершена"}).waitFor();
    await phone.goto(decodeURIComponent(first.searchParams.get("SuccessUrl2")));
    await phone.getByRole("heading",{name:"Ожидаем подтверждение оплаты"}).waitFor();
    assert.equal((await notify("249.00",{},false)).status(),400);
    assert.equal((await notify("248.99")).status(),400);
    assert.equal((await notify("249.00",{Shp_gift:separate.id})).status(),400);
    await phone.reload();
    await phone.getByRole("heading",{name:"Ожидаем подтверждение оплаты"}).waitFor();
    const confirmed = await Promise.all([notify("249.000000"),notify("249.00")]);
    for (const response of confirmed) {
      assert.equal(response.status(),200,await response.text());
      assert.equal(await response.text(),"OK"+invoice);
    }
    await phone.reload();
    await phone.getByRole("heading",{name:"Оплата подтверждена"}).waitFor();
    await phone.goto(manage);
    await phone.getByRole("link",{name:"Продолжить редактирование"}).waitFor();
    assert.equal((await second.request.put(origin+api,{data:{...change,revision:(await (await second.request.get(origin+api,{headers:headers(token)})).json()).revision,mutation:randomUUID(),draft:{...change.draft,title:"Тепло зимы"}},headers:headers(token)})).status(),200);
    assert.equal(await phone.getByRole("link",{name:"Открыть ссылку получателя"}).count(),0);
    await phone.locator('[name=confirm]').check();
    await phone.getByRole("button",{name:"Подготовить к вручению"}).click();
    await phone.waitForURL("**/p/manage/*?status=published");
    const link = phone.getByRole("link",{name:"Открыть ссылку получателя"});
    receive = origin+await link.getAttribute("href");
    await phone.reload();
    assert.equal(origin+await link.getAttribute("href"),receive);
    const locked = await (await second.request.get(origin+api,{headers:headers(token)})).json();
    assert.equal((await second.request.put(origin+api,{data:{...change,revision:locked.revision,mutation:randomUUID()},headers:headers(token)})).status(),409);
    proof.payment = ["legal acceptance", "receipt email and amount", "same invoice on retry", "canceled and success redirects are not proof", "invalid signature rejected", "amount mismatch rejected", "cross-gift callback rejected", "concurrent callback replay", "paid editing before snapshot", "locked snapshot and stable link"];
    log("Verified checkout, signed callback replay and locked handoff");
  } else {
    await phone.getByRole("button",{name:"Создать тестовую ссылку"}).click();
    await phone.waitForURL("**/p/manage/*?preview=*");
    receive = origin+await phone.getByRole("link",{name:"Открыть подарок получателя"}).getAttribute("href");
  }
  const recipientToken = new URL(receive).pathname.split("/").at(-1);
  const receiver = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,recordVideo});
  const recipient = await receiver.newPage();
  const response = await recipient.goto(receive);
  assert.equal(response.status(),200);
  assert.match(response.headers()["x-robots-tag"],/noindex/);
  const scene = fram(recipient);
  await scene.locator('#stage[data-gift-state="ready"]').waitFor({timeout:45000});
  assert.equal(await scene.locator("#giftTitle").innerText(),"Для Маши");
  assert.equal(await scene.locator("#giftSteps [data-ornament]").count(),3);
  assert.equal((await receiver.request.get(origin+api,{headers:headers(recipientToken)})).status(),404);
  assert.equal((await receiver.request.put(origin+api,{data:change,headers:headers(recipientToken)})).status(),404);
  assert.equal((await receiver.request.get(origin+api+"?role=recipient&photo=1",{headers:headers(recipientToken)})).status(),200);
  assert.equal((await receiver.request.get(origin+api+"?role=recipient&photo=1",{headers:headers(token)})).status(),404);
  const snapshot = await (await receiver.request.get(origin+api+"?role=recipient",{headers:headers(recipientToken)})).json();
  assert.equal(snapshot.draft.title,"Тепло зимы");
  assert.deepEqual(Object.keys(snapshot).sort(),["draft","id","photo"]);
  await hiddenDevTools(recipient);
  await recipient.screenshot({path:out+"/recipient-mobile.png"});
  for(const ornament of await scene.locator("#giftSteps [data-ornament]").all()){
    await ornament.click();
    await scene.locator('#giftLetter[data-phase="reading"]').waitFor();
    await scene.locator("#letterContinue").click();
    await scene.locator("#giftLetter").waitFor({state:"hidden"});
  }
  await scene.locator('#stage[data-finale="complete"], #giftReplay:not([hidden])').first().waitFor({timeout:55000});
  log("Recipient opened all ornaments and finished");
  proof.flow = "home → product → draft → photo → letters → preview → restored browser → magic link → second browser"
    + (paid ? " → mock checkout → publication → recipient" : " → test recipient");
  proof.tests = ["separate gift", "no consent defaults", "stale writes rejected", "offline then synchronized", "private photo", "email one-time", "recipient scope and finale"];
  await writeFile(out+"/functional-check.json",JSON.stringify(proof,null,2));
  if (!paid) await writeFile(out+"/test-links.txt",["Тестовый email для локального входа: "+email,"Редактирование (после входа): "+edit,"Управление (после входа): "+manage,"Получатель (только локальный режим, до 7 дней): "+receive].join("\n"));
  const localMigration = await browser.newContext();
  const legacyPage = await localMigration.newPage();
  await legacyPage.goto(origin+"/podarki");
  const legacyId = await legacyPage.evaluate(async () => {
    const {draftDatabase,emptyDraft} = await import("/api/personal-gifts/snezhnyy-shar/runtime/v1/personal-draft.js");
    const db=draftDatabase();
    const draft=await db.create();
    await db.write("settings",{...emptyDraft(),recipient:"Для Лены",title:"Старый локальный черновик"});
    return draft.id;
  });
  legacyPage.on("dialog", dialog => dialog.accept());
  await legacyPage.goto(origin+product+"/create");
  await legacyPage.waitForURL("**/p/edit/*");
  await saved(fram(legacyPage));
  assert.equal(await fram(legacyPage).locator("#title").inputValue(),"Старый локальный черновик");
  const migrated = await localMigration.request.post(origin+api,{headers:{Origin:origin},data:{creationKey:legacyId}});
  const migratedDraft = await migrated.json();
  assert.equal(new URL(legacyPage.url()).pathname,"/p/edit/"+migratedDraft.edit);
  assert.equal(migratedDraft.draft.title,"Старый локальный черновик");
  await localMigration.close();
  proof.tests.push("legacy draft imported once");
  await writeFile(out+"/functional-check.json",JSON.stringify(proof,null,2));
  log("Legacy draft migrated idempotently");
  const catalog=await second.newPage();
  await catalog.goto(origin+"/");
  await hiddenDevTools(catalog);
  await catalog.getByRole("button",{name:"Открыть меню"}).click();
  await catalog.screenshot({path:out+"/navigation-mobile.png"});
  await catalog.getByRole("navigation",{name:"Мобильная навигация"}).getByRole("link",{name:"Личные подарки"}).click();
  await catalog.waitForURL(origin+"/podarki");
  await hiddenDevTools(catalog);
  await catalog.screenshot({path:out+"/catalog-mobile.png",fullPage:true});
  if (recordVideo) {
    await receiver.close();
    await second.close();
    await buyer.close();
  }
} finally { await browser.close(); }
