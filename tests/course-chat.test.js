const test = require('node:test');
const assert = require('node:assert/strict');
const {prefix,threadKey,thread,appendTurn,historyMessages,attachment,buildRequest,accountLease} = require('../app/src/main/assets/chat.js');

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

test('page attachments are bounded and direct only image-capable questions to Qwen', () => {
  const image='data:image/jpeg;base64,/9j/';
  // Stub bytes only exercise client selection. The service validates the image contents.
  const raw={title:'第 2 张',text:'课件文字',image,token:'secret'};
  assert.deepEqual(attachment(raw,'deepseek-chat'),{title:'第 2 张',text:'课件文字'});
  assert.deepEqual(attachment(raw,'qwen'),{title:'第 2 张',text:'课件文字',image});
  assert.throws(()=>attachment({image},'deepseek-reasoner'),/Qwen/);
  assert.throws(()=>attachment({image:'https://example.com/secret'},'qwen'),/没有可发送/);
  assert.equal(attachment({text:'x'.repeat(13000)},'qwen').text.length,12000);
});

test('sending without the page option never reads the page or captures an image', async () => {
  let captures=0;
  const read=model=>{captures++; assert.equal(model,'qwen'); return {title:'课件',text:'正文'};};
  assert.deepEqual(await buildRequest('deepseek-chat','你好',[],false,read),{
    model:'deepseek-chat',messages:[{role:'user',content:'你好'}]
  });
  assert.equal(captures,0);
  const attached=await buildRequest('qwen','解释课件',[],true,read);
  assert.deepEqual(attached.context,{title:'课件',text:'正文'});
  assert.equal(captures,1);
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
