import {draftDatabase, emptyDraft, fieldNames, limitText} from './personal-draft.js';
import {FRAME_ASPECT, changeCrop, defaultCrop, framePhoto, fullPhoto, openPhotoBitmap, optimizePhoto, paintPhoto} from './photo-layout.js';
import {sharedLetters} from './draft-letters.js';
import {lettersEditor} from './letters-editor.js';
import {createServerDraft, photoRightsText, photoRightsVersion} from './server-draft.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id,node]));
const sectionButtons = [...document.querySelectorAll('[data-section-button]')];
const themeButtons = [...document.querySelectorAll('[data-theme]')];
const modeButtons = [...document.querySelectorAll('[data-crop-mode]')];
const wide = matchMedia('(min-width: 900px)');
const server = new URLSearchParams(location.hash.slice(1)).get('server');
const editorMain = document.querySelector('main');
if (server) editorMain.inert = true;
const database = server ? createServerDraft(server,status) : draftDatabase();
const required = {recipient:'Напишите, для кого подарок.', sender:'Укажите, от кого подарок.', title:'Добавьте надпись на шаре.'};
let draft = emptyDraft(), photoRecord = null, renders = null, preview, previewReady = false, thumbnail;
let storageVersion = 0, photoVersion = 0, attempted = false;
let editing, photoRequest = 0;
let letterTimer, sampleToy, returnFocus, sentLayout;
let checkoutLabel, previewReported = false;
function reportPreview() {
  if (!document.cookie.split('; ').some(c => c.startsWith('slv_advertising_touch='))) return;
  if (previewReported || !previewReady || viewSection() !== 'preview' || sampleToy || !runReady()
    || !/^[A-Za-z0-9_-]{43}$/.test(server ?? '') || ui.saveStatus.dataset.state !== 'saved'
    || !document.cookie.split('; ').some(cookie=>cookie.startsWith('slv_advertising_touch='))) return;
  previewReported = true;
  const endpoint = location.pathname.replace(/\/runtime\/.*$/, '/insights');
  void fetch(endpoint+'?event=preview',{method:'POST',headers:{Authorization:'Bearer '+server},keepalive:true,
    referrerPolicy:'strict-origin'}).then(response=>{if(!response.ok)previewReported=false;},()=>{previewReported=false;});
}
const scrollPositions = {};
const viewSection = () => sampleToy ? 'preview' : draft.section;

function status(text, state = '') {
  ui.saveStatus.textContent = text;
  ui.saveStatus.dataset.state = state;
  ui.restoreServer.hidden = !server || !text.startsWith('На сервере есть новая версия.');
  if (state === 'saved') reportPreview();
}

ui.restoreServer.addEventListener('click', () => save(async () => restoreDraft(await database.restoreServerVersion())));

async function save(operation) {
  const version = ++storageVersion;
  if (server) status('Сохраняем на сервере…');
  const pending = setTimeout(() => {
    if (version === storageVersion) status(server ? 'Сохраняем на сервере…' : 'Сохраняем в браузере…');
  }, 160);
  try {
    await operation();
    if (version === storageVersion) status(server ? '✓ Черновик сохранён на сервере' : '✓ Черновик сохранён в браузере', 'saved');
    return true;
  } catch (error) {
    if (version === storageVersion) status(error?.name === 'QuotaExceededError' ?
      'Не хватило места для черновика' : server ? error.message : 'Не удалось сохранить черновик в браузере', 'error');
    return false;
  } finally { clearTimeout(pending); }
}

const saveFields = () => save(() => database.write('settings', {...draft}));
const requiresScene = () => wide.matches || viewSection() === 'preview';
function send(type, value) {
  if (previewReady) preview.contentWindow.postMessage({type:`globe-editor:${type}`, value}, location.origin);
}

function sendLetters() {
  clearTimeout(letterTimer);
  send('letters', sharedLetters(messages.model));
}

