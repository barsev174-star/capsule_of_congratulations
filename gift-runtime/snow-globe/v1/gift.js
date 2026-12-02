const clamp = value => Math.min(1, Math.max(0, value));
const sweeten = value => { const t = clamp(value); return t * t * (3 - 2 * t); };

export function giftProgress(config, storage) {
  const visited = new Set();
  let finished = false;
  try {
    const saved = storage?.load(config.id);
    if (Array.isArray(saved?.visited)) {
      for (const id of saved.visited) if (config.letters.has(id)) visited.add(id);
    }
    finished = visited.size === config.letters.size && saved?.finished === true;
  } catch {}
  function save() {
    try { storage?.save(config.id, { visited: [...visited], finished }); } catch {}
  }
  return {
    has: id => visited.has(id),
    add(id) { if (config.letters.has(id) && !visited.has(id)) { visited.add(id); save(); } },
    get count() { return visited.size; },
    get allRead() { return visited.size === config.letters.size; },
    get finished() { return finished; },
    finish() { if (!finished && this.allRead) { finished = true; save(); return true; } return false; },
    reset() {
      visited.clear(); finished = false;
      try { storage?.clear(config.id); } catch {}
    },
  };
}

function modal(dialog, controls, focus, reduced, onDismiss) {
  let target, timer, backdropPressed;
  function open() {
    if (dialog.open) return;
    target = document.activeElement;
    backdropPressed = false;
    dialog.showModal();
    focus();
  }
  function close() {
    if (!dialog.open || timer !== undefined) return;
    dialog.classList.add('closing');
    timer = setTimeout(() => {
      timer = undefined;
      dialog.close();
      dialog.classList.remove('closing');
      if (target?.isConnected) target.focus({ preventScroll: true });
      onDismiss?.();
    }, reduced() ? 0 : 180);
  }
  for (const control of controls) control.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  function onBackdrop(event) {
    const box = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom);
  }
  dialog.addEventListener('pointerdown', event => { backdropPressed = onBackdrop(event); });
  dialog.addEventListener('click', event => {
    if (backdropPressed && onBackdrop(event)) close();
    backdropPressed = false;
  });
  return { open, get active() { return dialog.open; } };
}

export function wirePhotoViewer(ui, {reduced, freezeCamera, resumeCamera}) {
  const dialog = modal(ui.giftPhotoDialog, [ui.closePhoto],
    () => ui.closePhoto.focus({preventScroll:true}), reduced, resumeCamera);
  return {
    get active() { return dialog.active; },
    open(url, title) {
      if (dialog.active || !url) return;
      freezeCamera();
      ui.giftPhotoImage.src = url;
      ui.giftPhotoImage.alt = title;
      ui.giftPhotoTitle.textContent = title;
      dialog.open();
    },
  };
}

