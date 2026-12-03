const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../web/download.js'), 'utf8');
function offset(transform, axis = 'y') {
  const parts = transform?.match(/^translate3d\(([^,]+),([^,]+),0\)$/);
  return parts ? parseFloat(parts[axis === 'x' ? 1 : 2]) / 100 : 0;
}

function pageFixture(hash = '', reduced = false, horizontal = false) {
  const handlers = new Map();
  const listen = (type, callback) => handlers.set(type, callback);
  function mediaQuery(matches) {
    let listener;
    return {matches, addEventListener(type, cb) {listener = cb;}, change(value) {this.matches=value; listener();}};
  }
  const media = mediaQuery(reduced), axis = mediaQuery(horizontal), orientation = mediaQuery(false);
  const window = {innerWidth:390, addEventListener:listen, matchMedia:query=>{
    if (query.includes('reduced-motion')) return media;
    if (query.includes('orientation')) return orientation;
    return axis;
  }};
  const ids = ['overview', 'agenda', 'library', 'assistant', 'download'];
  const document = {addEventListener:listen, activeElement:null};
  function element(options = {}) {
    const attrs = new Map();
    const node = {
      dataset:{}, style:{}, classList:new Set(), clientWidth:390, clientHeight:640,
      scrollWidth:390, scrollHeight:640, scrollTop:0, scrollLeft:0,
      setAttribute:(name,value)=>attrs.set(name,value), removeAttribute:name=>attrs.delete(name),
      hasAttribute:name=>attrs.has(name), getAttribute:name=>attrs.get(name),
      addEventListener:listen, focus(){document.activeElement=this;},
      querySelector(){return this.heading;},
      contains(other){return other===this || (other?.parentElement && this.contains(other.parentElement));},
      closest(selector){return (selector.startsWith('a[href') ? this.control : this.editable) ? this : null;},
      getBoundingClientRect() {
        const position = axis => {
          if (!this.animation) return offset(this.style.transform,axis);
          const {frames,progress} = this.animation;
          const from = offset(frames[0].transform,axis), to = offset(frames[1].transform,axis);
          return from + (to - from) * progress;
        };
        return {left:position('x')*this.clientWidth, width:this.clientWidth,
          top:position('y')*this.clientHeight, height:this.clientHeight};
      },
      animate(frames) {
        this.animation = {frames, progress:0, cancel:()=>{this.animation=null;}};
        return this.animation;
      },
      ...options
    };
    node.classList.remove = node.classList.delete;
    return node;
  }
  const root = element(), deck = element({parentElement:root});
  const slides = ids.map(id => {
    const slide = element({id,dataset:{title:id},parentElement:deck});
    slide.heading = element({textContent:id,parentElement:slide});
    return slide;
  });
  const nav = ids.map(id=>element({dataset:{page:id},hash:'#'+id,control:true}));
  const announce=element();
  Object.assign(document, {documentElement:root, activeElement:root,
    querySelector:selector=>selector==='[data-deck]'?deck:announce,
    querySelectorAll:()=>nav});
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
  const active=()=>slides.find(slide=>slide.classList.has('is-active'));
  const click=page=>fire('click',{target:nav[page]});
  const sample=progress=>{
    for (const slide of slides) if (slide.animation) slide.animation.progress=progress;
  };
  const point=(x,y)=>({identifier:2,clientX:x,clientY:y});
  function swipe(x,y,dx,dy) {
    const target=active();
    fire('touchstart',{target,touches:[point(x,y)]});
    fire('touchmove',{target,touches:[point(x+dx,y+dy)]});
    return fire('touchend',{target,touches:[],changedTouches:[point(x+dx,y+dy)]});
  }
  return {slides,nav,announce,location,visited,document,fire,element,active,click,sample,swipe,point,media,axis,orientation};
}

test('sidebar, deep links and browser history keep focus and announcements aligned',()=>{
  const f=pageFixture('#download', true);
  assert.equal(f.active().id,'download');
  assert.equal(f.slides[0].getAttribute('aria-hidden'),'true');
  assert(f.slides[0].hasAttribute('inert'));
  assert.equal(f.nav[4].getAttribute('aria-current'),'page');
  assert.equal(f.fire('click',{target:f.nav[0],ctrlKey:true}).defaultPrevented,false);
  f.fire('keydown',{key:'Home'});
  assert.equal(f.location.hash,'#overview');
  assert(!f.active().hasAttribute('inert'));
  const jump=f.element({hash:'#download',control:true,parentElement:f.active()});
  jump.focus();
  f.fire('click',{target:jump});
  assert.equal(f.document.activeElement,f.active().heading);
  assert.equal(f.announce.textContent,'第 5 页，共 5 页。download');
  f.location.hash='#overview';f.fire('popstate');f.fire('hashchange');
  assert.equal(f.active().id,'overview');
  assert.deepEqual(f.visited,['#overview','#download']);
  f.click(1);
  f.fire('keydown',{key:'End',target:f.element({editable:true})});
  assert.equal(f.active().id,'agenda');
  assert(f.slides.every(s=>!s.animation));
});

test('one wheel gesture turns one panel or scrolls overflowing content',()=>{
  const f=pageFixture('', true);
  const wheel=(deltaY,timeStamp)=>f.fire('wheel',{target:f.active(),deltaY,timeStamp});
  wheel(12,0);wheel(32,25);wheel(100,86);wheel(20,115);
  assert.equal(f.active().id,'agenda');
  f.active().scrollHeight=920;f.active().overflowY='auto';
  assert(!wheel(80,450).defaultPrevented);
  f.active().scrollTop=280;
  wheel(75,472);
  assert.equal(f.active().id,'agenda');
  wheel(60,740);
  assert.equal(f.active().id,'library');
  f.fire('wheel',{target:f.active(),deltaY:100,ctrlKey:true,timeStamp:950});
  assert.equal(f.active().id,'library');
});

