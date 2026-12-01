import {emptyLetters, hasText, letterReadiness, limitLetter, mainLimit, maxLetters, minLetters, newNote, nextToy, shortLimit, textLength, titleLimit, toys} from './draft-letters.js';

export function lettersEditor(ui, {save, sample, saveOpen}) {
  let model, choosing, pendingRemoval, returnFocus, expanded, mainOpen, missingAttempt;
  const revealedTitles = new Set();
  const toyNames = toys.map((name, i) => ({1:'Снежинка',3:'Оленёнок',6:'Колокольчик'})[i] ?? name);
  const image = (img,toy) => { img.loading='lazy';img.src=`assets/ornament-thumb-${toy}.webp`; };
  const cardFor = id => ui.noteList.querySelector(`[data-note-id="${id}"]`);
  const counter = (output,text,limit) => { output.textContent=`${textLength(text)} / ${limit}`; };
  function copyInput(input,note,key,limit,update) {
    input.value = note[key];
    const onEdit = () => {
      const value = limitLetter(input.value,limit);
      if (input.value !== value) input.value=value;
      note[key]=value;
      update();
      change();
    };
    input.addEventListener('input',event=>{if(!event.isComposing)onEdit();});
    input.addEventListener('compositionend',onEdit);
  }
  function updateProgress() {
    const {filled, hasMain, ready} = letterReadiness(model);
    ui.letterCount.textContent = `В игрушках: ${filled} из ${maxLetters}`;
    ui.letterProgress.max = minLetters;
    ui.letterProgress.value = ready ? minLetters : filled;
    ui.letterRequirement.textContent = hasMain ? 'Главное письмо готово. Послания в игрушках можно добавить по желанию.'
      : ready ? 'Послания готовы к просмотру.' : 'Для предпросмотра заполните главное письмо или не менее трёх посланий в игрушках.';
    ui.letterRequirement.classList.toggle('error', missingAttempt && !ready);
  }
  function change() {
    updateProgress();
    save(model);
  }
  function setExpanded(id, keepInView = false) {
    expanded = id;
    for (const card of ui.noteList.children) {
      const open = card.dataset.noteId === id;
      card.querySelector('[data-note="fields"]').hidden = !open;
      card.querySelector('[data-note="toggle"]').setAttribute('aria-expanded', String(open));
    }
    saveOpen(id);
    if (keepInView) cardFor(id)?.querySelector('[data-note="toggle"]').scrollIntoView({block:'nearest'});
  }

  function render() {
    ui.noteList.replaceChildren(...model.notes.map((note,index) => {
      const card = ui.noteTemplate.content.firstElementChild.cloneNode(true);
      card.dataset.noteId=note.id;
      const local=key=>card.querySelector(`[data-note="${key}"]`);
      local('name').textContent = `Послание ${index + 1}`;
      image(local('image'),note.toy);
      local('toy').textContent=toyNames[note.toy-1];
      const fields=local('fields'), toggle=local('toggle');
      fields.id = `message-${note.id}`;
      fields.hidden = expanded !== note.id;
      toggle.setAttribute('aria-expanded', String(!fields.hidden));
      toggle.setAttribute('aria-controls', fields.id);
      toggle.addEventListener('click', () => setExpanded(expanded === note.id ? null : note.id, true));
      const body=local('body'), title=local('title');
      const update=()=>{
        const filled=hasText(note);
        counter(local('count'),note.body,shortLimit);
        local('sample').disabled = !filled;
        local('check').hidden = !filled;
        local('excerpt').textContent = filled ? (note.title.trim() || note.body.trim()).replace(/\s+/g,' ') : 'Не заполнено';
      };
      const showTitle = () => {
        const visible = note.title.trim() || revealedTitles.has(note.id);
        local('titleField').hidden = !visible;
        local('addTitle').hidden = !!visible;
      };
      local('addTitle').addEventListener('click', () => {
        revealedTitles.add(note.id);
        showTitle();
        title.focus();
      });
      copyInput(title,note,'title',titleLimit,update);
      copyInput(body,note,'body',shortLimit,update);
      showTitle();
      update();
      local('change').setAttribute('aria-label',`Изменить игрушку для послания ${index+1}`);
      local('change').addEventListener('click',()=>{
        choosing=note; returnFocus=local('change');
        renderToys(); ui.toyDialog.showModal();
      });
      local('sample').addEventListener('click',()=>sample(note.toy));
      local('remove').setAttribute('aria-label',`Удалить послание ${index+1}`);
      local('remove').addEventListener('click',()=>{
        if (hasText(note) || note.title.trim()) {
          pendingRemoval=note;ui.removeLetterDialog.showModal();
        } else remove(note);
      });
      return card;
    }));
    ui.addLetter.hidden = model.notes.length >= maxLetters;
    updateProgress();
  }

  function renderMain() {
    const {enabled, title, body} = model.main;
    ui.mainFields.hidden = !enabled || !mainOpen;
    ui.mainHint.hidden = enabled;
    ui.expandMain.hidden = !enabled;
    ui.expandMain.setAttribute('aria-expanded', String(mainOpen));
    ui.expandMain.setAttribute('aria-label', mainOpen ? 'Свернуть главное письмо' : 'Раскрыть главное письмо');
    ui.toggleMain.hidden = enabled && !mainOpen;
    ui.toggleMain.className = enabled ? 'text-button subtle' : 'slv-button slv-button--secondary';
    ui.toggleMain.textContent = enabled ? 'Отключить главное письмо' :
      title || body ? 'Вернуть главное письмо' : 'Добавить главное письмо';
    ui.mainSafe.hidden = enabled || !(title || body);
    ui.mainTitle.value = title;
    ui.mainBody.value = body;
    ui.mainTitleField.hidden = !title && !revealedTitles.has('main');
    ui.addMainTitle.hidden = !ui.mainTitleField.hidden;
    counter(ui.mainCount,body,mainLimit);
  }

  function remove(note) {
    model.notes=model.notes.filter(item=>item!==note);
    model.notes.forEach((item,index)=>{item.position=index;});
    revealedTitles.delete(note.id);
    setExpanded(null);
    render();change();
    ui.addLetter.focus();
  }

  function assign(toy, occupant) {
    if (occupant) occupant.toy = choosing.toy;
    choosing.toy = toy;
    const id = choosing.id;
    ui.toyDialog.close();
    render();change();
    cardFor(id).querySelector('[data-note="change"]').focus();
  }

  function renderToys() {
    ui.swapConfirm.hidden=true;
    ui.toyList.replaceChildren(...toyNames.map((name,index)=>{
      const toy = index+1, current=choosing.toy===toy;
      const occupant=model.notes.find(note=>note!==choosing && note.toy===toy);
      const button=document.createElement('button');
      button.type='button';
      button.dataset.toy=toy;
      button.setAttribute('aria-pressed',String(current));
      const icon=document.createElement('img');
      icon.alt='';image(icon,toy);
      const text=document.createElement('span');
      text.textContent=name;
      text.className='toy-name';
      const status=document.createElement('small');
      status.textContent=current?'✓ Выбрана':occupant?`Послание ${occupant.position+1} · обмен`:'';
      button.append(icon,text,status);
      button.addEventListener('click',()=>{
        if (current) { ui.toyDialog.close();return; }
        if (!occupant) { assign(toy);return; }
        ui.swapMessage.textContent=`Поменять игрушки у посланий ${choosing.position+1} и ${occupant.position+1}?`;
        ui.swapConfirm.hidden=false;
        ui.confirmSwap.onclick=()=>assign(toy,occupant);
        ui.confirmSwap.focus();
      });
      return button;
    }));
  }

  ui.closeToys.addEventListener('click',()=>ui.toyDialog.close());
  ui.cancelSwap.addEventListener('click',()=>{ui.swapConfirm.hidden=true;ui.toyList.querySelector('[aria-pressed="true"]').focus();});
  ui.toyDialog.addEventListener('close',()=>{if(returnFocus?.isConnected)returnFocus.focus();});
  ui.cancelRemoveLetter.addEventListener('click',()=>ui.removeLetterDialog.close());
  ui.confirmRemoveLetter.addEventListener('click',()=>{
    ui.removeLetterDialog.close();remove(pendingRemoval);
  });
  ui.addLetter.addEventListener('click',()=>{
    if (model.notes.length>=maxLetters) return;
    const note=newNote(nextToy(model.notes),model.notes.length);
    model.notes.push(note);setExpanded(note.id);render();change();
    cardFor(note.id).querySelector('textarea').focus();
  });
  ui.toggleMain.addEventListener('click',()=>{
    model.main.enabled=!model.main.enabled;mainOpen=model.main.enabled;renderMain();change();
    if (model.main.enabled) ui.mainBody.focus();
    else ui.toggleMain.focus();
  });
  ui.writeMainOnly.addEventListener('click', () => {
    model.main.enabled = true;
    mainOpen = true;
    renderMain();
    change();
    ui.mainBody.focus();
  });
  ui.expandMain.addEventListener('click', () => { mainOpen=!mainOpen;renderMain(); });
  ui.addMainTitle.addEventListener('click', () => {
    revealedTitles.add('main');
    renderMain();
    ui.mainTitle.focus();
  });
  for (const [input,key,limit] of [[ui.mainTitle,'title',titleLimit],[ui.mainBody,'body',mainLimit]]) {
    function edit() {
      model.main[key]=input.value=limitLetter(input.value,limit);
      counter(ui.mainCount,model.main.body,mainLimit);change();
    }
    input.addEventListener('input',event=>{if(!event.isComposing)edit();});
    input.addEventListener('compositionend',edit);
  }
  return {
    set(value, openId) {
      model=value??emptyLetters();
      missingAttempt=false;
      expanded=openId===null || model.notes.some(note=>note.id===openId) ? openId : model.notes[0]?.id;
      mainOpen=model.main.enabled && !hasText(model.main);
      revealedTitles.clear();
      render();
      renderMain();
    },
    get model() { return model; },
    get ready() { return letterReadiness(model).ready; },
    focusCurrent() { cardFor(expanded)?.querySelector('[data-note="toggle"]').focus({preventScroll:true}); },
    showMissing() {
      missingAttempt=true;
      updateProgress();
      if (model.main.enabled && !hasText(model.main)) {
        mainOpen = true;
        renderMain();
        ui.mainBody.focus();
        return;
      }
      const empty=model.notes.find(note=>!hasText(note));
      if (empty) setExpanded(empty.id,true);
      (empty ? cardFor(empty.id).querySelector('textarea') : ui.writeMainOnly).focus();
    },
  };
}