const messages = lettersEditor(ui,{
  save(model) {
    save(() => database.write('letters',structuredClone(model)));
    clearTimeout(letterTimer);
    letterTimer=setTimeout(sendLetters,75);
    showRun();
  },
  saveOpen(id) {
    draft.openNote = id;
    saveFields();
  },
  sample(toy) {
    if (!wide.matches) {
      scrollPositions.messages = ui.editorScroll.scrollTop;
      returnFocus = document.activeElement;
      sampleToy = toy;
      showSection();
      ui.backToEdit.focus({preventScroll:true});
    }
    sendLetters();
    send('sample',toy);
  },
});

const missingFields = () => fieldNames.filter(key=>!draft[key].trim());
const runReady = () => messages.ready && missingFields().length===0;

function showRun() {
  const full = viewSection()==='preview';
  ui.previewHeading.textContent = sampleToy ? 'Просмотр послания' : full ? 'Предпросмотр вашего подарка' : 'Живой предпросмотр';
  ui.previewPaymentBar.hidden = !full || !!sampleToy || !checkoutLabel;
  ui.startRun.hidden = !full || !!sampleToy || !runReady();
  ui.playBar.hidden = !full || !!sampleToy || runReady();
  const missing = missingFields();
  ui.runHint.textContent = missing.length ? 'Заполните основные сведения о подарке.' : 'Заполните главное письмо или не менее трёх посланий в игрушках.';
  ui.completeDraft.textContent = missing.length ? 'К оформлению' : 'К посланиям';
}

function sendText() {
  const fields = Object.fromEntries(fieldNames.map(key => [key, draft[key].trim()]));
  send('text', fields);
}

function showPreview() {
  if (requiresScene() && !preview) {
    preview = document.createElement('iframe');
    preview.title = 'Живой предпросмотр снежного шара';
    preview.src = `./scene.html?mode=editor&theme=${draft.theme}`;
    ui.sceneMount.append(preview);
  }
  if (!previewReady) return;
  const layout = {visible:requiresScene() && !ui.cropDialog.open, desktop:wide.matches,
    running:!sampleToy && draft.section==='preview' && runReady()};
  if (sentLayout && Object.keys(layout).every(key=>layout[key]===sentLayout[key])) return;
  sentLayout=layout;
  send('layout',layout);
}

function showTheme() {
  for (const button of themeButtons) button.setAttribute('aria-pressed', String(button.dataset.theme === draft.theme));
}

function setTheme(theme, fromScene = false) {
  if (theme !== 'dawn' && theme !== 'evening') return;
  draft.theme = theme;
  showTheme();
  if (!fromScene) send('theme', theme);
  saveFields();
}

window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== preview?.contentWindow) return;
  const {type,value} = event.data ?? {};
  if (type === 'globe-editor:ready') {
    previewReady = true;
    sentLayout = undefined;
    sendText();
    sendLetters();
    showPreview();
    send('theme', draft.theme);
    send('photo', renders);
    if (sampleToy) send('sample',sampleToy);
    reportPreview();
  } else if (type === 'globe-editor:sample-done' && sampleToy) returnToEdit();
  else if (type === 'globe-editor:theme-chosen') setTheme(value, true);
});

function showSection() {
  const section = viewSection();
  document.body.dataset.section = section;
  ui.draftMenu.open = false;
  ui.design.hidden = section !== 'design';
  ui.messages.hidden = section !== 'messages';
  showRun();
  for (const button of document.querySelectorAll('.sections [data-section-button]')) {
    if (button.dataset.sectionButton === section) button.setAttribute('aria-current','step');
    else button.removeAttribute('aria-current');
  }
  showPreview();
}

function validate(key) {
  const missing = attempted && !draft[key].trim();
  const error = ui[key + 'Error'];
  error.textContent = missing ? required[key] : '';
  error.hidden = !missing;
  ui[key].setAttribute('aria-invalid', String(missing));
  return !missing;
}

