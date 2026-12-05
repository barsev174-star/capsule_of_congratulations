import { draftDatabase, emptyDraft } from './personal-draft.js';
import { newNote } from './draft-letters.js';

const endpoint = location.pathname.replace(/\/runtime\/.*$/, '/server');
export const photoRightsVersion = 'personal-gift-photo-rights-v2';
export const photoRightsText = 'Вправе использовать фото для подарка. Необходимые разрешения получены.';
const actionKey = 'slovesto:personal:new';
const auth = (token) => ({Authorization:'Bearer '+token});
const editPath = (token) => '/p/edit/'+token;
const editUrl = (token) => new URL(editPath(token), location.origin).href;

function settingsFromServer(value) {
  if (!value) return emptyDraft();
  const {recipient,sender,title,theme} = value;
  return {...emptyDraft(),recipient,sender,title,theme};
}
const lettersFromServer = (value) => value && ({
  notes:value.notes.map((note,index) => ({...newNote(note.toy,index),...note})),
  main:value.main ?? {enabled:false,title:'',body:''},
});

async function fetchSnapshot(token) {
  const response = await fetch(endpoint,{headers:auth(token),cache:'no-store',referrerPolicy:'no-referrer'});
  if (!response.ok) throw new Error(response.status === 404 ? 'Редактор недоступен. Проверьте ссылку и вход в аккаунт.' : 'Сервер временно недоступен.');
  const result = await response.json();
  if (result.photo) {
    const file = await fetch(endpoint+'?photo=1',{headers:auth(token),cache:'no-store',referrerPolicy:'no-referrer'});
    if (!file.ok) throw new Error('Не удалось загрузить сохранённую фотографию.');
    result.photo.blob = await file.blob();
    result.photo.rightsAcceptance = photoRightsVersion;
  }
  return result;
}

