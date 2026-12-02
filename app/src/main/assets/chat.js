'use strict';
(() => {
  const models = [
    ['deepseek-chat', 'DeepSeek V4 Flash · 对话'],
    ['deepseek-reasoner', 'DeepSeek V4 Flash · 推理'],
    ['qwen', 'Qwen3.8-27B']
  ];
  const defaultService = 'https://models.sjtu.edu.cn/api/v1';
  const prefix = user => 'canvas-chat:1:' + encodeURIComponent(String(user)) + ':';
  const threadKey = page => prefix(page.user) + encodeURIComponent(String(page.course)) + ':';
  const accountKey = user => prefix(user) + 'active';
  function accountLease(storage, user) {
    try {
      const name = accountKey(user);
      let value = storage.getItem(name);
      if (!value) {
        value = Date.now() + '-' + Math.random().toString(36).slice(2);
        storage.setItem(name, value);
      }
      return () => storage.getItem(name) === value;
    } catch (_) { return () => true; }
  }
  const historyLimit = 24;
  const textLimit = 12000;

  function thread(storage, key) {
    const turns = [];
    for (let i = 0; i < storage.length; i++) {
      const id = storage.key(i);
      if (!id || !id.startsWith(key)) continue;
      try {
        const turn = JSON.parse(storage.getItem(id));
        if (turn && typeof turn.question === 'string' && typeof turn.answer === 'string') turns.push({ ...turn, id });
      } catch (_) { /* A damaged local entry can be skipped independently. */ }
    }
    return turns.sort((a, b) => a.id.localeCompare(b.id));
  }

  function appendTurn(storage, key, turn) {
    const id = Date.now() + '-' + Math.random().toString(36).slice(2);
    storage.setItem(key + id, JSON.stringify(turn));
    const turns = thread(storage, key);
    for (const old of turns.slice(0, -historyLimit)) storage.removeItem(old.id);
  }

  function historyMessages(turns, question) {
    const messages = [];
    for (const turn of turns.slice(-4)) {
      messages.push({ role: 'user', content: turn.question.slice(0, 4000) });
      messages.push({ role: 'assistant', content: turn.answer.slice(0, 4000) });
    }
    messages.push({ role: 'user', content: question });
    return messages;
  }

  function attachment(raw, model) {
    const title = String(raw?.title || '当前资料').trim().slice(0, 240);
    const text = String(raw?.text || '').trim().slice(0, textLimit);
    const picture = typeof raw?.image === 'string' && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(raw.image);
    if (!text && !picture) throw Error(raw?.hint || '当前资料没有可发送的正文或画面，可取消附上资料后提问。');
    if (picture && !text && model !== 'qwen') throw Error('当前资料只有画面。请选择 Qwen3.8-27B 发送图片，或取消附上资料。');
    const selected = { title, text };
    if (picture && model === 'qwen') selected.image = raw.image;
    return selected;
  }

  async function buildRequest(model, question, turns, include, readContext) {
    const payload = {model, messages:historyMessages(turns, question)};
    if (include) payload.context = attachment(await readContext(model), model);
    return payload;
  }

  function element(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function control(label, cls, click) {
    const button = element('button', cls, label);
    button.type = 'button';
    button.addEventListener('click', click);
    return button;
  }

  function settings(host, call) {
    const section = element('div', 'chat-config box');
    host.append(section);
    let load = 0;
    async function paint() {
      const epoch = ++load;
      section.replaceChildren(element('p', 'hint', '正在读取 AI 设置…'));
      try {
        const config = await call('aiConfig');
        if (epoch !== load) return;
        section.replaceChildren();
        if (config.local && !config.editable) {
          section.append(element('p', '', config.configured ? '已连接本机 AI 服务' : '本机 AI 服务尚未配置'),
            element('p', 'hint', config.configured ? '可在课程和资料页面打开 AI 助教。' : '在服务端 .env 填写 AI 服务地址和密钥后重启服务。'));
          return;
        }
        const mode = element('select');
        mode.setAttribute('aria-label', 'AI 连接方式');
        mode.append(new Option('交大 AI 密钥', 'school'));
        if (!config.local) mode.append(new Option('自建 Canvas Helper 服务', 'relay'));
        mode.value = !config.url || config.url.replace(/\/+$/, '') === defaultService ? 'school' : 'relay';
        const status = element('p', 'hint', config.managed ? '当前使用服务端提供的模型，也可以使用自己的交大 AI 密钥。' :
          config.configured ? '已配置个人 AI 连接。' : '连接后即可向课程助教提问。');
        status.setAttribute('role', 'status');
        const form = element('form');
        const urlLabel = element('label', '', '服务端地址');
        const url = element('input', 'field');
        url.type = 'url'; url.autocomplete = 'url'; url.placeholder = 'https://…';
        url.value = mode.value === 'relay' ? config.url : '';
        urlLabel.append(url);
        const credentialLabel = element('label');
        const credentialCaption = element('span');
        const token = element('input', 'field');
        token.type = 'password'; token.autocomplete = 'off'; token.required = true;
        token.spellcheck = false; token.autocapitalize = 'none';
        credentialLabel.append(credentialCaption, token);
        function modeChanged() {
          const relay = mode.value === 'relay';
          urlLabel.hidden = !relay; url.required = relay;
          credentialCaption.textContent = relay ? '服务配对码' : '交大 AI API 密钥';
          token.value = ''; token.placeholder = relay ? '输入服务端提供的配对码' : '输入 models.sjtu.edu.cn 个人密钥';
        }
        modeChanged(); mode.addEventListener('change', modeChanged);
        const save = element('button', 'btn', '保存连接'); save.type = 'submit';
        if (!config.local) form.append(mode);
        form.append(urlLabel, credentialLabel, status, save);
        if (!config.managed && config.configured) {
          const remove = control('移除个人密钥', 'text-btn', async () => {
            remove.disabled = true;
            try { await call('aiConfigure', {url:config.local ? defaultService : '',token:''}); await paint(); }
            catch (e) { status.textContent = e.message; remove.disabled = false; }
          });
          form.append(remove);
        }
        form.addEventListener('submit', async event => {
          event.preventDefault(); if (save.disabled) return;
          save.disabled = true;
          try {
            await call('aiConfigure', {url: mode.value === 'school' ? defaultService : url.value.trim(), token: token.value.trim()});
            token.value = ''; await paint();
          } catch (e) { status.textContent = e.message; }
          finally { save.disabled = false; }
        });
        section.append(form);
      } catch (e) {
        if (epoch === load) section.replaceChildren(element('p', 'hint', e.message), control('重试', 'text-btn', paint));
      }
    }
    paint();
  }

  function mount({ call, standalone = false, platform=()=>'web' }) {
    let storage;
    try { storage = window.localStorage; } catch (_) {}
    const inMemory = new Map();
    function conversation(key) {
      let saved = [];
      try { if (storage) saved = thread(storage, key); } catch (_) {}
      return saved.concat(inMemory.get(key) || []).slice(-historyLimit);
    }
    function remember(key, turn) {
      try {
        if (storage && !inMemory.has(key)) { appendTurn(storage, key, turn); return true; }
      } catch (_) {}
      inMemory.set(key, [...(inMemory.get(key) || []), turn].slice(-historyLimit));
      return false;
    }
    const root = element('div', 'course-chat' + (standalone ? ' standalone-chat' : ''));
    document.body.append(root);
    const trigger = control('问 AI', 'chat-launch', () => open());
    trigger.setAttribute('aria-label', '打开课程 AI 助教');
    trigger.setAttribute('aria-controls', 'course-chat-panel');
    const panel = element('section', 'chat-panel'); panel.id = 'course-chat-panel';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '课程 AI 助教');
    const header = element('header', 'chat-header');
    const identity = element('div');
    identity.append(element('h2', '', '课程 AI 助教'));
    const courseLabel = element('small'); identity.append(courseLabel);
    const collapse = control('收起', 'text-btn', () => close());
    header.append(identity, collapse);
    const transcript = element('div', 'chat-transcript');
    transcript.setAttribute('role', 'log'); transcript.setAttribute('aria-label', '对话记录');
    const form = element('form', 'chat-compose');
    const model = element('select'); model.setAttribute('aria-label', '选择 AI 模型');
    for (const [value, label] of models) model.append(new Option(label, value));
    const attachLine = element('label', 'chat-attach');
    const checkbox = element('input'); checkbox.type = 'checkbox';
    const attachCaption = element('span', '', '附上当前页面');
    attachLine.append(checkbox, attachCaption);
    const input = element('textarea');
    input.rows = 2; input.placeholder = '询问这门课的问题…'; input.maxLength = 4000;
    input.setAttribute('aria-label', '问题');
    const actions = element('div', 'chat-actions');
    const send = element('button', 'btn primary', '发送'); send.type = 'submit';
    actions.append(model, send);
    const feedback = element('p', 'chat-feedback'); feedback.setAttribute('role', 'status');
    const imageTools=element('div','chat-image-tools');
    const selectArea=control('框选页面','text-btn',()=>attachImage('crop'));
    const pasteImage=control('粘贴截图','text-btn',()=>attachImage('paste'));
    imageTools.append(selectArea,pasteImage);
    const imageDraft=element('div','chat-image-draft'),thumb=element('img'),imageCaption=element('span');
    thumb.alt='待发送的截图';
    const removeImage=control('移除','text-btn',()=>{picture=null;draw();});
    imageDraft.append(thumb,imageCaption,removeImage);imageDraft.hidden=true;
    form.append(attachLine,imageTools,imageDraft,input,actions,feedback);
    const setup = element('details', 'chat-setup');
    setup.hidden = true; setup.append(element('summary', '', '连接 AI 服务'));
    const configHost = element('div'); setup.append(configHost);
    setup.addEventListener('toggle', () => {
      if (setup.open && !configHost.firstChild) settings(configHost, call);
    });
    panel.append(header, setup, transcript, form); root.append(trigger, panel);
    let page = null, isOpen = false;
    let picture=null,imageWork=null;
    const pending = new Map(), drafts = new Map();
    const visibility = () => {
      root.hidden = !page;
      panel.hidden = !isOpen; trigger.hidden = standalone || isOpen;
      trigger.setAttribute('aria-expanded', String(isOpen));
    };
    function title() { return typeof page?.title === 'function' ? page.title() : page?.title || '当前页面'; }
    function identityKey(p) { return p && threadKey(p); }
    function bubble(role, text, attachedTitle) {
      const item = element('div', 'chat-message ' + role);
      item.append(element('small', '', role === 'assistant' ? '助教' : '你'));
      if (attachedTitle) item.append(element('small', 'chat-source', '附上 · ' + attachedTitle));
      item.append(element('p', '', text)); transcript.append(item);
    }
    function draw() {
      if (!page || !isOpen) return;
      const key = threadKey(page), job = pending.get(key);
      courseLabel.textContent = page.courseName || '课程';
      transcript.replaceChildren();
      for (const turn of conversation(key)) {
        bubble('user', turn.question, turn.attachedTitle);
        bubble('assistant', turn.answer);
      }
      if (job) {
        bubble('user', job.question, job.attachedTitle);
        const status=element('p','chat-thinking busy-label',job.stage);
        status.setAttribute('role','status');transcript.append(status);
      }
      if (!transcript.childNodes.length)
        transcript.append(element('p', 'chat-empty', '可以直接提问，也可以勾选下方选项，让助教一起阅读当前资料。'));
      feedback.textContent = imageWork?'正在准备截图…':'';
      feedback.classList.toggle('busy-label',!!imageWork);
      imageDraft.hidden=!picture;
      if(picture){
        if(thumb.getAttribute('src')!==picture.image)thumb.src=picture.image;
        imageCaption.textContent=picture.title+' · Qwen 识图';
      }else thumb.removeAttribute('src');
      selectArea.disabled=pasteImage.disabled=send.disabled=!!(job||imageWork);
      removeImage.disabled=!!(job||imageWork);
      checkbox.disabled=model.disabled=!!(job||picture||imageWork);input.disabled=!!job;
      transcript.scrollTop = transcript.scrollHeight;
      const label = title();
      attachCaption.textContent = '附上当前页面' + (label ? ' · ' + label : '');
      attachLine.title = '仅随本条消息发送。DeepSeek 接收文字，Qwen 也可接收页面画面。';
    }
    async function attachImage(kind,blob){
      if(!page||!isOpen||pending.has(threadKey(page))||imageWork)return;
      const work=new AbortController(),source=page;
      imageWork=work;draw();
      let error='';
      try{
        let image;
        if(kind==='crop'){
          root.classList.add('capturing');
          const snapshot=await window.ChatImages.snapshot(source,platform(),call,work.signal);
          if(work.signal.aborted)return;
          root.classList.remove('capturing');
          image=await window.ChatImages.crop(snapshot,root,work.signal);
        }else image=blob?await window.ChatImages.pasted(blob):await window.ChatImages.clipboard(platform()==='android',call);
        if(work.signal.aborted||!image)return;
        picture={image,title:kind==='crop'?title()+' · 选区':'粘贴的截图'};
        model.value='qwen';checkbox.checked=false;
      }catch(e){
        error=e.name==='NotAllowedError'?(kind==='crop'?'未获得页面画面，可以重新框选或粘贴截图。':'请在问题框使用系统粘贴或 Ctrl / ⌘ + V。'):e.message||'图片读取失败';
      }finally{
        if(imageWork===work){
          imageWork=null;root.classList.remove('capturing');draw();
          if(error)feedback.textContent=error;
        }
      }
    }
    form.addEventListener('paste',event=>{
      const item=Array.from(event.clipboardData?.items||[]).find(i=>i.kind==='file'&&i.type.startsWith('image/'));
      if(item){event.preventDefault();attachImage('paste',item.getAsFile());}
    });
    function cancelImageWork(){imageWork?.abort();imageWork=null;root.classList.remove('capturing');}
    function close() {
      if (!isOpen) return false;
      cancelImageWork();
      if (page) drafts.set(threadKey(page), input.value);
      isOpen = false; visibility();
      if (standalone) call('aiClose').catch(() => {});
      else if (page) trigger.focus();
      return true;
    }
    function open() {
      if (!page) return;
      isOpen = true; visibility();
      input.value = drafts.get(threadKey(page)) || ''; checkbox.checked = false;
      draw(); if (!standalone) collapse.focus();
      const current = page;
      call('aiConfig').then(config => {
        if (isOpen && page === current) setup.hidden = !!config.configured;
      }).catch(() => {});
    }
    function setPage(next) {
      const previous = page;
      if(!next || identityKey(next)!==identityKey(previous) || next.host!==previous?.host || next.id!==previous?.id){
        cancelImageWork();picture=null;thumb.removeAttribute('src');
      }
      if (previous) drafts.set(threadKey(previous), input.value);
      if (!next || identityKey(next) !== identityKey(previous)) isOpen = false;
      if (!next || next.id !== previous?.id || next.readContext !== previous?.readContext) checkbox.checked = false;
      page = next;
      if (page) input.value = drafts.get(threadKey(page)) || '';
      const host = page?.host || document.body;
      if (root.parentNode !== host) host.append(root);
      visibility(); draw();
    }
    function forgetLocal(user) {
      if (page && String(page.user) === String(user)) { input.value = ''; setPage(null); }
      const start = prefix(user);
      for (const map of [pending, drafts, inMemory]) for (const key of map.keys()) if (key.startsWith(start)) map.delete(key);
    }
    function clearUser(user) {
      const start = prefix(user);
      for (let i = (storage?.length || 0) - 1; i >= 0; i--) {
        const id = storage.key(i); if (id?.startsWith(start)) storage.removeItem(id);
      }
      forgetLocal(user);
    }
    input.addEventListener('input', () => { if (page) drafts.set(threadKey(page), input.value); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!page) return;
      const source = page, key = threadKey(source), question = input.value.trim(), selected = model.value;
      if (!question || pending.has(key) || imageWork) { if (!question) input.focus(); return; }
      const shot=picture,include=checkbox.checked;
      const job={question,stage:include?'正在读取当前资料…':'AI 正在思考…',attachedTitle:shot?.title};
      const stillSignedIn = accountLease(storage, source.user);
      pending.set(key, job);
      draw();
      try {
        const payload = await buildRequest(selected, question, conversation(key), !!shot||include, shot?()=>shot:source.readContext);
        job.attachedTitle = payload.context?.title;
        if (pending.get(key) !== job) return;
        if (!stillSignedIn()) throw Error('本账号已退出，请重新登录后再提问。');
        job.stage='AI 正在思考…';if(page&&threadKey(page)===key)draw();
        const { text } = await call('aiChat', payload);
        if (pending.get(key) !== job) return;
        if (!stillSignedIn()) throw Error('本账号已退出，本次回答未保存。');
        if (typeof text !== 'string' || !text.trim()) throw Error('助教没有返回文字，请重试。');
        const saved = remember(key, { question, answer: text, attachedTitle: job.attachedTitle });
        drafts.delete(key); pending.delete(key);
        if (page && threadKey(page) === key) {
          if(picture===shot)picture=null;
          input.value = ''; checkbox.checked = false; draw();
          if (!saved) feedback.textContent = '本机存储不可用，本次对话仅保留在当前窗口。';
        }
      } catch (e) {
        if (pending.get(key) !== job) return;
        pending.delete(key);
        if (page && threadKey(page) === key) { draw(); feedback.textContent = e.message || '发送失败，可以重试。'; }
      }
    });
    form.addEventListener('keydown', e => {
      if (e.target === input && e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey)) {
        e.preventDefault(); send.click();
      }
    });
    panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    window.addEventListener('storage', event => {
      if (page && event.key === accountKey(page.user) && event.newValue === null) {
        forgetLocal(page.user); return;
      }
      if (page && isOpen && (!event.key || event.key.startsWith(threadKey(page)))) draw();
    });
    window.addEventListener('focus', () => { if (isOpen) draw(); });
    visibility();
    return { setPage, open, close, clearUser, hide: () => setPage(null) };
  }
  const api = { mount, settings };
  if (typeof window !== 'undefined') window.CourseAssistant = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = { prefix, threadKey, thread, appendTurn, historyMessages, attachment, buildRequest, accountLease };
})();