function navigate(section, check = true, restore = false) {
  if (section === 'messages' && check) {
    attempted = true;
    const missing = fieldNames.filter(key => !validate(key));
    if (missing.length) {
      navigate('design',false);
      ui[missing[0]].focus();
      return;
    }
  }
  if (draft.section === section) return;
  if (draft.section !== 'preview') scrollPositions[draft.section] = ui.editorScroll.scrollTop;
  if (section === 'preview') {
    draft.lastEdit = draft.section;
    returnFocus = document.activeElement;
    sendLetters();
  }
  draft.section = section;
  showSection();
  saveFields();
  if (section !== 'preview') ui.editorScroll.scrollTop = scrollPositions[section] ?? 0;
  if (restore) {
    if (returnFocus?.isConnected && returnFocus.closest(".settings") && returnFocus.getClientRects().length) returnFocus.focus({preventScroll:true});
    else if (section === 'messages') messages.focusCurrent();
    else document.querySelector('.sections [aria-current]')?.focus({preventScroll:true});
  } else {
    const target = section === 'preview' ? ui.backToEdit : document.querySelector('.sections [aria-current]');
    target.focus({preventScroll:true});
  }
}

function returnToEdit() {
  if (sampleToy) {
    sampleToy = undefined;
    send('cancel-sample');
    showSection();
    ui.editorScroll.scrollTop = scrollPositions.messages ?? 0;
    if (returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
    return;
  }
  navigate(draft.lastEdit === 'messages' ? 'messages' : 'design',false,true);
}

for (const button of sectionButtons) button.addEventListener('click', () => navigate(button.dataset.sectionButton));
ui.backToEdit.addEventListener('click', returnToEdit);
ui.startRun.addEventListener('click', () => send('restart'));
ui.completeDraft.addEventListener('click', () => {
  const [missing] = missingFields();
  navigate(missing ? 'design' : 'messages',false);
  if (missing) {
    attempted=true;
    fieldNames.forEach(validate);
    ui[missing].focus();
  } else messages.showMissing();
});
for (const button of themeButtons) button.addEventListener('click', () => setTheme(button.dataset.theme));
wide.addEventListener('change', showPreview);
ui.design.addEventListener('submit', event => { event.preventDefault(); navigate('messages'); });

let textTimer;
for (const key of fieldNames) {
  const input = ui[key];
  function edit() {
    const fitted = limitText(input.value);
    const overflow = fitted !== input.value;
    if (overflow) input.value = fitted;
    draft[key] = fitted;
    validate(key);
    if (overflow) {
      ui[key + 'Error'].textContent = 'Сохранены первые 50 символов.';
      ui[key + 'Error'].hidden = false;
    }
    clearTimeout(textTimer);
    textTimer = setTimeout(sendText, 55);
    showRun();
    saveFields();
  }
  input.addEventListener('input', event => { if (!event.isComposing) edit(); });
  input.addEventListener('compositionend', edit);
}

function photoError(text = '') {
  ui.photoError.textContent = text;
  ui.photoError.hidden = !text;
}

function showPhoto() {
  if (thumbnail) URL.revokeObjectURL(thumbnail);
  thumbnail = renders ? URL.createObjectURL(renders.frame) : undefined;
  if (thumbnail) ui.photoThumb.src = thumbnail;
  else ui.photoThumb.removeAttribute('src');
  ui.photoThumb.hidden = !thumbnail;
  ui.photoOptions.hidden = !photoRecord;
  ui.dropHint.hidden = !!photoRecord;
  ui.dropPhoto.toggleAttribute('data-loaded',Boolean(photoRecord));
  ui.choosePhoto.textContent = photoRecord ? 'Заменить' : 'Выбрать фото';
  ui.choosePhoto.setAttribute('aria-label',photoRecord ? 'Заменить фото' : 'Выбрать фото');
  send('photo', renders);
}

async function preparePhoto(record, image) {
  const [frame, full] = await Promise.all([
    framePhoto(image, record.crop), fullPhoto(image, record.crop.rotation, record.blob),
  ]);
  return {frame, full};
}

const canvas = ui.cropCanvas;
canvas.width = Math.min(832, Math.round(416 * Math.max(1, devicePixelRatio)));
canvas.height = Math.round(canvas.width / FRAME_ASPECT);
const aperture = .86;
const pointers = new Map();

function drawCrop() {
  if (!editing) return;
  const {image,crop} = editing;
  paintPhoto(canvas, image, crop, aperture);
  ui.cropScale.value = crop.scale;
  ui.scaleRow.hidden = crop.mode === 'whole';
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.cropMode === crop.mode));
}