async function start(creationKey) {
  let visit;
  try {
    const slug = location.pathname.match(/^\/api\/personal-gifts\/([a-z0-9-]+)\/runtime\//)?.[1];
    if (slug) visit = sessionStorage.getItem('slovesto:gift-visit:'+slug)?.split(':')[0];
  } catch { /* Optional analytics. */ }
  const response = await fetch(endpoint, {method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({creationKey,visit}), cache:'no-store', referrerPolicy:'no-referrer'});
  if (!response.ok) throw new Error('Не удалось создать подарок на сервере. Обновите страницу для повторной попытки.');
  return response.json();
}

function payload(state) {
  const {recipient,sender,title,theme} = state.draft;
  const notes = (state.letters?.notes ?? []).map(({toy,title,body})=>({toy,title,body}));
  const main = state.letters?.main ?? null;
  const photo = state.photo && {id:state.photo.id,crop:state.photo.crop,consent:state.photo.rightsAcceptance};
  const json = JSON.stringify({revision:state.revision,mutation:state.mutation,draft:{recipient,sender,title,theme,notes,main},photo});
  if (!state.photo || state.photo.id) return {body:json,contentType:'application/json'};
  const data = new FormData();
  data.set('draft',json);
  data.set('photo',state.photo.blob,'photo.webp');
  return {body:data};
}

const localSnapshot = (result) => ({
  id:result.id, revision:result.revision, manage:result.manage, expiresAt:result.expiresAt, checkoutLabel:result.checkoutLabel,
  draft:settingsFromServer(result.draft), letters:lettersFromServer(result.draft),
  photo:result.photo, dirty:false
});
const dirtyMessage = 'Изменения в браузере. Ожидаем подключения к серверу.';
const staleMessage = 'На сервере есть новая версия. Изменения сохранены в этом браузере.';
const offline = () => new Error(dirtyMessage);

export function createServerDraft(token, onStatus) {
  const local = draftDatabase();
  let current, sending, conflict = false, navigated = false;
  const cache = (value) => local.serverCache(token,value);
  async function flush() {
    if (sending) return sending;
    if (!current?.dirty) return;
    if (conflict) throw new Error(staleMessage);
    sending = (async () => {
      while (current.dirty) {
        const previous = current;
        const {body, contentType} = payload(previous);
        let response;
        try {
          response = await fetch(endpoint,{method:'PUT',body,headers:{...auth(token),...(contentType ? {'Content-Type':contentType} : {})},
            cache:'no-store',referrerPolicy:'no-referrer'});
        } catch { throw offline(); }
        if (response.status === 409) {
          conflict = true;
          const result = await response.json().catch(() => ({}));
          throw new Error(result.error || staleMessage);
        }
        if (!response.ok) {
          const message = (await response.json().catch(()=>({}))).error;
          throw new Error(message || 'Сервер пока не подтвердил сохранение. Черновик остался в браузере.');
        }
        const result = await response.json();
        if (current.photo && previous.photo?.blob === current.photo.blob) {
          current = {...current,photo:{...current.photo,id:result.photo?.id}};
        }
        const dirty = current.draft !== previous.draft || current.letters !== previous.letters || current.photo?.blob !== previous.photo?.blob
          || current.photo?.crop !== previous.photo?.crop;
        current = {...current,revision:result.revision,expiresAt:result.expiresAt,checkoutLabel:result.checkoutLabel,dirty};
        await cache(current);
      }
    })().finally(()=>{sending=undefined;});
    return sending;
  }

  function retrySave() {
    if (!current?.dirty) return;
    flush().then(()=>onStatus('✓ Черновик сохранён на сервере','saved'), error=>onStatus(error.message,'error'));
  }
  window.addEventListener('online', retrySave);
  window.addEventListener('focus', retrySave);

  async function create(snapshot) {
    const migration = Boolean(snapshot);
    if (snapshot?.photo && snapshot.photo.rightsAcceptance !== photoRightsVersion) {
      if (!window.confirm(photoRightsText)) return current;
      snapshot = {...snapshot,photo:{...snapshot.photo,rightsAcceptance:photoRightsVersion}};
    }
    const key = migration ? snapshot.id : sessionStorage.getItem(actionKey) || crypto.randomUUID();
    if (!migration) sessionStorage.setItem(actionKey,key);
    const result = await start(key);
    if (snapshot && result.revision === 0) {
      const initial = {...localSnapshot(result), draft:snapshot.draft, letters:snapshot.letters,
        photo:snapshot.photo && {...snapshot.photo,id:undefined},dirty:true,mutation:crypto.randomUUID()};
      await local.serverCache(result.edit,initial);
      const adapter=createServerDraft(result.edit,onStatus);
      await adapter.load();
      await adapter.flush();
    }
    if (migration) await local.markMigrated(snapshot.id);
    sessionStorage.removeItem(actionKey);
    navigated = true;
    window.top.location.replace(editUrl(result.edit));
    return null;
  }

  async function load(selected) {
    if (selected) return create(await local.load(selected));
    if (token === 'new') {
      const legacy = await local.load().catch(()=>null);
      const available=legacy && (legacy.photo || legacy.letters?.notes?.some(n=>n.body) || [legacy.draft.recipient,legacy.draft.title,legacy.draft.sender].some(Boolean));
      if (available && !await local.isMigrated(legacy.id) && window.confirm('Перенести последний черновик из этого браузера в Slovesto?')) {
        const imported=await create(legacy);
        if (navigated) return imported;
      }
      return create();
    }
    const saved = await cache();
    const stored = saved && (!saved.expiresAt || Date.parse(saved.expiresAt)>Date.now()) ? saved : null;
    let remote;
    try {
      remote = await fetchSnapshot(token);
    } catch (error) {
      if (error instanceof TypeError && stored) {
        current = stored;
        onStatus(dirtyMessage, 'error');
        return current;
      }
      throw error;
    }
    if (stored?.dirty) {
      current = {...stored,manage:remote.manage,checkoutLabel:remote.checkoutLabel};
      if (remote.revision > current.revision + 1) conflict = true;
      flush().then(()=>onStatus('✓ Черновик сохранён на сервере','saved'), error=>onStatus(error.message,'error'));
    } else {
      current = localSnapshot(remote);
      if (stored) current.draft = {...current.draft,section:stored.draft.section,lastEdit:stored.draft.lastEdit,openNote:stored.draft.openNote};
      await cache(current);
      onStatus('✓ Черновик сохранён на сервере','saved');
    }
    return current;
  }

  async function write(key, value) {
    if (!current || navigated) throw new Error('Сначала дождитесь загрузки черновика.');
    const field = key === 'settings' ? 'draft' : key;
    if (key === 'photo' && value?.blob === current.photo?.blob) value = value && {...value,id:current.photo?.id};
    current = {...current,[field]:value,dirty:true,mutation:crypto.randomUUID()};
    await cache(current);
    await flush();
  }

  async function restoreServerVersion() {
    const snapshot = await fetchSnapshot(token);
    if (current?.dirty) {
      await local.create();
      await local.write('settings',current.draft);
      await local.write('letters',current.letters);
      await local.writePhoto(current.photo && {...current.photo,id:undefined});
    }
    current = localSnapshot(snapshot);
    conflict = false;
    await cache(current);
    return current;
  }

  return {load,create,flush,write,restoreServerVersion,
    writePhoto:(value) => write('photo',value),
    list:async () => (await local.list(true)).filter(item=>!item.migrated),
  };
}
