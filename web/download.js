(() => {
  'use strict';

  const deck = document.querySelector('[data-deck]');
  if (!deck) return;
  const slides = Array.from(deck.querySelectorAll('[data-slide][id]'));
  if (!slides.length) return;
  const pages = slides.map(slide => slide.id);
  const nav = document.querySelectorAll('[data-page]');
  const prev = document.querySelectorAll('[data-prev]');
  const next = document.querySelectorAll('[data-next]');
  const current = document.querySelectorAll('[data-current]');
  const announcement = document.querySelector('[data-announce]');
  let index = -1;

  function show(page) {
    if (page === index || !slides[page]) return;
    const last = slides[index];
    const slide = slides[page];
    const focused = document.activeElement;
    deck.dataset.direction = page < index ? 'prev' : 'next';
    index = page;
    slide.removeAttribute('inert');
    slide.removeAttribute('aria-hidden');
    slide.classList.add('is-active');

    // Move focus out of a departing panel or an endpoint button about to be disabled.
    if (last && (last.contains(focused) ||
        (page === 0 && focused?.closest('[data-prev]')) ||
        (page === slides.length - 1 && focused?.closest('[data-next]')))) {
      const heading = slide.querySelector('h1,h2') || slide;
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
    }

    slides.forEach(other => {
      if (other === slide) return;
      other.setAttribute('inert', '');
      other.setAttribute('aria-hidden', 'true');
      other.classList.remove('is-active');
    });
    for (const item of nav) {
      if (item.dataset.page === slide.id) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    for (const button of prev) button.disabled = page === 0;
    for (const button of next) button.disabled = page === slides.length - 1;
    for (const label of current) label.textContent = String(page + 1).padStart(2, '0');
    if (last) {
      slide.scrollTop = 0;
      deck.scrollTop = 0;
      if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
      if (announcement) {
        const title = slide.dataset.title || slide.querySelector('h1,h2')?.textContent.trim() || '';
        announcement.textContent = '第 ' + (page + 1) + ' 页，共 ' + slides.length + ' 页。' + title;
      }
    }
  }

  function fromLocation() {
    const page = pages.indexOf(location.hash.slice(1));
    if (page !== -1) show(page);
    else if (!location.hash || index === -1) show(0);
  }
  function go(page) {
    if (page === index || !slides[page]) return;
    history.pushState(null, '', '#' + slides[page].id);
    show(page);
  }

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const control = event.target.closest?.('a[href^="#"],[data-prev],[data-next]');
    if (!control) return;
    let page;
    if (control.hasAttribute('data-prev')) page = index - 1;
    else if (control.hasAttribute('data-next')) page = index + 1;
    else page = pages.indexOf(control.hash.slice(1));
    if (!slides[page]) return;
    event.preventDefault();
    go(page);
  });

  // Let an overflowing slide, its illustration, or the document finish its own scroll first.
  function canScroll(start, delta, horizontal) {
    for (let node = start; node; node = node.parentElement) {
      const size = horizontal ? node.clientWidth : node.clientHeight;
      const extent = horizontal ? node.scrollWidth : node.scrollHeight;
      if (extent <= size + 1) continue;
      const style = getComputedStyle(node);
      const overflow = horizontal ? style.overflowX : style.overflowY;
      if (!/^(auto|scroll|overlay)$/.test(overflow) &&
          !(node === document.scrollingElement && overflow === 'visible')) continue;
      const position = horizontal ? node.scrollLeft : node.scrollTop;
      if (delta > 0 ? position + size < extent - 1 : position > 1) return true;
    }
    return false;
  }
  const editable = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),video,audio';
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.target.closest?.(editable)) return;
    const moves = {ArrowRight:1, ArrowDown:1, PageDown:1, ArrowLeft:-1, ArrowUp:-1, PageUp:-1};
    const delta = moves[event.key];
    let page;
    if (event.key === 'Home') page = 0;
    else if (event.key === 'End') page = slides.length - 1;
    else if (delta) {
      const start = slides[index].contains(event.target) ? event.target : slides[index];
      if (canScroll(start, delta, event.key === 'ArrowRight' || event.key === 'ArrowLeft')) return;
      page = index + delta;
    } else return;
    if (!slides[page] || page === index) return;
    event.preventDefault();
    if (!event.repeat) go(page);
  });

  let lastWheel = -Infinity, lastSign = 0, wheelDistance = 0, wheelAction = '';
  deck.addEventListener('wheel', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const delta = horizontal ? event.deltaX : event.deltaY;
    if (!delta) return;
    const sign = Math.sign(delta);
    // A trackpad continues to emit momentum events after the first panel has changed.
    if (event.timeStamp - lastWheel > 180 || sign !== lastSign) {
      wheelDistance = 0;
      wheelAction = '';
    }
    lastWheel = event.timeStamp;
    lastSign = sign;
    if (wheelAction === 'turn') {
      event.preventDefault();
      return;
    }
    if (canScroll(event.target, delta, horizontal)) wheelAction = 'scroll';
    if (wheelAction === 'scroll' || !slides[index + sign]) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? deck.clientHeight : 1;
    wheelDistance += Math.abs(delta) * unit;
    if (wheelDistance >= 42) {
      wheelAction = 'turn';
      go(index + sign);
    }
  }, {passive:false});

  let touch = null;
  deck.addEventListener('touchstart', event => {
    touch = null;
    if (event.touches.length !== 1 || event.target.closest(editable)) return;
    const point = event.touches[0];
    // Reserve the OS back gesture at the edge of the screen.
    if (point.clientX < 20 || point.clientX > window.innerWidth - 20) return;
    touch = {id:point.identifier, x:point.clientX, y:point.clientY, target:event.target};
  }, {passive:true});
  deck.addEventListener('touchcancel', () => { touch = null; }, {passive:true});
  deck.addEventListener('touchend', event => {
    const start = touch;
    touch = null;
    if (!start || event.touches.length || event.changedTouches.length !== 1) return;
    const point = event.changedTouches[0], dx = start.x - point.clientX;
    if (point.identifier !== start.id || Math.abs(dx) < 48 || Math.abs(dx) < 1.5 * Math.abs(start.y - point.clientY) ||
        canScroll(start.target, dx, true)) return;
    if (!slides[index + Math.sign(dx)]) return;
    if (event.cancelable) event.preventDefault();
    go(index + Math.sign(dx));
  }, {passive:false});

  window.addEventListener('popstate', fromLocation);
  window.addEventListener('hashchange', fromLocation);
  fromLocation();
  document.documentElement.classList.add('deck-ready');
})();