function change(scale, from = {x:0,y:0}, to = from) {
  if (!editing) return;
  editing.crop = changeCrop(editing.image, canvas.width * aperture, canvas.height * aperture, editing.crop, scale, from, to);
  drawCrop();
}

function position(event) {
  const box = canvas.getBoundingClientRect();
  return {x:(event.clientX - box.left) / box.width * canvas.width - canvas.width / 2,
    y:(event.clientY - box.top) / box.height * canvas.height - canvas.height / 2};
}

function centroid() {
  const [a,b] = pointers.values();
  return b ? {x:(a.x+b.x)/2,y:(a.y+b.y)/2, distance:Math.hypot(a.x-b.x,a.y-b.y)} : {...a,distance:0};
}

canvas.addEventListener('pointerdown', event => {
  if (!editing || editing.crop.mode !== 'fill' || pointers.size > 1 || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, position(event));
});
canvas.addEventListener('pointermove', event => {
  if (!pointers.has(event.pointerId) || !editing) return;
  const from = centroid();
  pointers.set(event.pointerId, position(event));
  const to = centroid();
  change(editing.crop.scale * (from.distance > 1 ? to.distance/from.distance : 1), from, to);
});
for (const type of ['pointerup','pointercancel','lostpointercapture']) {
  canvas.addEventListener(type, event => pointers.delete(event.pointerId));
}
canvas.addEventListener('wheel', event => {
  if (!editing || editing.crop.mode !== 'fill') return;
  event.preventDefault();
  change(editing.crop.scale * Math.exp(-event.deltaY * .0025), position(event));
}, {passive:false});
canvas.addEventListener('keydown', event => {
  const moves = {ArrowLeft:[-14,0], ArrowRight:[14,0], ArrowUp:[0,-14], ArrowDown:[0,14]};
  if (!editing || !moves[event.key]) return;
  event.preventDefault();
  const [x,y] = moves[event.key];
  change(editing.crop.scale,{x:0,y:0},{x,y});
});

for (const button of modeButtons) button.addEventListener('click', () => {
  editing.crop.mode = button.dataset.cropMode;
  drawCrop();
});
ui.cropScale.addEventListener('input', () => change(Number(ui.cropScale.value)));
ui.rotatePhoto.addEventListener('click', () => {
  const {x,y,rotation} = editing.crop;
  Object.assign(editing.crop, {rotation:(rotation + 1)%4, x:-y, y:x});
  drawCrop();
});
ui.resetCrop.addEventListener('click', () => { editing.crop = defaultCrop(); drawCrop(); });

async function openCrop(record, request) {
  const image = await openPhotoBitmap(record.blob);
  if (request !== photoRequest) { image.close?.(); return; }
  editing = {image, id:record.id, blob:record.blob, crop:{...record.crop}, rightsAcceptance:record.rightsAcceptance};
  ui.cropError.hidden = true;
  ui.photoConsentText.textContent = photoRightsText;
  ui.photoConsent.checked = false;
  ui.photoConsentRow.hidden = !server || editing.rightsAcceptance === photoRightsVersion;
  ui.applyCrop.disabled = !ui.photoConsentRow.hidden;
  drawCrop();
  ui.cropDialog.showModal();
  showPreview();
}

async function chooseFile(file) {
  if (!file) return;
  const request = ++photoRequest;
  photoError();
  try {
    const blob = await optimizePhoto(file);
    if (request === photoRequest) await openCrop({blob,crop:defaultCrop()}, request);
  } catch (error) {
    if (request === photoRequest) photoError(error.message || 'Не удалось подготовить фото.');
  }
}