function flyingLetter(ui, { reduced, anchor, sceneEdges, onClose, onReturn }) {
  const dialog = ui.giftLetter;
  let flight, phase, source, backdropDown;
  const scroll = ui.letterScroll;
  function scrollEdges() {
    scroll.toggleAttribute('data-above', scroll.scrollTop > 1);
    scroll.toggleAttribute('data-below', scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop > 1);
  }
  scroll.addEventListener('scroll', scrollEdges, {passive:true});
  new ResizeObserver(scrollEdges).observe(scroll);
  function layout() {
    const choice = ui.letterLayout.value;
    const desktop = innerWidth > 900 && choice === 'c';
    const edge = desktop ? sceneEdges() : null;
    const left = edge ? edge.left-58 : 0, right = edge ? innerWidth-edge.right-58 : 0;
    const available = Math.max(left,right);
    const side = available >= (source === 'main' ? 450 : 340);
    dialog.dataset.layout = side ? (left>=right ? 'side-left' : 'side-right') : choice;
    if (side) dialog.style.setProperty('--letter-side-width',`${Math.min(source === 'main' ? 545 : 455,available)}px`);
  }
  function transform(dx, dy, scale) { return `translate(${dx}px,${dy}px) scale(${scale})`; }
  function drawnBox() { return {rect:dialog.getBoundingClientRect(), opacity:Number(getComputedStyle(dialog).opacity)}; }
  function run(next, from, duration) {
    const prior = flight;
    flight = undefined;
    prior?.cancel();
    layout();
    const rect=dialog.getBoundingClientRect();
    const fromPoint=anchor(source) ?? { x:innerWidth/2, y:innerHeight/2 };
    const center = { x:rect.x+rect.width/2, y:rect.y+rect.height/2 };
    const x = Math.min(innerWidth-14,Math.max(14,fromPoint.x))-center.x;
    const y = Math.min(innerHeight-14,Math.max(14,fromPoint.y))-center.y;
    const mini = transform(x,y,Math.min(.11,36/rect.width));
    const box=from?.rect;
    const start = box ? transform(box.x+box.width/2-center.x,box.y+box.height/2-center.y,box.width/rect.width) : undefined;
    const opening = next==='opening';
    const frames = opening ? [
      { transform:start ?? mini, opacity:from?.opacity ?? .43 },
      { transform:transform(x*.65,y*.65-18,.32), opacity:.92, offset:.37 },
      { transform:'none', opacity:1 },
    ] : [
      { transform:start ?? 'none', opacity:from?.opacity ?? 1 },
      { transform:transform(x*.58,y*.58-16,.38), opacity:.9, offset:.64 },
      { transform:mini, opacity:0 },
    ];
    if (from) frames.splice(1,1);
    const easing = opening ? 'cubic-bezier(.36,.02,.22,1)' : 'cubic-bezier(.38,.04,.70,.92)';
    const animation = dialog.animate(frames,{ duration, easing, fill:'both' });
    flight = animation;
    animation.finished.then(()=>{
      if (flight!==animation) return;
      flight=undefined;
      if (opening) { animation.cancel(); setPhase('reading'); }
      else { finish(); animation.cancel(); }
    }).catch(()=>{});
  }
  function setPhase(next) { phase=next; dialog.dataset.phase=next; }
  function finish() {
    setPhase('idle');
    const restoreFocus = onClose();
    dialog.close();
    restoreFocus?.();
  }
  function close() {
    if (!dialog.open || phase==='closing') return;
    onReturn();
    if (reduced()) { finish(); return; }
    const from=phase==='opening' ? drawnBox() : undefined;
    setPhase('closing');
    run('closing',from,from?330:410);
  }
  for (const button of [ui.closeLetter,ui.letterContinue]) button.addEventListener('click',close);
  dialog.addEventListener('cancel',event=>{ event.preventDefault(); close(); });
  const outside = event => {
    const r = dialog.getBoundingClientRect();
    return event.target===dialog && (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom);
  };
  dialog.addEventListener('pointerdown',event=>{ backdropDown=outside(event); });
  dialog.addEventListener('click',event=>{ if (backdropDown && outside(event)) close(); backdropDown=false; });
  let resizeFrame;
  window.addEventListener('resize',()=>{
    if (!dialog.open || resizeFrame!==undefined) return;
    resizeFrame=requestAnimationFrame(()=>{
      resizeFrame=undefined;
      if (!dialog.open) return;
      if (!flight) { layout(); return; }
      const remaining=flight.effect.getTiming().duration-(flight.currentTime ?? 0);
      run(phase,drawnBox(),Math.max(100,remaining));
    });
  });
  return {
    abort() {
      const prior = flight;
      flight = undefined;
      prior?.cancel();
      if (dialog.open) dialog.close();
      setPhase('idle');
    },
    open(id) {
      source=id;
      dialog.dataset.main=String(id==='main');
      backdropDown=false;
      layout();
      dialog.showModal();
      scroll.scrollTop=0;
      scrollEdges();
      setPhase(reduced()?'reading':'opening');
      if (!reduced()) run('opening',undefined,740);
    },
    get phase() { return phase ?? 'idle'; },
  };
}

