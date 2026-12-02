'use strict';
(() => {
  const controls=document.createElement('div');
  controls.className='window-controls';controls.setAttribute('role','group');controls.setAttribute('aria-label','窗口控制');
  const shapes={minimize:'M3 8h10',maximize:'M3.5 3.5h9v9h-9z',restore:'M6 3h7v7h-2 M3 6h7v7H3z',close:'M3 3l10 10 M13 3 3 13'};
  function windowButton(action,label,shape){
    const b=document.createElement('button');
    b.type='button';b.dataset.windowAction=action;b.title=label;b.setAttribute('aria-label',label);
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('aria-hidden','true');
    const line=document.createElementNS(svg.namespaceURI,'path');line.setAttribute('d',shapes[shape]);
    svg.append(line);b.append(svg);b.onclick=()=>command(action);controls.append(b);
    return b;
  }
  windowButton('minimize','最小化','minimize');
  const maximize=windowButton('toggleMaximize','最大化','maximize');
  windowButton('close','关闭','close');

  const body=document.body,drag=document.createElement('div');
  drag.className='signin-drag';drag.setAttribute('aria-hidden','true');
  body.classList.add('desktop-window');body.append(drag,controls);
  const top=document.querySelector('.workspace-toolbar');
  let sequence=0,timer;
  async function command(action){
    const turn=++sequence;
    try{
      const result=await call('windowFrame',{action});
      if(turn!==sequence)return;
      const label=result.maximized?'向下还原':'最大化';
      maximize.title=label;maximize.setAttribute('aria-label',label);
      maximize.querySelector('path').setAttribute('d',shapes[result.maximized?'restore':'maximize']);
      for(const node of [top,document.getElementById('top'),drag]){
        node.classList.toggle('pywebview-drag-region',!result.nativeDrag);
      }
    }catch(e){if(action!=='state' && action!=='close')toast(e.message);}
  }
  body.addEventListener('dblclick',e=>{
    if(e.target.classList.contains('pywebview-drag-region'))command('toggleMaximize');
  });
  window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(()=>command('state'),150);});
  window.addEventListener('DOMContentLoaded',()=>command('state'),{once:true});

  // A modal dialog makes everything outside it inert, including the caption buttons.
  const dialogs=[];
  new MutationObserver(changes=>{
    let changed=!controls.isConnected;
    for(const {target,type} of changes){
      if(type!=='attributes'||target.tagName!=='DIALOG')continue;
      changed=true;
      const index=dialogs.indexOf(target);
      if(index>=0)dialogs.splice(index,1);
      if(target.open)dialogs.push(target);
    }
    if(!changed)return;
    while(dialogs.length&&!dialogs.at(-1).isConnected)dialogs.pop();
    const modal=dialogs.at(-1);
    const host=modal?.querySelector(':scope > header')||modal||body;
    if(controls.parentElement!==host)host.append(controls);
  }).observe(body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});

  async function settings(host){
    const section=document.createElement('div');host.append(section);
    try{
      const saved=await call('desktopPreferences');
      if(!section.isConnected)return;
      for(const [key,title,options] of [
        ['autoStart','开机自动启动'],['rememberLogin','记住学校登录状态'],
        ['closeBehavior','关闭窗口时',[['ask','每次询问'],['tray','最小化到系统托盘'],['quit','完全退出']]]
      ]){
        const row=document.createElement('label');row.className='row-field';
        const text=document.createElement('strong');text.textContent=title;
        const input=document.createElement(options?'select':'input');
        if(options){
          for(const [value,label] of options)input.add(new Option(label,value));
          input.value=saved[key];
        }else{input.type='checkbox';input.checked=saved[key];}
        input.name=key;
        input.onchange=async()=>{
          input.disabled=true;
          try{
            const result=await call('desktopPreferences',{name:key,value:options?input.value:input.checked});
            saved[key]=result[key];
          }catch(e){if(options)input.value=saved[key];else input.checked=saved[key];toast(e.message);}
          finally{input.disabled=false;}
        };
        row.append(text,input);section.append(row);
      }
    }catch(e){section.textContent=e.message;}
  }
  window.DesktopWindow={settings};
})();