test('wide-screen touch supports both axes and preserves pinch, system edges and native reading scroll',()=>{
  const f=pageFixture('#agenda', true);
  const slide=f.active();
  slide.scrollHeight=940; slide.overflowY='auto';
  assert(!f.swipe(205,400,9,-150).defaultPrevented);
  assert(!f.swipe(3,400,110,4).defaultPrevented);
  slide.scrollTop=300;
  assert(f.swipe(205,400,9,-150).defaultPrevented);
  assert.equal(f.active().id,'library');
  assert(f.swipe(220,400,-110,8).defaultPrevented);
  assert.equal(f.active().id,'assistant');
  f.swipe(90,380,120,5);
  assert.equal(f.active().id,'library');
  f.fire('touchstart',{target:f.active(),touches:[f.point(60,300),f.point(260,300)]});
  assert(!f.fire('touchmove',{target:f.active(),touches:[f.point(60,100),f.point(260,500)]}).defaultPrevented);
  assert.equal(f.active().id,'library');
});

test('long jumps and interrupted moves preserve the position of every visible panel',()=>{
  const f=pageFixture();
  const [home,agenda,library,,download]=f.slides;
  f.click(4);
  assert.deepEqual(f.slides.filter(s=>s.animation),[home,download]);
  f.sample(.41);
  const before=f.slides.map(s=>s.getBoundingClientRect().top);
  f.click(0);
  assert.equal(home.getBoundingClientRect().top,before[0]);
  assert.equal(download.getBoundingClientRect().top,before[4]);
  f.sample(.5);
  const leavingTop=download.getBoundingClientRect().top;
  f.click(2);
  assert.equal(download.getBoundingClientRect().top,leavingTop);
  assert.equal(library.getBoundingClientRect().top,leavingTop+640);
  assert(!agenda.animation);
  library.animation.onfinish();
  assert(f.slides.every(s=>!s.animation&&!s.classList.has('is-moving')));
  assert.equal(f.active(),library);
});

test('drag follows the finger, then settles back on cancellation or instantly on reduced motion',()=>{
  const f=pageFixture();
  const [home,agenda]=f.slides;
  f.fire('touchstart',{target:home,touches:[f.point(180,480)]});
  f.fire('touchmove',{target:home,touches:[f.point(180,320)]});
  assert.equal(home.getBoundingClientRect().top,-160);
  assert.equal(agenda.getBoundingClientRect().top,480);
  assert.equal(f.location.hash,'');
  assert.equal(f.active(),home);
  f.fire('touchcancel');
  assert.equal(home.getBoundingClientRect().top,-160);
  assert.equal(home.animation.frames[1].transform,'translate3d(0,0%,0)');
  f.media.change(true);
  assert(f.slides.every(s=>!s.animation&&!s.classList.has('is-moving')));
});

test('phone swipes only intercept a deliberate horizontal movement, including at vertical scroll boundaries',()=>{
  const f=pageFixture('#agenda', false, true);
  const agenda=f.active();
  for(const scrollTop of [0,120,300]){
    agenda.scrollHeight=940;agenda.overflowY='auto';agenda.scrollTop=scrollTop;
    for(const [dx,dy] of [[0,-110],[4,120],[-105,-94]]){
      assert(!f.swipe(200,480,dx,dy).defaultPrevented);
      assert.equal(f.active(),agenda);
    }
    assert(!f.fire('wheel',{target:agenda, deltaY:120}).defaultPrevented);
  }
  f.fire('touchstart',{target:agenda,touches:[f.point(220,480)]});
  const horizontal=f.fire('touchmove',{target:agenda,touches:[f.point(110,471)]});
  assert(horizontal.defaultPrevented);
  assert.equal(agenda.getBoundingClientRect().left,-110);
  assert.equal(agenda.getBoundingClientRect().top,0);
  f.fire('touchend',{target:agenda,touches:[],changedTouches:[f.point(110,471)]});
  assert.equal(f.active().id,'library');
  f.active().animation.onfinish();
  assert(f.swipe(90,470,115,6).defaultPrevented);
  assert.equal(f.active(),agenda);
});

test('mobile anchor and history transitions share the horizontal axis and cancel on rotation or breakpoint change',()=>{
  const f=pageFixture('', false, true);
  f.click(4);
  assert.equal(offset(f.active().animation.frames[0].transform,'x'),1);
  assert.equal(offset(f.active().animation.frames[0].transform,'y'),0);
  f.sample(.5);
  f.location.hash='#overview';f.fire('popstate');
  assert.equal(offset(f.active().animation.frames[0].transform,'x'),-.5);
  f.orientation.change(true);
  assert(f.slides.every(slide=>!slide.animation));
  assert.equal(f.active().id,'overview');
  f.click(2);
  f.axis.change(false);
  assert(f.slides.every(slide=>!slide.animation));
  assert.equal(f.active().id,'library');
  f.click(3);
  assert.equal(offset(f.active().animation.frames[0].transform,'x'),0);
  assert.equal(offset(f.active().animation.frames[0].transform,'y'),1);
});

test('canceling a full-height drag brings the starting page back from the same edge',()=>{
  const f=pageFixture();
  const [home]=f.slides;
  f.fire('touchstart',{target:home,touches:[f.point(180,675)]});
  f.fire('touchmove',{target:home,touches:[f.point(180,30)]});
  f.fire('touchcancel');
  assert.equal(offset(home.animation.frames[0].transform),-1);
  assert.equal(offset(home.animation.frames[1].transform),0);
  assert.equal(f.active(),home);
});
