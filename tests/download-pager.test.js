const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../web/download.js'), 'utf8');

function pageFixture(hash = '') {
  const handlers = new Map();
  const window = {innerWidth:390, addEventListener(type, cb) { handlers.set(type, cb); }};
  const ids = ['overview', 'agenda', 'library', 'assistant', 'download'];
  const document = {addEventListener:window.addEventListener, activeElement:null};
  function element(options = {}) {
    const attrs = new Map();
    const node = {
      dataset:{}, classList:new Set(), clientWidth:390, clientHeight:640,
      scrollWidth:390, scrollHeight:640, scrollTop:0, scrollLeft:0,
      setAttribute:(name,value)=>attrs.set(name,value), removeAttribute:name=>attrs.delete(name),
      hasAttribute:name=>attrs.has(name), getAttribute:name=>attrs.get(name),
      addEventListener:window.addEventListener, focus(){document.activeElement=this;},
      querySelector(){return this.heading;},
      contains(other){return other===this || (other?.parentElement && this.contains(other.parentElement));},
      closest(selector){
        if(selector==='[data-prev]')return this.hasAttribute('data-prev')?this:null;
        if(selector==='[data-next]')return this.hasAttribute('data-next')?this:null;
        if(selector.includes('[href^="#"]'))return this.control?this:null;
        return this.editable?this:null;
      },
      ...options
    };
    node.classList.remove = node.classList.delete;
    return node;
  }
  const root = element();
  const deck = element({parentElement:root});
  const slides = ids.map(id => {
    const slide = element({id,dataset:{title:id},parentElement:deck});
    slide.heading = element({textContent:id,parentElement:slide});
    return slide;
  });
  const nav = ids.map(id=>element({dataset:{page:id},hash:'#'+id,control:true}));
  const previous=element({control:true}), next=element({control:true});
  previous.setAttribute('data-prev','');next.setAttribute('data-next','');
  const current=element(),announce=element();
  const groups={'[data-page]':nav,'[data-prev]':[previous],'[data-next]':[next],'[data-current]':[current]};
  Object.assign(document, {documentElement:root, scrollingElement:root, activeElement:root,
    querySelector:selector=>selector==='[data-deck]'?deck:announce,
    querySelectorAll:selector=>groups[selector]});
  deck.querySelectorAll=()=>slides;
  const location={hash},visited=[];
  const history={pushState(_state,_title,value){visited.push(value);location.hash=value;}};
  vm.runInNewContext(source,{document,window,location,history,getComputedStyle:node=>({
    overflowX:node.overflowX||'visible',overflowY:node.overflowY||'visible'
  })});
  function fire(type,options={}){
    const event={target:root,button:0,timeStamp:0,deltaX:0,deltaY:0,cancelable:true,
      defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...options};
    handlers.get(type)(event);
    return event;
  }
  return {root,deck,slides,nav,previous,next,current,announce,location,visited,document,fire,element};
}

test('deep links, navigation controls and browser history keep the active panel accessible',()=>{
  const f=pageFixture('#download');
  assert.equal(f.current.textContent,'05');
  assert.equal(f.slides[0].getAttribute('aria-hidden'),'true');
  assert(f.slides[0].hasAttribute('inert'));
  assert.equal(f.nav[4].getAttribute('aria-current'),'page');
  assert(f.next.disabled);
  assert.equal(f.fire('click',{target:f.nav[0],ctrlKey:true}).defaultPrevented,false);
  f.fire('keydown',{key:'Home'});
  assert.equal(f.location.hash,'#overview');
  assert.equal(f.deck.dataset.direction,'prev');
  assert(!f.slides[0].hasAttribute('inert'));
  assert(f.previous.disabled);
  const jump=f.element({hash:'#download',control:true,parentElement:f.slides[0]});
  jump.focus();
  f.fire('click',{target:jump});
  assert.equal(f.document.activeElement,f.slides[4].heading);
  assert.equal(f.announce.textContent,'第 5 页，共 5 页。download');
  f.location.hash='#overview';f.fire('popstate');f.fire('hashchange');
  assert.equal(f.current.textContent,'01');
  assert.deepEqual(f.visited,['#overview','#download']);
  f.fire('click',{target:f.next});
  assert.equal(f.current.textContent,'02');
  f.fire('keydown',{key:'End',target:f.element({editable:true})});
  assert.equal(f.current.textContent,'02');
});

test('one wheel gesture turns one panel or scrolls overflowing content',()=>{
  const f=pageFixture();
  const wheel=(deltaY,timeStamp)=>f.fire('wheel',{target:f.slides[Number(f.current.textContent)-1],deltaY,timeStamp});
  wheel(12,0);wheel(32,25);wheel(100,86);wheel(20,115);
  assert.equal(f.current.textContent,'02');
  f.slides[1].scrollHeight=920;f.slides[1].overflowY='auto';
  assert(!wheel(80,450).defaultPrevented);
  f.slides[1].scrollTop=280;
  wheel(75,472);
  assert.equal(f.current.textContent,'02');
  wheel(60,740);
  assert.equal(f.current.textContent,'03');
  f.fire('wheel',{target:f.slides[2],deltaY:100,ctrlKey:true,timeStamp:950});
  assert.equal(f.current.textContent,'03');
});

test('horizontal swipes turn panels and vertical or edge gestures preserve native navigation',()=>{
  const f=pageFixture('#agenda');
  function swipe(x,y,dx,dy){
    const target=f.slides[Number(f.current.textContent)-1];
    const point=(clientX,clientY)=>({identifier:2,clientX,clientY});
    f.fire('touchstart',{target,touches:[point(x,y)]});
    return f.fire('touchend',{target,touches:[],changedTouches:[point(x+dx,y+dy)]});
  }
  assert(!swipe(205,400,9,-150).defaultPrevented);
  assert(!swipe(3,400,110,4).defaultPrevented);
  assert.equal(f.current.textContent,'02');
  assert(swipe(220,400,-110,8).defaultPrevented);
  assert.equal(f.current.textContent,'03');
  swipe(90,380,120,5);
  assert.equal(f.current.textContent,'02');
});
