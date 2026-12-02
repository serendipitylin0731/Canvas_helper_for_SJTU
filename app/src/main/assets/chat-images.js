'use strict';
window.ChatImages = (() => {
  const canvas = (width,height) => {
    const out=document.createElement('canvas');
    out.width=Math.max(1,Math.round(width));out.height=Math.max(1,Math.round(height));return out;
  };
  function paint(source,box,limit) {
    const scale=Math.min(1,limit/Math.max(box.width,box.height));
    const out=canvas(box.width*scale,box.height*scale),ctx=out.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);
    ctx.drawImage(source,box.x,box.y,box.width,box.height,0,0,out.width,out.height);
    return out;
  }
  function encode(source,box) {
    const out=paint(source,box,1600);
    for(const quality of [.88,.72,.52]){
      const data=out.toDataURL('image/jpeg',quality);
      if(data.length<=1500000)return data;
    }
    return paint(out,{x:0,y:0,width:out.width,height:out.height},1000).toDataURL('image/jpeg',.65);
  }
  async function decode(url) {
    if(!url)throw Error('当前资料没有可框选的画面');
    const img=new Image();
    return new Promise((resolve,reject)=>{
      img.onload=()=>resolve(img);img.onerror=()=>reject(Error('无法读取这张截图'));img.src=url;
    });
  }
  async function pasted(blob) {
    if(!blob || !['image/png','image/jpeg','image/webp','image/gif','image/bmp'].includes(blob.type))throw Error('请复制一张截图后再粘贴');
    if(blob.size>32*1024*1024)throw Error('图片过大，请截取较小的区域');
    // Data URLs also work in the offline Android WebView.
    const data=await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('无法读取剪贴板图片'));reader.readAsDataURL(blob);
    });
    const img=await decode(data);
    return encode(img,{x:0,y:0,width:img.naturalWidth,height:img.naturalHeight});
  }
  async function clipboard(native,call) {
    if(native)return (await call('aiPasteImage')).image;
    if(navigator.clipboard?.read){
      const items=await navigator.clipboard.read();
      for(const entry of items){
        const type=entry.types.find(t=>['image/png','image/jpeg','image/webp'].includes(t));
        if(type)return pasted(await entry.getType(type));
      }
      throw Error('剪贴板里没有截图');
    }
    throw Error('请在问题框内使用系统粘贴或 Ctrl / ⌘ + V');
  }
  let library;
  function loadRenderer(){
    if(!library)library=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='vendor/html2canvas/html2canvas.min.js';
      script.onload=()=>resolve(window.html2canvas);
      script.onerror=()=>{library=null;script.remove();reject(Error('无法载入页面截图工具'));};
      document.head.append(script);
    });
    return library;
  }
  async function captureTab(signal){
    const devices=navigator.mediaDevices,handle=crypto.randomUUID();
    devices.setCaptureHandleConfig?.({handle,permittedOrigins:[location.origin]});
    let stream;
    const stop=()=>stream?.getTracks().forEach(t=>t.stop());
    try{
      stream=await devices.getDisplayMedia({video:{displaySurface:'browser'},audio:false,preferCurrentTab:true,selfBrowserSurface:'include'});
      signal.throwIfAborted?.();if(signal.aborted)throw Error('选区已取消');
      signal.addEventListener('abort',stop,{once:true});
      const track=stream.getVideoTracks()[0],kind=track.getSettings().displaySurface;
      if((kind && kind!=='browser') || (devices.setCaptureHandleConfig && track.getCaptureHandle && track.getCaptureHandle()?.handle!==handle))
        throw Error('请在共享选择器中选择当前 Canvas Helper 标签页');
      const video=document.createElement('video');video.muted=true;video.playsInline=true;video.srcObject=stream;
      await video.play();
      return paint(video,{x:0,y:0,width:video.videoWidth,height:video.videoHeight},2400);
    } finally{
      signal.removeEventListener('abort',stop);stop();
      devices.setCaptureHandleConfig?.({handle:'',permittedOrigins:[]});
    }
  }
  async function snapshot(page,platform,call,signal){
    if(platform==='android'||platform==='desktop'){
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      if(signal.aborted)throw Error('选区已取消');
      return decode((await call('aiSnapshot')).image);
    }
    const preview=page.host?.querySelector('.preview-scroll');
    if(preview?.classList.contains('office')){
      if(navigator.mediaDevices?.getDisplayMedia)return captureTab(signal);
      const data=await page.readContext('qwen');return decode(data.image);
    }
    const media=preview?.querySelector('video:not([hidden]):not(.inset),img.preview-image');
    if(media){
      const width=media.videoWidth||media.naturalWidth,height=media.videoHeight||media.naturalHeight;
      if(!width||!height)throw Error('画面正在载入，请稍后再框选');
      return paint(media,{x:0,y:0,width,height},2400);
    }
    const source=preview||document.querySelector('#main');
    const rect=source.getBoundingClientRect(),x=Math.max(0,-rect.left),y=Math.max(0,-rect.top);
    const width=Math.min(innerWidth-Math.max(0,rect.left),rect.width-x);
    const height=Math.min(innerHeight-Math.max(0,rect.top),rect.height-y);
    if(width<=0||height<=0)throw Error('请先将课程资料滚动到屏幕内');
    const renderer=await loadRenderer();
    return renderer(source,{x,y,width,height,scale:Math.min(devicePixelRatio||1,2,2400/Math.max(width,height)),
      backgroundColor:getComputedStyle(document.body).backgroundColor,logging:false,
      ignoreElements:n=>n.classList.contains('course-chat')||n.tagName==='IFRAME'});
  }
  function crop(source,host,signal){
    if(signal.aborted)return Promise.resolve(null);
    const width=source.naturalWidth||source.width,height=source.naturalHeight||source.height;
    const frame=paint(source,{x:0,y:0,width,height},2400),surface=canvas(frame.width,frame.height);
    const dialog=document.createElement('dialog');dialog.className='chat-crop';dialog.setAttribute('aria-label','框选页面');
    const stage=document.createElement('div');stage.className='crop-stage';stage.append(surface);
    const controls=document.createElement('footer'),hint=document.createElement('p');
    hint.textContent='在画面上拖动，框选要提问的区域';
    const cancel=document.createElement('button'),use=document.createElement('button');
    cancel.type=use.type='button';cancel.textContent='取消';use.textContent='使用选区';cancel.className='btn';use.className='btn primary';use.disabled=true;
    controls.append(cancel,use);dialog.append(hint,stage,controls);host.append(dialog);dialog.showModal();
    let start,box,pointer,answer=null;
    const context=surface.getContext('2d');
    function point(e){
      const rect=surface.getBoundingClientRect();
      return {x:Math.max(0,Math.min(frame.width,Math.round((e.clientX-rect.left)*frame.width/rect.width))),
        y:Math.max(0,Math.min(frame.height,Math.round((e.clientY-rect.top)*frame.height/rect.height)))};
    }
    function draw(){
      context.drawImage(frame,0,0);
      if(!box)return;
      context.fillStyle='rgba(0,0,0,.4)';context.fillRect(0,0,frame.width,frame.height);
      if(box.width&&box.height)context.drawImage(frame,box.x,box.y,box.width,box.height,box.x,box.y,box.width,box.height);
      context.lineWidth=2*frame.width/Math.max(1,surface.clientWidth);context.strokeStyle='#e14449';
      context.strokeRect(box.x,box.y,box.width,box.height);
    }
    function move(e){
      if(pointer!==e.pointerId)return;
      const end=point(e);box={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)};
      use.disabled=box.width<4||box.height<4;draw();
    }
    draw();
    surface.onpointerdown=e=>{if(pointer!=null || e.button!==0)return;pointer=e.pointerId;start=point(e);surface.setPointerCapture(pointer);move(e);};
    surface.onpointermove=move;
    surface.onpointerup=e=>{if(e.pointerId===pointer){move(e);pointer=null;}};
    surface.onpointercancel=()=>{pointer=null;box=null;use.disabled=true;draw();};
    return new Promise(resolve=>{
      const close=()=>dialog.close();
      cancel.onclick=close;use.onclick=()=>{if(!use.disabled){answer=encode(frame,box);close();}};
      signal.addEventListener('abort',close,{once:true});
      dialog.addEventListener('close',()=>{signal.removeEventListener('abort',close);dialog.remove();frame.width=surface.width=1;resolve(answer);},{once:true});
    });
  }
  return {snapshot,crop,clipboard,pasted};
})();
