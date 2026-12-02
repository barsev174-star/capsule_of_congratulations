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
const mainOnly = process.env.SLOVESTO_TEST_GIFT_CONTENT === "main";
const mixed = process.env.SLOVESTO_TEST_GIFT_CONTENT === "mixed";
const toyCount = mainOnly ? 0 : mixed ? 2 : 3;
const hasMain = mainOnly || mixed;
const out = process.env.SLOVESTO_TEST_OUTPUT ?? (mainOnly ? "outputs/personal-gifts-11-1/main-letter"
  : mixed ? "outputs/personal-gifts-11-1/mixed"
    : paid ? "outputs/personal-gifts-11-1" : "outputs/personal-gifts-10-3");
const recordVideo = process.env.SLOVESTO_RECORD_FLOW === "1" ? { dir: out + "/video", size: { width: 900, height: 900 } } : undefined;
await mkdir(out, { recursive: true });
const browser = await chromium.launch({channel:"chrome",args:["--no-proxy-server","--use-angle=d3d11","--disable-software-rasterizer"]});
const newContext = async (options = {}) => {
  const context = await browser.newContext({ ...options, ignoreHTTPSErrors: new URL(origin).protocol === "https:" });
  await context.route(url => url.origin !== origin, route => route.abort());
  return context;
};
const log = (event) => console.log(event);
const proof = {};
const headers = (token) => ({Authorization:"Bearer "+token,Origin:origin});
const hiddenDevTools = (page) => page.addStyleTag({content:"nextjs-portal{display:none!important}"});
const saved = async (frame) => frame.locator("#saveStatus[data-state=saved]").waitFor({state:"attached"});
const fram = (page) => page.frameLocator("iframe");
try {
  let buyer = await newContext({viewport:{width:1440,height:1000},recordVideo});
  let page = await buyer.newPage();
  page.on("pageerror",error=>console.error("Page error:",error.message));
  await page.goto(origin+"/");
  assert.match(await page.locator("h1").innerText(),/Соберите открытку/);
  await hiddenDevTools(page);
  await page.locator("header").first().screenshot({caret:"initial",path:out+"/navigation-desktop.png"});
  await page.locator("#personal-gifts").scrollIntoViewIfNeeded();
  await hiddenDevTools(page);
  await page.locator("#personal-gifts").screenshot({caret:"initial",path:out+"/home-seasonal-desktop.png"});
  await page.locator("#personal-gifts").getByRole("link",{name:"Все личные подарки"}).click();
  await page.waitForURL(origin+"/podarki");
  await hiddenDevTools(page);
  await page.screenshot({caret:"initial",path:out+"/catalog-desktop.png",fullPage:true});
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
  await page.screenshot({caret:"initial",path:out+"/editor-desktop.png"});
  await editor.locator('.sections [data-section-button="messages"]').click();
  for(let i=0;i<toyCount;i++){
    const section = editor.locator('[data-note="toggle"]').nth(i);
    if(await section.getAttribute("aria-expanded")!=="true") await section.click();
    await editor.locator('[data-note="body"]').nth(i).fill(["До встречи у ёлки.","Спасибо за этот год.","Лови снежинку."][i]);
  }
  if (hasMain) {
    await editor.getByRole("button",{name:"Перейти к главному письму"}).click();
    assert.equal(await editor.locator("#mainBody").evaluate(node=>node === node.ownerDocument.activeElement),true);
    assert.equal(await editor.locator('[data-note="body"]').count(),3);
    const keep = mixed ? 2 : 0;
    for (let count = 3; count > keep; count--) {
      const card = editor.locator('[data-note-id]').last();
      const toggle = card.locator('[data-note="toggle"]');
      if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
      await card.locator('[data-note="remove"]').click();
    }
    assert.equal(await editor.locator('[data-note-id]').count(),keep);
    await editor.locator("#mainBody").fill("Пусть каждый зимний вечер будет тёплым. Спасибо, что ты рядом.");
    await editor.getByText("✓ Содержимое готово",{exact:true}).waitFor();
    assert.equal(await editor.locator("#letterProgress").count(),0);
    await hiddenDevTools(page);
    await page.screenshot({caret:"initial",path:out+"/composition-editor.png"});
  }
  await editor.getByText("✓ Содержимое готово",{exact:true}).waitFor();
  assert.equal(await editor.locator("#letterProgress").count(),0);
  assert.equal(await editor.locator("#letterCount").innerText(),`В игрушках: ${toyCount} из 7`);
  await saved(editor);
  await editor.locator('.sections [data-section-button="preview"]').click();
  const editorScene = editor.frameLocator(".scene-mount iframe");
  await editorScene.locator('#stage[data-gift-state="ready"]').waitFor({timeout:45000});
  await editor.locator("#startRun").waitFor({state:"visible"});
  if (mainOnly) {
    await editorScene.getByText("Под ёлкой тебя ждёт особенное письмо").waitFor();
    await editorScene.locator("#giftNext").waitFor({state:"visible"});
    assert.equal(await editorScene.locator("#giftProgress").isHidden(),true);
  }
  await saved(editor);
  const initial = await (await buyer.request.get(origin+api,{headers:headers(token)})).json();
  assert(initial.ready && initial.photo && initial.manage);
  const manage = origin+"/p/manage/"+initial.manage;
  log("Edited, uploaded with consent and opened preview");
  const browserProfile = await buyer.storageState();
  await buyer.close();
  buyer = await newContext({storageState:browserProfile,viewport:{width:1440,height:1000},recordVideo});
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

  const beforeEmail = await newContext();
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
  const second = await newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,recordVideo});
  const phone = await second.newPage();
  await phone.goto(confirm);
  await phone.waitForURL(origin+"/account");
  await phone.getByRole("link",{name:"Редактировать"}).click();
  await phone.waitForURL(edit);
  await saved(fram(phone));
  assert.equal(await fram(phone).locator("#title").inputValue(),"Тепло зимы");
  await hiddenDevTools(phone);
  await phone.screenshot({caret:"initial",path:out+"/editor-mobile.png"});
  assert.equal((await second.request.get(confirm,{maxRedirects:0})).headers().location,origin+"/account/login?error=expired");
  assert.equal((await buyer.request.get(origin+api,{headers:headers(token)})).status(),404);
  log("Verified email claim, replay rejection and second browser");

  await phone.goto(manage);
  let receive;
  if (paid) {
    assert.equal(await phone.getByRole("textbox",{name:"Персональная ссылка получателя"}).count(),0);
    assert.equal(await phone.getByRole("button",{name:"Подготовить к вручению"}).count(),0);
    assert.equal((await second.request.get(manage+"/card")).status(),404);
    await phone.screenshot({caret:"initial",path:out+"/unpaid-mobile.png",fullPage:true});
    let checkout;
    // Capture the actual server response before the browser follows the payment redirect.
    await second.route(manage, async route => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch({maxRedirects:0});
      const location = response.headers().location ?? response.headers()["x-action-redirect"]?.split(";")[0];
      if (!location?.startsWith("https://auth.robokassa.ru/")) return route.fulfill({response});
      checkout = new URL(location);
      await route.fulfill({body:"<p>Тестовый счёт Robokassa получен.</p>",contentType:"text/html"});
    });
    const requestCheckout = async () => {
      checkout = undefined;
      await phone.goto(manage);
      await phone.locator('[name=offer]').check();
      await phone.locator('[name=privacy]').check();
      await phone.getByRole("button",{name:/^Оплатить подарок ·/}).click();
      for (let i=0; i<100 && !checkout; i++) await new Promise(resolve=>setTimeout(resolve,100));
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
    await second.unroute(manage);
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
    await phone.screenshot({caret:"initial",path:out+"/payment-mobile.png",fullPage:true});
    await phone.goto(manage);
    await phone.screenshot({caret:"initial",path:out+"/paid-mobile.png",fullPage:true});
    await phone.getByRole("link",{name:"Продолжить редактирование"}).waitFor();
    assert.equal((await second.request.put(origin+api,{data:{...change,revision:(await (await second.request.get(origin+api,{headers:headers(token)})).json()).revision,mutation:randomUUID(),draft:{...change.draft,title:"Тепло зимы"}},headers:headers(token)})).status(),200);
    assert.equal(await phone.getByRole("textbox",{name:"Персональная ссылка получателя"}).count(),0);
    await phone.locator('[name=confirm]').check();
    await phone.getByRole("button",{name:"Подготовить к вручению"}).click();
    await phone.waitForURL("**/p/manage/*?status=published");
    const link = phone.getByRole("textbox",{name:"Персональная ссылка получателя"});
    receive = await link.inputValue();
    await phone.reload();
    assert.equal(await link.inputValue(),receive);
    await phone.screenshot({caret:"initial",path:out+"/ready-mobile.png",fullPage:true});
    const desk = await second.newPage();
    await desk.setViewportSize({width:1440,height:1000});
    await desk.goto(manage);
    await desk.screenshot({caret:"initial",path:out+"/ready-desktop.png",fullPage:true});
    await desk.close();
    if (new URL(receive).protocol === "https:") {
      const file = await second.request.get(manage+"/card?name=1&download");
      assert.equal(file.status(),200);
      assert.match(file.headers()["content-disposition"],/attachment/);
      await writeFile(out+"/personal-card.png",await file.body());
      assert((await file.body()).equals(await (await second.request.get(manage+"/card?name=1&download")).body()));
    }
    await writeFile(out+"/local-links.txt",[email,manage,receive].join("\n"));
    await phone.getByRole("link",{name:"Посмотреть готовый подарок"}).click();
    await fram(phone).locator('#stage[data-gift-state="ready"]').waitFor({timeout:45000});
    assert.equal(await phone.evaluate(()=>Object.keys(localStorage).filter(key=>key.includes("gift-progress:v1:recipient")).length),0);
    await phone.goto(manage);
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
  const receiver = await newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,recordVideo});
  if (mainOnly) await receiver.addInitScript(() => {
    window.__giftAudio = { tracks:[], gains:[] };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__giftAudio.tracks.push({ duration:this.buffer.duration, offset:args[1], time:performance.now() });
      return start.apply(this,args);
    };
    const ramp = AudioParam.prototype.linearRampToValueAtTime;
    AudioParam.prototype.linearRampToValueAtTime = function (value, when) {
      window.__giftAudio.gains.push(value);
      return ramp.call(this,value,when);
    };
  });
  const recipient = await receiver.newPage();
  const response = await recipient.goto(receive);
  assert.equal(response.status(),200);
  assert.match(response.headers()["x-robots-tag"],/noindex/);
  const scene = fram(recipient);
  await scene.locator('#stage[data-gift-state="ready"]').waitFor({timeout:45000});
  assert.equal(await scene.locator("#giftTitle").innerText(),"Для Маши");
  assert.equal(await scene.locator("#giftSteps [data-ornament]").count(),toyCount);
  assert.equal(await scene.locator("#giftNext").isVisible(),mainOnly);
  assert.equal((await receiver.request.get(origin+api,{headers:headers(recipientToken)})).status(),404);
  assert.equal((await receiver.request.put(origin+api,{data:change,headers:headers(recipientToken)})).status(),404);
  assert.equal((await receiver.request.get(origin+api+"?role=recipient&photo=1",{headers:headers(recipientToken)})).status(),200);
  assert.equal((await receiver.request.get(origin+api+"?role=recipient&photo=1",{headers:headers(token)})).status(),404);
  const snapshot = await (await receiver.request.get(origin+api+"?role=recipient",{headers:headers(recipientToken)})).json();
  assert.equal(snapshot.draft.title,"Тепло зимы");
  assert.deepEqual(Object.keys(snapshot).sort(),["draft","id","photo"]);
  await hiddenDevTools(recipient);
  await recipient.screenshot({caret:"initial",path:out+"/recipient-mobile.png"});
  if (mainOnly) {
    await scene.getByText("Под ёлкой тебя ждёт особенное письмо").waitFor();
    assert.equal(await scene.locator("#giftProgress").isHidden(),true);
    const state = await scene.locator("#stage").evaluate(async () =>
      (await import(new URL("./app.js", location.href))).inspection());
    assert.equal(state.gift.total,0);
    assert.equal(state.gift.mainAvailable,true);
    assert.equal(state.touchTargets.length,0);
    assert.equal(state.ornaments.length,7);
    assert(state.ornaments.every(item=>item.state==="decorative"));
  }
  for(const ornament of await scene.locator("#giftSteps [data-ornament]").all()){
    assert.equal(await scene.locator("#giftNext").isVisible(),false);
    await ornament.click();
    await scene.locator('#giftLetter[data-phase="reading"]').waitFor();
    await scene.locator("#letterContinue").click();
    await scene.locator("#giftLetter").waitFor({state:"hidden"});
  }
  if (hasMain) {
    assert.equal(await scene.locator('#stage[data-finale="complete"]').count(),0);
    await scene.locator("#giftNext").click();
    await scene.locator('#giftLetter[data-phase="reading"]').waitFor();
    assert.match(await scene.locator("#letterText").innerText(),/Спасибо, что ты рядом/);
    await scene.locator("#letterContinue").click();
  }
  if (mainOnly) {
    const stage = scene.locator("#stage");
    await stage.evaluate(()=>new Promise((resolve,reject)=>{
      const deadline = performance.now() + 10000;
      const poll=()=>{
        if (window.__giftAudio.tracks.some(track=>track.duration>20)) resolve();
        else if (performance.now() > deadline) reject(new Error("Finale soundtrack did not start"));
        else requestAnimationFrame(poll);
      };
      poll();
    }));
    const audio = scene.locator("#toggleSound");
    await audio.click();
    assert.equal(await audio.getAttribute("aria-pressed"),"false");
    await audio.click();
    assert.equal(await audio.getAttribute("aria-pressed"),"true");
    const checks = await stage.evaluate(async () => ({
      audio: window.__giftAudio, phase:(await import(new URL("./app.js",location.href))).inspection().transformation.phase
    }));
    assert(checks.audio.tracks.some(track=>track.duration>2.5 && track.duration<2.8),"main-open sound");
    assert.equal(checks.audio.tracks.filter(track=>track.duration>20).length,1,"finale continues on the same timeline");
    assert(checks.audio.gains.includes(0) && checks.audio.gains.includes(.8));
    proof.mainOnly = { ornaments:0, mainImmediatelyAvailable:true, counterHidden:true, audio:checks.audio };
    await scene.locator('#stage[data-finale="lift"], #stage[data-finale="swirl"], #stage[data-finale="settle"]').first().waitFor({timeout:30000});
  }
  await scene.locator('#stage[data-finale="complete"], #giftReplay:not([hidden])').first().waitFor({timeout:55000});
  if (mainOnly) {
    const final = await scene.locator("#stage").evaluate(async () =>
      (await import(new URL("./app.js",location.href))).inspection());
    assert.equal(final.transformation.mode,"complete");
    assert(final.topperGlow > 0);
    assert.equal(final.ornaments.filter(item=>item.paintGlow > 0).length,7);
    await scene.locator("#giftShake").click();
    await scene.locator('#stage[data-finale-motion="full"]').waitFor();
    await scene.locator("#giftReplay").waitFor({state:"visible",timeout:45000});
    const durations = await scene.locator("#stage").evaluate(()=>window.__giftAudio.tracks.map(track=>track.duration));
    assert(durations.some(duration=>duration>2.2 && duration<2.4),"shake sound");
    await recipient.screenshot({caret:"initial",path:out+"/recipient-finale.png"});
    proof.mainOnly.finale = { completed:true, litOrnaments:7, topper:final.topperGlow, durations };
    if (recordVideo) {
      await receiver.close();
      await recipient.video().saveAs(out+"/main-letter-recipient.webm");
    }
  }
  log("Recipient opened all ornaments and finished");
  proof.flow = "home → product → draft → photo → letters → preview → restored browser → magic link → second browser"
    + (paid ? " → mock checkout → publication → recipient" : " → test recipient");
  proof.tests = ["separate gift", "no consent defaults", "stale writes rejected", "offline then synchronized", "private photo", "email one-time", "recipient scope and finale"];
  await writeFile(out+"/functional-check.json",JSON.stringify(proof,null,2));
  if (!paid) await writeFile(out+"/test-links.txt",["Тестовый email для локального входа: "+email,"Редактирование (после входа): "+edit,"Управление (после входа): "+manage,"Получатель (только локальный режим, до 7 дней): "+receive].join("\n"));
  const localMigration = await newContext();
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
  const menuButton = catalog.getByRole("button",{name:"Открыть меню"});
  await menuButton.click();
  await catalog.locator("#mobile-nav").waitFor();
  await catalog.screenshot({caret:"initial",path:out+"/navigation-mobile.png"});
  await catalog.getByRole("navigation",{name:"Мобильная навигация"}).getByRole("link",{name:"Личные подарки"}).click();
  await catalog.waitForURL(origin+"/podarki");
  await hiddenDevTools(catalog);
  await catalog.screenshot({caret:"initial",path:out+"/catalog-mobile.png",fullPage:true});
  if (recordVideo) {
    if (!mainOnly) await receiver.close();
    await second.close();
    await phone.video().saveAs(out+"/payment-and-handoff.webm");
    await buyer.close();
  }
} finally { await browser.close(); }
