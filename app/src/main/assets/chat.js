'use strict';
(() => {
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

  function buildRequest(question, turns, pictures) {
    const model=pictures.length?'qwen':/证明|推导|严谨论证|prove\b|derive\b/i.test(question)?'deepseek-reasoner':'deepseek-chat';
    const payload={model,messages:historyMessages(turns,question),stream:true};
    if(pictures.length)payload.context={title:pictures.map(p=>p.title).join('、').slice(0,250),images:pictures.map(p=>p.image)};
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
    const input=element('textarea');
    input.rows=2;input.placeholder='询问这门课的问题…';input.maxLength=4000;input.setAttribute('aria-label','问题');
    const actions=element('div','chat-actions'),tools=element('div','chat-image-tools');
    const send=element('button','btn primary','发送');send.type='submit';
    const feedback=element('p','chat-feedback');feedback.setAttribute('role','status');
    const upload=element('input'),camera=element('input');
    for(const picker of [upload,camera]){
      picker.type='file';picker.accept='image/*';picker.hidden=true;
      picker.addEventListener('change',()=>{
        const files=Array.from(picker.files||[]);picker.value='';
        if(files.length)attachFiles(files,picker===camera?'照片':'图片');
      });
    }
    upload.multiple=true;camera.setAttribute('capture','environment');
    const uploadBtn=control('上传图片','text-btn',()=>upload.click());
    const cameraBtn=control('拍照','text-btn',()=>camera.click());
    const selectArea=control('框选页面','text-btn',()=>capture());
    tools.append(uploadBtn,cameraBtn,selectArea,upload,camera);actions.append(tools,send);
    const imageDraft=element('div','chat-image-draft');
    form.append(imageDraft,input,actions,feedback);
    const resize=control('↖','chat-resize',()=>{});
    resize.setAttribute('aria-label','调整对话窗口大小');resize.title='拖动调整大小，方向键微调';
    header.prepend(resize);
    function resizeBy(dx,dy){
      if(standalone){call('aiResize',{dx,dy}).catch(()=>{});return;}
      const box=panel.getBoundingClientRect();
      panel.style.width=Math.min(innerWidth-24,Math.max(Math.min(300,innerWidth-24),box.width+dx))+'px';
      panel.style.height=Math.min(box.bottom-8,Math.max(Math.min(255,box.bottom-8),box.height+dy))+'px';
    }
    let drag;
    resize.onpointerdown=e=>{drag=[e.screenX,e.screenY];resize.setPointerCapture(e.pointerId);e.preventDefault();};
    resize.onpointermove=e=>{if(drag){resizeBy(drag[0]-e.screenX,drag[1]-e.screenY);drag=[e.screenX,e.screenY];}};
    resize.onlostpointercapture=()=>{drag=null;};
    resize.onkeydown=e=>{
      const step={ArrowLeft:[32,0],ArrowRight:[-32,0],ArrowUp:[0,32],ArrowDown:[0,-32]}[e.key];
      if(step){e.preventDefault();resizeBy(...step);}
    };
    const setup = element('details', 'chat-setup');
    setup.hidden = true; setup.append(element('summary', '', '连接 AI 服务'));
    const configHost = element('div'); setup.append(configHost);
    setup.addEventListener('toggle', () => {
      if (setup.open && !configHost.firstChild) settings(configHost, call);
    });
    panel.append(header, setup, transcript, form); root.append(trigger, panel);
    let page = null, isOpen = false;
    let pictures=[],imageWork=null;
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
      const body=element(role==='assistant'?'div':'p',role==='assistant'?'chat-markdown':'');
      if(role==='assistant')ChatMarkdown.render(body,text);else body.textContent=text;
      item.append(body);transcript.append(item);return body;
    }
    function draw() {
      if (!page || !isOpen) return;
      const key=threadKey(page),job=pending.get(key),mobile=platform()==='android'||matchMedia('(pointer:coarse)').matches;
      courseLabel.textContent=page.localMaterial?'提问将附上当前预览 · '+title():page.courseName||'课程';cameraBtn.hidden=!mobile;selectArea.textContent=mobile?'截屏':'框选页面';
      transcript.replaceChildren();
      for(const turn of conversation(key)){bubble('user',turn.question,turn.attachedTitle);bubble('assistant',turn.answer);}
      if(job){
        bubble('user',job.question,job.attachedTitle);
        if(job.answer)job.body=bubble('assistant',job.answer);
        else {job.body=null;const status=element('p','chat-thinking busy-label','AI 正在思考…');status.setAttribute('role','status');transcript.append(status);}
      }
      if(!transcript.childNodes.length)transcript.append(element('p','chat-empty','可以输入问题，也可以添加图片一起提问。'));
      imageDraft.replaceChildren();imageDraft.hidden=!pictures.length;
      for(const picture of pictures){
        const slot=element('div','chat-thumb'),img=element('img');img.src=picture.image;img.alt=picture.title;
        const remove=control('×','text-btn',()=>{pictures=pictures.filter(p=>p!==picture);draw();});
        remove.setAttribute('aria-label','移除'+picture.title);slot.append(img,remove);imageDraft.append(slot);
      }
      feedback.textContent=imageWork?'正在准备图片…':'';
      feedback.classList.toggle('busy-label',!!imageWork);
      send.disabled=!!(job||imageWork);selectArea.disabled=uploadBtn.disabled=cameraBtn.disabled=!!imageWork;
      transcript.scrollTop=transcript.scrollHeight;
    }
    function prepare(workFn){
      if(!page||!isOpen||imageWork)return;
      if(pictures.length>=6){feedback.textContent='每条消息最多可附六张图片。';return;}
      const work=new AbortController();imageWork=work;draw();
      (async()=>{
        let error='';
        try{await workFn(work.signal);}
        catch(e){error=e.message||'图片读取失败';}
        finally{if(imageWork===work){imageWork=null;root.classList.remove('capturing');draw();feedback.textContent=error;}}
      })();
    }
    function attachFiles(files,label){
      prepare(async signal=>{
        if(files.length>6-pictures.length)throw Error('每条消息最多可附六张图片，请分批发送。');
        for(const file of files){
          const image=await window.ChatImages.pasted(file);
          if(signal.aborted)return;
          pictures.push({image,title:file.name||label});
        }
      });
    }
    function capture(){
      input.blur();const source=page;
      prepare(async signal=>{
        root.classList.add('capturing');
        const shot=await window.ChatImages.snapshot(source,platform(),call,signal);
        if(signal.aborted)return;
        root.classList.remove('capturing');
        const image=await window.ChatImages.crop(shot,root,signal);
        if(!signal.aborted&&image)pictures.push({image,title:title()+' · 选区'});
      });
    }
    document.addEventListener('paste',event=>{
      if(!isOpen||!page)return;
      const clip=event.clipboardData;
      const blobs=Array.from(clip?.files||[]).filter(f=>f.type.startsWith('image/'));
      if(!blobs.length)for(const item of Array.from(clip?.items||[])){
        if(item.kind==='file'&&item.type.startsWith('image/')){const blob=item.getAsFile();if(blob)blobs.push(blob);}
      }
      if(blobs.length){event.preventDefault();attachFiles(blobs,'粘贴的截图');}
    });
    window.courseChatDelta=(id,delta)=>{
      const job=Array.from(pending.values()).find(j=>j.id===id);
      if(!job||typeof delta!=='string')return;
      job.answer+=delta;
      if(job.timer)return;
      job.timer=setTimeout(()=>{
        job.timer=null;
        if(!isOpen||!page||pending.get(threadKey(page))!==job)return;
        const follow=transcript.scrollHeight-transcript.clientHeight-transcript.scrollTop<70;
        if(!job.body?.isConnected){transcript.querySelector('.chat-thinking')?.remove();job.body=bubble('assistant',job.answer);}
        else ChatMarkdown.render(job.body,job.answer);
        if(follow)transcript.scrollTop=transcript.scrollHeight;
      },60);
    };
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
      input.value = drafts.get(threadKey(page)) || '';
      draw(); if (!standalone&&platform()!=='android'&&!matchMedia('(pointer:coarse)').matches) input.focus({preventScroll:true});
      const current = page;
      call('aiConfig').then(config => {
        if (isOpen && page === current) setup.hidden = !!config.configured;
      }).catch(() => {});
    }
    function setPage(next) {
      const previous = page;
      if(!next || identityKey(next)!==identityKey(previous) || next.host!==previous?.host || next.id!==previous?.id){
        cancelImageWork();pictures=[];
      }
      if (previous) drafts.set(threadKey(previous), input.value);
      if (!next || identityKey(next) !== identityKey(previous)) isOpen = false;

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
      const source=page,key=threadKey(source),draft=input.value,shots=pictures;
      const question=draft.trim()||(shots.length?'请解释这些图片。':'');
      if(!question||pending.has(key)||imageWork){input.focus();return;}
      const stillSignedIn=accountLease(storage,source.user);
      const turns=conversation(key);
      const job={id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),question,answer:'',attachedTitle:shots.length?shots.length+' 张图片':undefined};
      pending.set(key,job);
      drafts.delete(key);input.value='';pictures=[];draw();input.focus({preventScroll:true});
      try {
        const material=source.localMaterial?await source.readContext('qwen'):null;
        if(pending.get(key)!==job||!stillSignedIn())return;
        const attachments=[...shots];
        if(material?.image && attachments.length<6)attachments.push({title:material.title,image:material.image});
        const payload=buildRequest(question,turns,attachments);
        if(material){
          job.attachedTitle=[material.title||source.title,shots.length?shots.length+' 张图片':''].filter(Boolean).join(' · ');
          payload.context={...payload.context,title:job.attachedTitle.slice(0,500),text:(material.text||'').slice(0,12000)};
          if(page===source)draw();
        }
        payload.requestId=job.id;
        const {text}=await call('aiChat',payload);
        if(pending.get(key)!==job||!stillSignedIn())return;
        if(typeof text!=='string'||!text.trim())throw Error('模型没有返回文字，请重试。');
        remember(key,{question,answer:text,attachedTitle:job.attachedTitle});
        pending.delete(key);if(page&&threadKey(page)===key)draw();
      } catch(e){
        if(pending.get(key)!==job||!stillSignedIn())return;
        pending.delete(key);
        if(page&&threadKey(page)===key){
          // Keep any new draft the student typed while waiting.
          if(!input.value&&!pictures.length){input.value=draft;pictures=shots;drafts.set(key,draft);}
          draw();feedback.textContent=e.message||'发送失败，请重试。';
        }
      }finally{clearTimeout(job.timer);if(pending.get(key)===job)pending.delete(key);}
    });
    input.addEventListener('keydown',e=>{
      if(e.key!=='Enter'||e.isComposing||e.keyCode===229)return;
      e.preventDefault();
      if(e.ctrlKey||e.metaKey){input.setRangeText('\n',input.selectionStart,input.selectionEnd,'end');input.dispatchEvent(new Event('input'));}
      else if(!e.repeat)send.click();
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
  if (typeof module !== 'undefined' && module.exports) module.exports = { prefix, threadKey, thread, appendTurn, historyMessages, buildRequest, accountLease };
})();
