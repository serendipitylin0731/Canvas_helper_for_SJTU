/* Imported by the extension service worker. Each grant is bound to one helper tab and one official tab. */
'use strict';
const CANVAS_ORIGIN='https://oc.sjtu.edu.cn';
const canvasKey=tab=>'canvas:'+tab;
const rememberedKey=origin=>'approved-origin:'+origin;
async function canvasBinding(tab){return (await store.get(canvasKey(tab)))[canvasKey(tab)];}
async function canvasSave(tab,r){await store.set({[canvasKey(tab)]:r});}
async function dropCanvas(local, forget=false) {
  const r=await canvasBinding(local);await store.remove(canvasKey(local));
  if(forget&&r)await chrome.storage.local.remove(rememberedKey(r.origin));
  if(r?.portal)await chrome.tabs.remove(r.portal).catch(()=>{});
}
async function startCanvas(tab,origin,interactive,windowId) {
  let old=await canvasBinding(tab);
  if(old?.origin===origin&&old.status==='linked'){
    const auth=await safeSchool(old.portal,{op:'canvasRead',kind:'identity',owner:old.user,args:{}});
    if(auth?.value?.user===old.user){
      await ensureAcademic(old,interactive);
      return {flow:old.flow,expires:Date.now()+1000,user:old.user};
    }
  }
  if(old?.origin===origin&&old.status==='pending'&&old.expires>Date.now()){
    const portal=await chrome.tabs.get(old.portal).catch(()=>null);
    if(portal){
      if(interactive){
        if(!old.interactive){
          old={...old,interactive:true,expires:Date.now()+300000};
          await canvasSave(tab,old);
          await safeSchool(old.portal,{op:'canvasPrompt'});
        }
        await focus(old.portal);
      }
      return {flow:old.flow,expires:old.expires};
    }
  }
  if(old)await dropCanvas(tab);
  const saved=(await chrome.storage.local.get(rememberedKey(origin)))[rememberedKey(origin)]||'';
  if(!interactive&&!saved)return null;
  const tabOptions={url:CANVAS_ORIGIN+'/login/openid_connect',active:interactive,openerTabId:tab};
  if(Number.isInteger(windowId))tabOptions.windowId=windowId;
  const portal=await chrome.tabs.create(tabOptions);
  if(interactive)await focus(portal.id);
  const flow=crypto.randomUUID(),expires=Date.now()+(interactive?300000:12000);
  await canvasSave(tab,{local:tab,portal:portal.id,origin,status:'pending',flow,expires,interactive,savedUser:saved});
  // A cached landing page may have injected its script before this binding was saved.
  await safeSchool(portal.id,{op:'canvasPrompt'});
  return {flow,expires};
}
async function ensureAcademic(r,interactive) {
  const a=await binding(r.local);
  if(a?.owner===r.user && a.origin===r.origin && ((a.status==='linked'&&(!r.fingerprint||r.fingerprint===a.fingerprint))||(a.status==='pending'&&a.expected===r.fingerprint&&a.expires>Date.now())))return;
  // A confirmed numerical Canvas login_id matches the school student number via a hash.
  // Without a comparable identifier, ask the student to confirm on the official portal.
  await begin(r.local,r.origin,r.user,{sso:true,fingerprint:r.fingerprint||'',interactive});
}
async function canvasCommand(message,sender,source) {
  const tab=sender.tab.id,{op,args={},owner}=message;
  if(message.side==='canvas'&&source.origin===CANVAS_ORIGIN){
    const all=await store.get(null);
    const r=Object.entries(all).find(([k,v])=>k.startsWith('canvas:')&&v.portal===tab)?.[1];
    if(!r||r.status!=='pending'||r.expires<Date.now())return null;
    if(op==='pending')return {flow:r.flow,savedUser:r.savedUser,interactive:r.interactive};
    if(!['grant','cancel'].includes(op)||message.flow!==r.flow)throw Error('连接请求已过期');
    return exclusive(r.local,async()=>{
      if((await canvasBinding(r.local))?.flow!==r.flow)return false;
      if(op==='cancel'){await dropCanvas(r.local);if(r.interactive)await focus(r.local);return true;}
      const who=message.who;
      if(!/^[1-9]\d{0,18}$/.test(who?.user)||!(who.fingerprint===''||/^[a-f0-9]{64}$/.test(who.fingerprint)))throw Error('Canvas 学生身份无效');
      if(!r.interactive&&who.user!==r.savedUser)throw Error('首次关联需要学生确认');
      const linked={...r,status:'linked',user:who.user,fingerprint:who.fingerprint};
      await canvasSave(r.local,linked);await chrome.storage.local.set({[rememberedKey(r.origin)]:who.user});
      if(r.interactive)await focus(r.local);
      await ensureAcademic(linked,r.interactive);return true;
    });
  }
  if(message.side!=='helper'||!LOCAL.has(source.origin)||!['/','/index.html'].includes(source.pathname))throw Error('无效的本机地址');
  if(op==='canvasBegin')return exclusive(tab,()=>startCanvas(tab,source.origin,!!args.interactive,sender.tab.windowId));
  const r=await canvasBinding(tab);
  if(op==='canvasDisconnect'){await chrome.storage.local.remove(rememberedKey(source.origin));if(r?.origin===source.origin)await dropCanvas(tab);return true;}
  if(!r||r.origin!==source.origin)return null;
  if(op==='canvasPoll'){
    if(args.flow!==r.flow)return null;
    if(r.status!=='linked' && (r.expires<Date.now()||args.cancel)){await dropCanvas(tab);return null;}
    return {status:r.status,user:r.user,expires:r.expires};
  }
  if(op!=='canvasRead'||r.status!=='linked'||owner!==r.user)throw Error('请先登录并关联 Canvas');
  if(!['identity','api','file','coursePage','launch','ticket','submit','confirm'].includes(args.kind))throw Error('不支持的学校操作');
  const result=await safeSchool(r.portal,{op:'canvasRead',owner:r.user,kind:args.kind,args:args.value});
  if((await canvasBinding(tab))?.flow!==r.flow)throw Error('账号已更改');
  if(!result||result.error)throw Error(result?.error||'官方 Canvas 标签已关闭，请重新连接');
  return result.value;
}
async function removeCanvasTab(tab) {
  const self=await canvasBinding(tab);
  if(self)await dropCanvas(tab);
  const records=await store.get(null);
  for(const [k,r] of Object.entries(records))if(k.startsWith('canvas:')&&r.portal===tab)await store.remove(k);
}
