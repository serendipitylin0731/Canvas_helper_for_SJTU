'use strict';
(() => {
  const element=(tag,className,text)=>{const n=document.createElement(tag);if(className)n.className=className;if(text!=null)n.textContent=text;return n;};
  function button(text,act){const b=element('button','btn',text);b.type='button';b.onclick=act;return b;}
  function link(text,href,download){const a=element('a','',text);a.href=href;if(download)a.download=download;return a;}
  function fromImage(source) {
    const w=source.videoWidth||source.naturalWidth||source.width, h=source.videoHeight||source.naturalHeight||source.height;
    if(!w||!h)throw Error('画面尚未就绪');
    const scale=Math.min(1,1250/Math.max(w,h)),canvas=element('canvas');
    canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(source,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/jpeg',.78);
  }
  async function pdfPreview(host,url,name,cleanup,setContext,ready) {
    const base=window.DirectSchool?'/web/pdfjs/':'/api/pdfjs/';
    const pdfjs=await import(base+'build/pdf.min.mjs');
    if(!host.isConnected)return;
    pdfjs.GlobalWorkerOptions.workerSrc=base+'build/pdf.worker.min.mjs';
    const task=pdfjs.getDocument({url,cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/',wasmUrl:base+'wasm/',isEvalSupported:false});
    let stopped=false;cleanup.push(()=>{stopped=true;task.destroy();});
    const pdf=await task.promise;if(stopped)return;
    const pages=element('div','preview-pages');host.replaceChildren(pages);
    const slots=[];const states=new Map();
    async function draw(slot) {
      let existing=states.get(slot);
      if(existing)return existing.ready;
      const state={render:null};states.set(slot,state);
      state.ready=(async()=>{
        const page=await pdf.getPage(Number(slot.dataset.page));
        if(stopped||states.get(slot)!==state)return;
        const unit=page.getViewport({scale:1}), width=Math.min(1550,Math.max(350,slot.clientWidth*Math.min(devicePixelRatio||1,1.8)));
        const vp=page.getViewport({scale:Math.min(width/unit.width,2300/unit.height)});
        const canvas=element('canvas');canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);
        slot.style.aspectRatio=String(unit.width/unit.height);slot.prepend(canvas);
        state.page=page;state.canvas=canvas;
        state.render=page.render({canvas,canvasContext:canvas.getContext('2d'),viewport:vp});
        try{await state.render.promise;ready();}catch(e){if(e.name!=='RenderingCancelledException')throw e;}
        return state;
      })();
      return state.ready;
    }
    const observer=new IntersectionObserver(entries=>{
      for(const e of entries){
        const slot=e.target;
        if(e.isIntersecting)draw(slot).catch(()=>{if(slot.isConnected){ready();slot.querySelector('figcaption').textContent='此页暂时无法预览';}});
        else {
          const s=states.get(slot);if(!s)continue;
          states.delete(slot);s.render?.cancel();if(s.canvas){s.canvas.remove();s.canvas.width=0;s.canvas.height=0;}
        }
      }
    },{root:host,rootMargin:'65% 0px'});
    for(let number=1;number<=pdf.numPages;number++){
      const slot=element('figure','preview-pdf-page');slot.dataset.page=number;
      slot.append(element('figcaption','',number+' / '+pdf.numPages));pages.append(slot);slots.push(slot);observer.observe(slot);
    }
    cleanup.push(()=>observer.disconnect());
    setContext(async()=>{
      const region=host.getBoundingClientRect(), middle=(region.top+region.bottom)/2;
      const slot=slots.find(s=>{const r=s.getBoundingClientRect();return r.top<=middle&&r.bottom>=middle;})||slots.find(s=>s.getBoundingClientRect().bottom>region.top)||slots[0];
      const s=await draw(slot);if(!s)throw Error('页面正在加载，请稍后重试');
      const content=await s.page.getTextContent(), text=content.items.map(item=>item.str||'').join(' ').slice(0,12000);
      return {title:name+' · 第 '+slot.dataset.page+' 页',text,image:fromImage(s.canvas)};
    });
  }
  function csvRows(text,sep){
    const rows=[];let row=[],field='',quoted=false;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}
      else if(!quoted&&(c===sep||c==='\n'||c==='\r')){row.push(field);field='';if(c!==sep){if(c==='\r'&&text[i+1]==='\n')i++;rows.push(row);row=[];}}
      else field+=c;
      if(rows.length>=5000)break;
    }
    if(row.length||field)rows.push([...row,field]);return rows;
  }
  function decodeText(bytes){
    if(bytes[0]===255&&bytes[1]===254)return new TextDecoder('utf-16le').decode(bytes);
    if(bytes[0]===254&&bytes[1]===255)return new TextDecoder('utf-16be').decode(bytes);
    try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch(_){return new TextDecoder('gb18030').decode(bytes);}
  }
  // Treat course archives as data; filenames are read only from the central directory.
  function archiveNames(bytes){
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
    for(let end=bytes.length-22;end>=Math.max(0,bytes.length-65557);end--){
      if(v.getUint32(end,true)!==0x06054b50)continue;
      const total=v.getUint16(end+10,true),names=[];let pos=v.getUint32(end+16,true);
      for(let i=0;i<total&&i<5000;i++){
        if(pos+46>bytes.length||v.getUint32(pos,true)!==0x02014b50)throw Error('此压缩包无法预览');
        const n=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true);
        names.push(decodeText(bytes.subarray(pos+46,pos+46+n)));pos+=46+n+extra+comment;
      }
      return names.sort(Model.compareNames);
    }
    throw Error('此压缩包无法预览');
  }
  function visibleText(host) {
    const selection=getSelection()?.toString();if(selection&&host.contains(getSelection().anchorNode))return selection.slice(0,12000);
    const bounds=host.getBoundingClientRect();
    const rows=[...host.querySelectorAll('tr,li')].filter(n=>{const r=n.getBoundingClientRect();return r.bottom>=bounds.top&&r.top<=bounds.bottom;});
    if(rows.length)return rows.map(n=>n.innerText).join('\n').slice(0,12000);
    const text=host.innerText.trim();
    if(text.length<=12000)return text;
    const offset=Math.floor((host.scrollTop/Math.max(1,host.scrollHeight-host.clientHeight))*(text.length-12000));
    return text.slice(offset,offset+12000);
  }
  function recording(host,media,name,setContext,cleanup) {
    host.classList.add('media');
    const stage=element('div','preview-video'),bar=element('div','preview-media-controls');host.replaceChildren(stage,bar);
    const videos=media.tracks.map(t=>{const v=element('video');v.playsInline=true;v.preload='metadata';v.src=t.url;stage.append(v);return v;});
    let primary=0,secondary=videos.length>1?1:-1,duo=videos.length>1,muting=false;
    const selector=element('select');selector.setAttribute('aria-label','主视角');
    media.tracks.forEach((t,i)=>selector.add(new Option(t.label,String(i))));
    function sync() {
      if(!duo||secondary<0||muting)return;
      const a=videos[primary],b=videos[secondary];
      if(b.readyState>=1&&Math.abs(b.currentTime-a.currentTime)>.45)b.currentTime=a.currentTime;
      b.playbackRate=a.playbackRate;
      if(a.paused)b.pause();else if(b.paused)b.play().catch(()=>{});
    }
    const toggle=button('',()=>{duo=!duo;paint();});
    function paint() {
      for(const [i,v] of videos.entries()){
        const inset=duo&&i===secondary;
        v.classList.toggle('inset',inset);v.controls=i===primary;v.muted=i!==primary;v.hidden=i!==primary&&!inset;
        if(!inset){v.style.left='';v.style.top='';v.style.right='';}
        if(v.hidden)v.pause();
      }
      selector.value=String(primary);toggle.textContent=duo?'单画面':'大小窗';sync();
      bar.querySelectorAll('a').forEach(a=>a.remove());
      if(media.download)bar.append(link('下载当前视角',media.tracks[primary].url+'?download=1',name+'-'+media.tracks[primary].label+'.mp4'));
    }
    function change(next) {
      if(next===primary)return;
      const old=videos[primary],time=old.currentTime,playing=!old.paused;muting=true;
      secondary=primary;primary=next;const now=videos[next];
      const resume=()=>{now.currentTime=time;now.playbackRate=old.playbackRate;if(playing)now.play().catch(()=>{});else now.pause();sync();};
      paint();muting=false;if(now.readyState>=1)resume();else now.addEventListener('loadedmetadata',resume,{once:true});
    }
    videos.forEach((v,i)=>{
      ['timeupdate','play','pause','seeked','ratechange','loadedmetadata'].forEach(e=>v.addEventListener(e,()=>{if(i===primary||e==='loadedmetadata')sync();}));
      let drag=null;
      v.onpointerdown=e=>{if(!v.classList.contains('inset'))return;drag={x:e.clientX,y:e.clientY,left:v.offsetLeft,top:v.offsetTop,moved:false};v.setPointerCapture(e.pointerId);};
      v.onpointermove=e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>7)drag.moved=true;if(!drag.moved)return;v.style.right='auto';v.style.left=Math.max(0,Math.min(drag.left+dx,stage.clientWidth-v.offsetWidth))+'px';v.style.top=Math.max(0,Math.min(drag.top+dy,stage.clientHeight-v.offsetHeight))+'px';};
      v.onpointerup=()=>{if(drag&&!drag.moved)change(i);drag=null;};v.onpointercancel=()=>drag=null;
    });
    selector.onchange=()=>change(Number(selector.value));bar.append(selector);if(videos.length>1)bar.append(toggle);paint();
    cleanup.push(()=>videos.forEach(v=>{v.pause();v.removeAttribute('src');v.load();}));
    setContext(()=>({title:name,text:media.tracks[primary].label+'，播放时间 '+Math.floor(videos[primary].currentTime)+' 秒',image:fromImage(videos[primary])}));
  }
  function renderPage(host,html,base,args) {
    const allowed=new Set('p div span strong b i em u del sub sup h1 h2 h3 h4 h5 ul ol li table thead tbody tr th td br hr pre code blockquote'.split(' '));
    const banned=new Set('script style object embed form iframe input textarea select svg math'.split(' '));
    const wrapper=element('article','article'),doc=new DOMParser().parseFromString(html,'text/html');
    function append(n,parent) {
      if(n.nodeType===Node.TEXT_NODE){parent.append(document.createTextNode(n.textContent));return;}
      if(n.nodeType!==Node.ELEMENT_NODE)return;
      const tag=n.localName;
      if(banned.has(tag))return;
      if(tag==='a'||tag==='img'){
        const raw=n.getAttribute('href')||n.getAttribute('src');if(!raw)return;
        let address;try{address=new URL(raw,base);}catch(_){return;}
        if(address.protocol!=='https:')return;
        let endpoint;try{endpoint=new URL(n.getAttribute('data-api-endpoint')||address.href,base);}catch(_){endpoint=address;}
        const file=endpoint.origin==='https://oc.sjtu.edu.cn'&&endpoint.pathname.match(/\/files\/(\d+)(?:\/|$)/);
        const title=n.textContent.trim()||n.getAttribute('alt')||(tag==='img'?'查看图片':'打开链接');
        const a=link(title,address.href);a.rel='noopener noreferrer';a.target='_blank';
        if(file||address.origin==='https://oc.sjtu.edu.cn'){
          a.onclick=e=>{e.preventDefault();const request=file?window.call('file',{...args,id:Number(file[1])}):window.call('web',{...args,url:address.href,name:title});request.catch(err=>{const note=element('p','error',err.message);parent.append(note);});};
        }
        parent.append(a);return;
      }
      const target=allowed.has(tag)?element(tag):parent;if(target!==parent)parent.append(target);
      for(const child of n.childNodes)append(child,target);
    }
    for(const node of doc.body.childNodes)append(node,wrapper);host.append(wrapper);
  }
  async function open(op,resource,args) {
    const isRecording=op==='playRecording',dialog=element('dialog','web-preview');
    const title=element('h2','',args.title||(isRecording?'课堂录播':'文件预览'));
    dialog.setAttribute('aria-label',title.textContent);
    const header=element('header'),host=element('div','preview-scroll'),cleanup=[];
    const progress=element('p','busy-label preview-busy','正在载入…');progress.setAttribute('role','status');
    const ready=()=>progress.remove();
    function waitFor(node,event){
      node.addEventListener(event,ready,{once:true});
      node.addEventListener('error',()=>{ready();if(dialog.open)host.replaceChildren(element('p','empty','载入失败，请重新打开或下载原件。'));},{once:true});
    }
    let getContext=()=>{throw Error('资料尚未载入');},restore;
    const setContext=fn=>{getContext=fn;};
    const finish=()=>{restore?.();for(const f of cleanup.reverse())f();dialog.remove();};
    header.append(button('返回',()=>dialog.close()),title);
    dialog.append(header,progress,host);document.body.append(dialog);dialog.addEventListener('close',finish,{once:true});dialog.showModal();
    try {
      const item=await resource;if(!dialog.open)return;
      const name=item.name||title.textContent;
      const localFile=op==='localCourseFile';
      const source=localFile?item.localSource:item.blob?URL.createObjectURL(item.blob):'/api/files/'+item.id;
      if(item.blob)cleanup.push(()=>URL.revokeObjectURL(source));
      title.textContent=name;dialog.setAttribute('aria-label',name);
      if(localFile||op==='file')header.append(link('下载原件',item.blob?source:source+'?download=1',name));
      if(op==='coursePage'){const original=link('学校原页',args.url);original.target='_blank';original.rel='noopener noreferrer';header.append(original);}
      restore=window.coursePreviewChat?.({course:args.course,courseName:args.courseName,title:name,host:dialog,localMaterial:localFile,readContext:async(model)=>await getContext(model)});
      if(isRecording){recording(host,item,name,setContext,cleanup);const video=host.querySelector('video');if(video)waitFor(video,'loadedmetadata');else ready();return;}
      if(op==='coursePage'){renderPage(host,item.html,args.url,args);setContext(()=>({title:name,text:visibleText(host)}));ready();return;}
      const ext=name.split('.').at(-1).toLowerCase(),mime=item.mime||'';
      if(ext==='pdf'||mime==='application/pdf'){progress.textContent='正在打开 PDF…';await pdfPreview(host,source,name,cleanup,setContext,ready);return;}
      if(/^(doc[xm]?|dot[xm]?|ppt[xm]?|pps[xm]?|pot[xm]?|xls[xmb]?|xlt[xm]?|odt|ods|odp|rtf)$/.test(ext)){
        host.classList.add('office');const frame=element('iframe');frame.title=name;waitFor(frame,'load');
        const theme=document.documentElement.classList.contains('dark')?'dark':'light';
        frame.src=(localFile||item.blob)?'/office/index.html?theme='+theme+'#'+new URLSearchParams(localFile?{name,local:source}:{name,blob:source}):
          '/api/office/'+item.id+'/index.html?theme='+theme+'#'+encodeURIComponent(name);
        host.append(frame);setContext(async(model)=>{const viewer=frame.contentWindow;const value=await (viewer.officeChatAttachment?.(model)??viewer.officeChatContext?.());if(!value||!value.text&&!value.image)throw Error('请先等待文档载入，或选择一张幻灯片');return value;});return;
      }
      if(/^(png|jpe?g|gif|webp|avif|bmp)$/.test(ext)||/^image\/(?:png|jpeg|gif|webp|avif|bmp)$/.test(mime)){
        const img=element('img','preview-image');waitFor(img,'load');img.src=source;img.alt=name;host.append(img);
        setContext(()=>({title:name,text:'',image:fromImage(img)}));return;
      }
      if(/^(mp4|m4v|mov|webm|mkv|mp3|m4a|wav|ogg|flac|avi|aac)$/.test(ext)||/^(audio|video)\//.test(mime)){
        const audio=mime.startsWith('audio/')||/^(mp3|m4a|wav|ogg|flac|aac)$/.test(ext),tag=element(audio?'audio':'video','preview-image');waitFor(tag,'loadedmetadata');tag.src=source;tag.controls=true;tag.preload='metadata';host.append(tag);
        cleanup.push(()=>{tag.pause();tag.removeAttribute('src');tag.load();});
        setContext(()=>({title:name,text:'播放时间 '+Math.floor(tag.currentTime)+' 秒',...(audio?{}:{image:fromImage(tag)})}));return;
      }
      if(/^(zip|jar|csv|tsv|txt|md|js|ts|java|py|c|h|cpp|hpp|sql|json|xml|html|htm|css|yaml|yml|log|tex|kt|sh|ini|conf|ipynb|r|m)$/.test(ext)||mime.startsWith('text/')){
        if(item.size>20*1024*1024)throw Error('此文件较大，请下载原件查看');
        const res=await fetch(source);if(!res.ok)throw Error('读取文件失败');
        const bytes=new Uint8Array(await res.arrayBuffer());if(!host.isConnected)return;
        if(ext==='zip'||ext==='jar'){const ul=element('ul');for(const f of archiveNames(bytes))ul.append(element('li','',f));host.append(ul);}
        else if(ext==='csv'||ext==='tsv'){const table=element('table');for(const row of csvRows(decodeText(bytes),ext==='tsv'?'\t':',')){const tr=element('tr');for(const val of row)tr.append(element('td','',val));table.append(tr);}host.append(table);}
        else host.append(element('pre','',decodeText(bytes)));
        setContext(()=>({title:name,text:visibleText(host)}));ready();return;
      }
      throw Error('此格式可下载后使用对应应用打开。');
    } catch(e){ready();if(host.isConnected)host.replaceChildren(element('p','empty',e.message||'无法打开资料')); }
  }
  window.WebPreview={open};
})();