ui.choosePhoto.addEventListener('click', () => ui.pickPhoto.click());
ui.pickPhoto.addEventListener('change', () => {
  chooseFile(ui.pickPhoto.files[0]);
  ui.pickPhoto.value = '';
});
for (const type of ['dragenter','dragover']) ui.dropPhoto.addEventListener(type, event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  ui.dropPhoto.dataset.over = '';
});
ui.dropPhoto.addEventListener('dragleave', event => {
  if (!ui.dropPhoto.contains(event.relatedTarget)) delete ui.dropPhoto.dataset.over;
});
ui.dropPhoto.addEventListener('drop', event => {
  event.preventDefault();
  delete ui.dropPhoto.dataset.over;
  chooseFile(event.dataTransfer.files[0]);
});
ui.editPhoto.addEventListener('click', () =>
  openCrop(photoRecord, ++photoRequest).catch(() => photoError('Не удалось открыть черновик фотографии.')));

for (const button of [ui.closeCrop,ui.cancelCrop]) button.addEventListener('click', () => ui.cropDialog.close());
ui.cropDialog.addEventListener('close', () => {
  editing?.image.close?.();
  editing = undefined;
  pointers.clear();
  showPreview();
});
async function applyCrop() {
  if (!editing || ui.applyCrop.disabled) return;
  const edit = editing;
  ui.applyCrop.disabled = true;
  ui.cropError.hidden = true;
  const record = {id:edit.id,blob:edit.blob, crop:{...edit.crop}, rightsAcceptance:
    ui.photoConsent.checked ? photoRightsVersion : edit.rightsAcceptance};
  try {
    const prepared = await preparePhoto(record, edit.image);
    if (editing !== edit || !ui.cropDialog.open) return;
    photoVersion++;
    photoRecord = record;
    renders = prepared;
    showPhoto();
    ui.cropDialog.close();
    save(() => database.writePhoto(record));
  } catch {
    if (editing === edit) {
      ui.cropError.textContent = 'Не удалось применить кадрирование. Попробуйте ещё раз.';
      ui.cropError.hidden = false;
      ui.applyCrop.disabled = false;
    }
  }
}
ui.applyCrop.addEventListener('click', applyCrop);
ui.photoConsent.addEventListener('change', () => { ui.applyCrop.disabled = !ui.photoConsent.checked; });
let applyTouch;
ui.applyCrop.addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch') applyTouch = {id:event.pointerId, x:event.clientX, y:event.clientY};
});
ui.applyCrop.addEventListener('pointercancel', () => { applyTouch = undefined; });
ui.applyCrop.addEventListener('pointerup', event => {
  const press = applyTouch;
  applyTouch = undefined;
  // Chromium may omit the synthesized click on the first tap after a captured drag.
  if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x,event.clientY - press.y) < 10 &&
      ui.applyCrop.contains(document.elementFromPoint(event.clientX,event.clientY))) applyCrop();
});

function removePhoto() {
  photoVersion++;
  photoRequest++;
  photoRecord = renders = null;
  photoError();
  showPhoto();
}
ui.removePhoto.addEventListener('click', () => ui.removePhotoDialog.showModal());
ui.cancelRemovePhoto.addEventListener('click', () => ui.removePhotoDialog.close());
ui.confirmRemovePhoto.addEventListener('click', async () => {
  ui.confirmRemovePhoto.disabled = true;
  const saved = await save(() => database.writePhoto(null));
  if (saved || server) {
    removePhoto();
    ui.removePhotoDialog.close();
    ui.choosePhoto.focus({preventScroll:true});
  }
  ui.confirmRemovePhoto.disabled = false;
});

