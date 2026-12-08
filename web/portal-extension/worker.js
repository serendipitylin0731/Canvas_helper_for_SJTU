'use strict';
if(typeof importScripts==='function')importScripts('canvas-worker.js');
const SCHOOL = 'https://i.sjtu.edu.cn';
const LOCAL = new Set(['http://127.0.0.1:8765', 'http://localhost:8765',
  'http://127.0.0.1:13333', 'http://localhost:13333']);
const store = chrome.storage.session;
const prefix = 'portal:';
const key = tab => prefix + tab;
const binding = async tab => (await store.get(key(tab)))[key(tab)];
const save = (tab, state) => store.set({[key(tab)]:state});
async function schoolLink(portal) {
  const pairs = await store.get(null);
  return Object.entries(pairs).find(([k,v]) => k.startsWith(prefix) && v.portal === portal)?.[1];
}
async function safeSchool(tab, message) {
  try { return await chrome.tabs.sendMessage(tab, message, {frameId:0}); }
  catch (_) { return null; }
}
async function focus(tab) {
  try {
    const record = await chrome.tabs.update(tab, {active:true});
    await chrome.windows.update(record.windowId, {focused:true});
  } catch (_) {}
}

// Serialize changes to a tab's grant. Network reads are checked again after completion.
const locks = new Map();
function exclusive(tab, fn) {
  const p = (locks.get(tab) || Promise.resolve()).catch(() => {}).then(fn);
  locks.set(tab, p);
  p.finally(() => { if (locks.get(tab) === p) locks.delete(tab); }).catch(() => {});
  return p;
}
async function begin(local, origin, owner, options={}) {
  const prior = await binding(local);
  let tab;
  if (prior?.owner === owner && prior.origin === origin) {
    try { tab = await chrome.tabs.get(prior.portal); } catch (_) {}
  }
  const fresh=!tab;
  if (fresh) tab = await chrome.tabs.create({url:SCHOOL+'/jaccountlogin', active:!options.sso || (!!options.interactive&&!options.fingerprint)});
  const flow = crypto.randomUUID(), expires = Date.now() + 300000;
  const record = {local,portal:tab.id,origin,owner,status:'pending',flow,expires,expected:options.fingerprint||'',sso:!!options.sso,interactive:!options.sso||!!options.interactive};
  await save(local, record);
  if (!await safeSchool(tab.id, {op:'prompt'}) && !fresh) await chrome.tabs.update(tab.id, {url:SCHOOL+'/jaccountlogin'});
  if(options.focus||!options.sso||(!options.fingerprint&&options.interactive))await focus(tab.id);
  return {flow,expires};
}
async function handle(message, sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id))
    throw Error('无效的扩展来源');
  const source = new URL(sender.url);
  const tab = sender.tab.id;
  const {op} = message;
  if(message.side==='canvas'||op?.startsWith('canvas'))return canvasCommand(message,sender,source);
  if (message.side === 'school' && source.origin === SCHOOL) {
    const entry = await schoolLink(tab);
    if (!entry) return null;
    if (entry.status !== 'pending' || entry.expires <= Date.now()) return null;
    if (op === 'pending') return {flow:entry.flow,owner:entry.owner,expected:entry.expected||'',sso:entry.sso};
    if(op==='attention'){if(entry.interactive)await focus(tab);return true;}
    if (op !== 'grant' && op !== 'cancel') throw Error('无效的教务关联');
    return exclusive(entry.local, async () => {
      const current = await binding(entry.local);
      if (current?.status !== 'pending' || current.portal !== tab || current.flow !== message.flow ||
          current.expires <= Date.now()) return false;
      if (op === 'cancel') await store.remove(key(current.local));
      else {
        if (current.expected && message.fingerprint!==current.expected)throw Error('教务账号与 Canvas 学号不一致');
        if (!/^[a-f0-9]{64}$/.test(message.fingerprint)) throw Error('无法核对学生身份');
        await save(current.local, {...current,status:'linked',fingerprint:message.fingerprint});
      }
      if(!current.sso||current.interactive)await focus(current.local);
      return true;
    });
  }
  if (message.side !== 'helper' || !LOCAL.has(source.origin) || !['/','/index.html'].includes(source.pathname))
    throw Error('仅允许本机 Canvas Helper 同步教务');
  const {owner,args = {}} = message;
  if (typeof owner !== 'string' || owner.length > 256) throw Error('无效的本机账号');
  if (op === 'begin') return exclusive(tab, async () => {
    const canvas=typeof canvasBinding==='function' ? await canvasBinding(tab) : null;
    const same=canvas?.status==='linked'&&canvas.user===owner&&canvas.origin===source.origin;
    return begin(tab,source.origin,owner,same?{sso:true,interactive:true,focus:true,fingerprint:canvas.fingerprint||''}:{});
  });
  const record = await binding(tab);
  const bound = record && record.owner === owner && record.origin === source.origin;
  if (op === 'scope') return bound && record.status === 'linked' ? record.flow : null;
  if (op === 'poll') return bound && args.flow === record.flow ? record.status : 'closed';
  if (op === 'disconnect') return exclusive(tab, async () => {
    const current = await binding(tab);
    if (current?.owner === owner && current.origin === source.origin) await store.remove(key(tab));
    return true;
  });
  if (!['resumeAcademic','academicSession','lessons','exams','scores','academicCourses'].includes(op)) throw Error('未知操作');
  const optional = op === 'resumeAcademic' || op === 'academicSession';
  if (!bound || record.status !== 'linked') {
    if (optional) return op === 'academicSession' ? false : null;
    throw Error('请重新关联当前教务账号');
  }
  const response = await safeSchool(record.portal,{op:'read',kind:op,args:{year:args.year,part:args.part},fingerprint:record.fingerprint});
  const latest = await binding(tab);
  if (latest?.flow !== record.flow || latest.status !== 'linked') throw Error('教务账号已更改，请重新同步');
  if (response?.error) throw Error(response.error);
  if (!response || response.changed) {
    await exclusive(tab, async () => {
      if ((await binding(tab))?.flow === record.flow) await store.remove(key(tab));
    });
    if (optional) return op === 'academicSession' ? false : null;
    throw Error('学校登录已过期或已切换账号，请重新关联');
  }
  return response.value;
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handle(message, sender).then(value => sendResponse({value}), e => sendResponse({error:e.message || '教务同步失败'}));
  return true;
});
chrome.tabs.onRemoved.addListener(async tab => {
  if(typeof removeCanvasTab==='function')await removeCanvasTab(tab);
  const entry = await schoolLink(tab);
  const local=await binding(tab);await store.remove(key(tab));
  if(local?.portal)await chrome.tabs.remove?.(local.portal)?.catch(()=>{});
  if (entry) await exclusive(entry.local, async () => {
    if ((await binding(entry.local))?.portal === tab) await store.remove(key(entry.local));
  });
});