export function wireGift({ config, ui, ornaments, recipient, draft = false, progressStorage, reduced, startFinale, mayInteract, freezeCamera, resumeCamera, anchor, sceneEdges, onChange, restart, sound, onSampleClose, onOpen, onCompleted }) {
  const progress = giftProgress(config, progressStorage);
  let ids = [...config.letters.keys()];
  let buttons, running = !draft;
  let pending = null;
  let lift = 0;
  let restoredFocus;
  let fadingProgress = false;
  const keepLid = () => ui.lidMode.value==='stay';
  const initialHint = ui.giftHint.textContent;
  if (recipient) {
    document.body.classList.add('recipient-mode');
    ui.giftHeading.hidden = false;
    ui.giftBrand.hidden = draft;
    ui.giftTitle.textContent = config.address;
    ui.giftRecipient.hidden = true;
    ui.giftSender.textContent = config.senderLine;
    if (!draft) document.title = `${config.title} · Slovesto`;
  }
  ui.giftKeyboard.hidden = recipient;

  function sync() {
    const total=ids.length;
    if (draft) ornaments.setState('decorative',0);
    for (const [index,id] of ids.entries()) {
      const read = running && progress.has(id);
      ornaments.setState(read ? 'opened' : 'unread', id);
      const label = `${read ? 'Перечитать' : 'Открыть'} · ${ornaments.ornaments[id - 1].group.name}`;
      buttons[index].setAttribute('aria-label',label);
      buttons[index].title = label;
      buttons[index].classList.toggle('read',read);
    }
    if (!fadingProgress) syncProgress();
    onChange(running && total ? progress.count / total : 0);
  }
  function syncProgress() {
    const total = ids.length;
    const next = mainAvailable();
    ui.giftProgressPanel.hidden = !recipient || !running || (total === 0 && !config.main);
    ui.giftSteps.hidden = next || total === 0;
    ui.giftNext.hidden = !recipient || !next;
    ui.giftProgress.dataset.next = String(next);
    ui.giftProgress.hidden = total === 0;
    ui.giftProgress.textContent = next ? 'Остался главный подарок' : `Открыто ${progress.count} из ${total}`;
    ui.giftRestart.hidden = draft || !recipient || !running || (progress.count === 0 && !progress.finished);
    const remaining = total - progress.count;
    if (progress.finished) ui.giftHint.textContent = 'Теперь все огоньки горят для тебя';
    else if (next) ui.giftHint.textContent = total === 0 ? 'Под ёлкой тебя ждёт особенное письмо' : 'Он ждёт тебя под ёлкой';
    else if (progress.count === 0) ui.giftHint.textContent = initialHint;
    else ui.giftHint.textContent = remaining === 1 ? 'Осталось одно послание. Коснись мерцающей игрушки' :
      `Осталось ${remaining} ${remaining < 5 ? 'послания' : 'посланий'}. Ищи мерцающие игрушки`;
  }
  function mainAvailable() { return running && !!config.main && progress.allRead && !progress.finished; }

  function dismissLetter() {
    const opened = pending?.id;
    if (opened === undefined) return;
    const focus = restoredFocus;
    const wasReady = mainAvailable();
    const sample = pending.sample;
    pending = null;
    if (sample) return ()=>{
      if(focus?.getClientRects().length)focus.focus({preventScroll:true});
      resumeCamera();
      onSampleClose?.();
    };
    if (opened !== 'main') progress.add(opened);
    const shouldStart = (opened === 'main' || (!config.main && progress.allRead)) && progress.finish();
    // Keep the visible controls in place while the immersive panel fades out.
    if (shouldStart && recipient) fadingProgress = true;
    sync();
    if (shouldStart) { startFinale(); onCompleted?.(); }
    else if (!wasReady && mainAvailable()) sound?.play('main_ready');
    return ()=>{
      const next = recipient && mainAvailable() && ui.giftSteps.contains(focus) ? ui.giftNext : focus;
      if (next?.getClientRects().length && !next.closest('[inert]')) next.focus({preventScroll:true});
      resumeCamera();
    };
  }
  const letter = flyingLetter(ui,{reduced,anchor,sceneEdges,onClose:dismissLetter,onReturn:()=>{
    if (pending) pending.returning = performance.now();
    if (!pending?.sample) { sound?.stopCue();sound?.unlock(); }
  }});
  const photo = wirePhotoViewer(ui, {reduced, freezeCamera, resumeCamera:draft ? undefined : resumeCamera});
  ui.giftRestart.addEventListener('click',()=>{ if (!pending) ui.restartDialog.showModal(); });
  ui.cancelRestart.addEventListener('click',()=>ui.restartDialog.close());
  ui.confirmRestart.addEventListener('click',()=>{
    ui.restartDialog.close();
    if (restart() !== false) ui.shot.focus({preventScroll:true});
  });
  function rebuild() {
    buttons = ids.map(id => {
      const button = document.createElement('button');
      button.type = 'button';
      if (recipient) {
        button.className = 'gift-step';
        button.dataset.ornament = id;
        const ball = document.createElement('span');
        ball.className = 'progress-bauble';
        ball.setAttribute('aria-hidden','true');
        button.append(ball);
      } else button.textContent = ornaments.ornaments[id - 1].group.name;
      button.addEventListener('click', () => request(id));
      return button;
    });
    (recipient ? ui.giftSteps : ui.giftKeyboard).replaceChildren(...buttons);
  }
  ui.giftNext.addEventListener('click', () => request('main'));
  rebuild();
  sync();

  function request(id, sample = draft && !running) {
    if (pending || photo.active || ui.restartDialog.open || !mayInteract()) return false;
    if (id === 'main' ? !mainAvailable() : !config.letters.has(id)) return false;
    restoredFocus = document.activeElement;
    freezeCamera();
    pending = { id, start: performance.now(), shown: false, sample };
    if (!sample) onOpen?.();
    if (!sample) sound?.play(id === 'main' ? 'main_open' : `ornament_0${id}`);
    return true;
  }
  function openPhoto(url, title) {
    if (!pending) photo.open(url, title);
  }
  function showLetter() {
    const content = pending.id === 'main' ? config.main : config.letters.get(pending.id);
    ui.letterAddress.textContent = config.address;
    ui.letterTitle.textContent = content.title;
    ui.letterTitle.hidden = !content.title;
    if (content.title) {
      ui.giftLetter.setAttribute('aria-labelledby','letterTitle');
      ui.giftLetter.removeAttribute('aria-label');
    } else {
      ui.giftLetter.removeAttribute('aria-labelledby');
      ui.giftLetter.setAttribute('aria-label',pending.id==='main'?'Главное письмо':'Послание');
    }
    ui.letterSignature.textContent = config.sender;
    ui.letterText.replaceChildren(...content.paragraphs.map(text => Object.assign(document.createElement('p'), { textContent:text })));
    pending.shown = true;
    letter.open(pending.id);
  }

  return {
    progress, request, openPhoto, mainAvailable,
    hasLetter: id => config.letters.has(id),
    update(letters, main) {
      config.letters=letters;
      config.main=main;
      const next=[...letters.keys()];
      if (next.length!==ids.length || next.some((id,index)=>id!==ids[index])) {
        ids=next;
        rebuild();
      }
    },
    cancelSample() {
      if (!pending?.sample) return;
      pending=null;
      letter.abort();
      resumeCamera();
    },
    setRunning(value) {
      if (running===value) return;
      running=value;
      if (pending) { pending=null;letter.abort();resumeCamera(); }
      sync();
    },
    get locked() { return !!pending || photo.active || ui.restartDialog.open; },
    step(now) {
      const age = pending ? Math.max(0, (now - pending.start) / 1000) : 0;
      const main = pending?.id === 'main';
      const quiet = reduced();
      const returning = pending?.returning===undefined ? null : (now-pending.returning)/1000;
      lift = main ? (quiet ? 1 : sweeten((age-.07)/.56)) : Number(progress.finished && !!config.main && keepLid());
      if (main && returning!==null && !keepLid()) lift *= 1-sweeten((returning-.08)/.39);
      const pulse = pending && !main && !quiet ? Math.sin(clamp(age / .82) * Math.PI) : 0;
      if (pending && !pending.shown && age >= (quiet ? .04 : main ? .59 : .20)) showLetter();
      return { id: main ? null : pending?.id, age, pulse, lift, main, ready: mainAvailable(), afterglow:progress.finished && !!config.main };
    },
    setFinaleMode(mode,phase,kind) {
      if (fadingProgress && mode !== 'playing') {
        fadingProgress = false;
        syncProgress();
      }
      const visible = recipient && running && progress.finished && mode === 'complete';
      if (ui.giftReplay.hidden === visible) ui.giftReplay.hidden = !visible;
      const label = reduced() ? 'Посмотреть финал со снегом' : 'Повторить финал';
      if (ui.giftReplay.textContent!==label) ui.giftReplay.textContent=label;
      if (ui.giftShake.hidden === visible) ui.giftShake.hidden = !visible;
      if (recipient && running && progress.finished && !fadingProgress) {
        const snowing = kind==='shake' || phase==='lift' || phase==='swirl' || phase==='settle';
        const hint = mode === 'playing' ? (snowing ? 'Снег кружится в шаре' : 'Смотри, как загораются огоньки') : 'Теперь все огоньки горят для тебя';
        if (ui.giftHint.textContent !== hint) ui.giftHint.textContent = hint;
      }
    },
    reset() {
      if (pending) { letter.abort();resumeCamera(); }
      pending = null;
      fadingProgress = false;
      progress.reset();
      ui.giftReplay.hidden = true;
      ui.giftShake.hidden = true;
      sync();
    },
    info: () => ({ id:config.id, count:progress.count, total:ids.length, finished:progress.finished,
      main:!!config.main, mainAvailable:mainAvailable(), pending:pending?.id ?? null, letter:letter.phase, lift }),
  };
}