for (const button of [ui.newDraft,ui.newDraftMobile]) {
  button.addEventListener('click', async () => {
    ui.resetDialog.showModal();
    ui.draftMenu.open = false;
    ui.savedDrafts.hidden = true;
    const drafts = await database.list().catch(() => []);
    ui.savedDraftList.replaceChildren(...drafts.map(({id, label}) => {
      const item = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'text-button';
      open.textContent = label;
      open.addEventListener('click', () => switchDraft(() => database.load(id)));
      item.append(open);
      return item;
    }));
    ui.savedDrafts.hidden = !drafts.length;
  });
}
document.addEventListener('click', event => {
  if (ui.draftMenu.open && !ui.draftMenu.contains(event.target)) ui.draftMenu.open = false;
});
ui.draftMenu.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !ui.draftMenu.open) return;
  event.preventDefault();
  ui.draftMenu.open = false;
  ui.draftMenuTrigger.focus();
});
ui.resetDialog.addEventListener('close', () => {
  (wide.matches ? ui.newDraft : ui.draftMenuTrigger).focus({preventScroll:true});
});
ui.cancelReset.addEventListener('click', () => ui.resetDialog.close());
async function switchDraft(load) {
  const buttons = [...ui.resetDialog.querySelectorAll('button')];
  for (const button of buttons) button.disabled = true;
  const changed = await save(async () => {
    const snapshot = await load();
    if (snapshot) restoreDraft(snapshot);
  });
  for (const button of buttons) button.disabled = false;
  if (changed) {
    ui.resetDialog.close();
  } else {
    ui.cancelReset.focus();
  }
}
ui.confirmReset.addEventListener('click', () => switchDraft(database.create));

if (server) {
  let leaving = false;
  for (const link of [ui.previewPayment,ui.manageDraft,ui.manageDraftMobile]) {
    link.addEventListener('click', async event => {
      event.preventDefault();
      if (leaving || !link.hasAttribute('href')) return;
      leaving = true;
      const logCheckout = event => {
        if (link !== ui.previewPayment || !document.cookie.split('; ').some(c=>c.startsWith('slv_advertising_touch='))) return;
        const endpoint = location.pathname.replace(/\/runtime\/.*$/, '/insights');
        void fetch(endpoint+'?event='+event,{method:'POST',headers:{Authorization:'Bearer '+server},keepalive:true,
          referrerPolicy:'strict-origin'}).catch(()=>undefined);
      };
      logCheckout('checkoutClick');
      try {
        if (await save(database.flush)) {
          window.top.location.assign(link.href);
        } else logCheckout('checkoutSaveError');
      } finally { leaving = false; }
    });
  }
}

function restoreDraft(snapshot) {
  checkoutLabel = snapshot.manage && snapshot.checkoutLabel;
  if (checkoutLabel) {
    ui.previewPayment.href = '/p/manage/' + snapshot.manage;
    ui.previewPayment.textContent = checkoutLabel;
  }
  attempted = false;
  sampleToy = undefined;
  delete scrollPositions.design;
  delete scrollPositions.messages;
  removePhoto();
  draft = snapshot.draft;
  photoRecord = snapshot.photo;
  messages.set(snapshot.letters,draft.openNote);
  if (draft.section === 'preview' && !draft.lastEdit) draft.lastEdit = messages.ready ? 'messages' : 'design';
  for (const key of fieldNames) { ui[key].value = draft[key]; validate(key); }
  showTheme();
  showSection();
  showPhoto();
  ui.editorScroll.scrollTop = 0;
  send('activate-draft');
  sendText();
  sendLetters();
  send('theme', draft.theme);
  if (!photoRecord) return;
  const version = photoVersion;
  const record = photoRecord;
  openPhotoBitmap(record.blob).then(async image => {
    try {
      const prepared = await preparePhoto(record, image);
      if (version === photoVersion) { renders = prepared; showPhoto(); }
    } finally { image.close?.(); }
  }).catch(() => { if (version === photoVersion) photoError('Не удалось восстановить фотографию.'); });
}

const initial = await database.load().catch(() => {
  if (window.parent !== window) window.parent.postMessage({type:'slovesto:editor-error',detail:'draft'},location.origin);
  status(server ? 'Черновик недоступен. Проверьте подключение или вход в аккаунт.' : 'Локальное хранилище недоступно', 'error');
  return server ? null : {draft:emptyDraft(), photo:null};
});
if (initial) {
  restoreDraft(initial);
  if (window.parent !== window) window.parent.postMessage({type:'slovesto:editor-ready'},location.origin);
  if (server) editorMain.inert = false;
  if (initial.manage) for (const link of [ui.manageDraft,ui.manageDraftMobile]) {
    link.href = '/p/manage/'+initial.manage;
    link.hidden = false;
  }
}
if (!ui.saveStatus.textContent) status('Хранится в этом браузере');
