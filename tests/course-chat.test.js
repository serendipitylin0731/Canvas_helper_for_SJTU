const test = require('node:test');
const assert = require('node:assert/strict');
const {prefix,threadKey,thread,appendTurn,historyMessages,buildRequest,accountLease} = require('../app/src/main/assets/chat.js');

class Storage extends Map {
  get length() { return this.size; }
  key(i) { return Array.from(this.keys())[i]; }
  getItem(key) { return this.get(key); }
  setItem(key,value) { this.set(key,value); }
  removeItem(key) { this.delete(key); }
}

test('course assistant isolates conversation by account and course, and trims exchange history', () => {
  const storage = new Storage();
  const a=threadKey({user:'x:y',course:1}), b=threadKey({user:'x:y',course:12}), other=threadKey({user:'x',course:1});
  appendTurn(storage,a,{question:'材料甲',answer:'答复',attachedTitle:'课件'});
  appendTurn(storage,b,{question:'材料乙',answer:'答复'});
  for(let i=0;i<30;i++) appendTurn(storage,other,{question:String(i),answer:'答复'});
  assert.equal(thread(storage,a).length,1);
  assert.equal(thread(storage,b)[0].question,'材料乙');
  assert.equal(thread(storage,other).length,24);
  const previous=Array.from({length:6},(_,i)=>({question:'问'+i,answer:'答'+i,attachedTitle:'private'}));
  const sent=historyMessages(previous,'新问题');
  assert.equal(sent.length,9);
  assert.deepEqual(sent[0],{role:'user',content:'问2'});
  assert.deepEqual(sent.at(-1),{role:'user',content:'新问题'});
  assert.ok(!JSON.stringify(sent).includes('private'));
});

test('routes multiple pictures together and chooses the model without capturing the page',()=>{
  const pictures=[{title:'图1',image:'image1'},{title:'图2',image:'image2'}];
  const payload=buildRequest('比较',[],pictures);
  assert.equal(payload.model,'qwen');assert.deepEqual(payload.context.images,['image1','image2']);
  assert.equal(buildRequest('你好',[],[]).model,'deepseek-chat');
  assert.equal(buildRequest('请推导',[],[]).model,'deepseek-reasoner');
  assert.equal(buildRequest('定义',[],[]).context,undefined);
  assert.ok(payload.stream);
});

test('an answer arriving in another reader after logout cannot restore deleted chat history', () => {
  const shared=new Storage();
  const oldRequest=accountLease(shared,'first'), unaffected=accountLease(shared,'second');
  for(const k of shared.keys()) if(k.startsWith(prefix('first')))shared.removeItem(k);
  assert.equal(oldRequest(),false);
  const nextSession=accountLease(shared,'first');
  assert.equal(oldRequest(),false);
  assert.equal(unaffected(),true);
  assert.equal(nextSession(),true);
});
