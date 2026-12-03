(() => {
  'use strict';

  const deck = document.querySelector('[data-deck]');
  if (!deck) return;
  const slides = Array.from(deck.querySelectorAll('[data-slide][id]'));
  if (!slides.length) return;
  const pages = slides.map(slide => slide.id);
  const nav = document.querySelectorAll('[data-page]');
  const announcement = document.querySelector('[data-announce]');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const horizontalPages = window.matchMedia('(max-width: 860px), (hover: none) and (pointer: coarse)');
  const moving = new Map();
  let index = -1;
  let touch = null;

  function animated() {
    return !reducedMotion.matches && typeof deck.animate === 'function';
  }

  function clearMotion() {
    for (const [slide, animation] of moving) {
      if (animation) {
        animation.onfinish = null;
        animation.cancel();
      }
      slide.style.transform = '';
      slide.classList.remove('is-moving');
    }
    moving.clear();
  }

  // Measure the currently visible pages before interrupting a transition. For a
  // direct jump, place only the destination next to this uninterrupted strip.
  function positionsFor(page) {
    const destination = slides[page];
    const positions = new Map();
    let forward = page > index;
    if (moving.size) {
      const frame = deck.getBoundingClientRect();
      for (const slide of moving.keys()) {
        const box = slide.getBoundingClientRect();
        const offset = horizontalPages.matches
          ? (box.left - frame.left) / frame.width
          : (box.top - frame.top) / frame.height;
        if (slide === destination) forward = offset > 0;
        if (Math.abs(offset) < 1) positions.set(slide, offset);
      }
    }
    if (!positions.size) positions.set(slides[index], 0);
    if (!positions.has(destination)) {
      const offsets = [...positions.values()];
      positions.set(destination, forward ? Math.max(...offsets) + 1 : Math.min(...offsets) - 1);
    }
    clearMotion();
    return positions;
  }

  function translate(pagesAway) {
    const distance = (pagesAway * 100) + '%';
    return horizontalPages.matches ? 'translate3d(' + distance + ',0,0)' : 'translate3d(0,' + distance + ',0)';
  }

  function settle(positions, destination) {
    const distance = positions.get(destination);
    if (Math.abs(distance) < .001) return;
    const timing = {
      duration: 610 * Math.min(1.12, Math.sqrt(Math.abs(distance))),
      easing: 'cubic-bezier(.25,.13,.23,1)',
      fill: 'both'
    };
    for (const [slide, start] of positions) {
      slide.classList.add('is-moving');
      moving.set(slide, slide.animate([
        {transform:translate(start)},
        {transform:translate(start - distance)}
      ], timing));
    }
    moving.get(destination).onfinish = clearMotion;
  }

  function show(page) {
    if (page === index || !slides[page]) return;
    const last = slides[index];
    const slide = slides[page];
    const positions = last && animated() ? positionsFor(page) : null;
    if (!positions) clearMotion();
    touch = null;
    index = page;
    slide.removeAttribute('inert');
    slide.removeAttribute('aria-hidden');
    slide.classList.add('is-active');
    if (last) {
      // A visible page brought back during a reversal keeps its scroll position.
      if (!positions || Math.abs(positions.get(slide)) >= 1) slide.scrollTop = 0;
      if (last.contains(document.activeElement)) {
        const heading = slide.querySelector('h1,h2') || slide;
        heading.tabIndex = -1;
        heading.focus({preventScroll:true});
      }
    }
    for (const other of slides) {
      if (other === slide) continue;
      other.setAttribute('inert', '');
      other.setAttribute('aria-hidden', 'true');
      other.classList.remove('is-active');
    }
    for (const item of nav) {
      if (item.dataset.page === slide.id) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    if (last && announcement) {
      const title = slide.dataset.title || slide.querySelector('h1,h2')?.textContent.trim() || '';
      announcement.textContent = '第 ' + (page + 1) + ' 页，共 ' + slides.length + ' 页。' + title;
    }
    if (positions) settle(positions, slide);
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
    const anchor = event.target.closest?.('a[href^="#"]');
    if (!anchor) return;
    const page = pages.indexOf(anchor.hash.slice(1));
    if (page === -1) return;
    event.preventDefault();
    go(page);
  });

  function canScroll(start, delta, horizontal) {
    for (let node = start; node && node !== deck; node = node.parentElement) {
      const size = horizontal ? node.clientWidth : node.clientHeight;
      const extent = horizontal ? node.scrollWidth : node.scrollHeight;
      if (extent <= size + 1) continue;
      const style = getComputedStyle(node);
      const overflow = horizontal ? style.overflowX : style.overflowY;
      if (!/^(auto|scroll|overlay)$/.test(overflow)) continue;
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
      const slide = slides[index];
      const inside = slide.contains(event.target);
      const horizontal = event.key === 'ArrowRight' || event.key === 'ArrowLeft';
      if (canScroll(inside ? event.target : slide, delta, horizontal)) {
        if (!inside && !horizontal) {
          event.preventDefault();
          slide.scrollBy(0, delta * (event.key.startsWith('Page') ? slide.clientHeight * .9 : 40));
        }
        return;
      }
      page = index + delta;
    } else return;
    if (!slides[page] || page === index) return;
    event.preventDefault();
    if (!event.repeat) go(page);
  });

  let lastWheel = -Infinity, lastSign = 0, wheelDistance = 0, wheelAction = '';
  deck.addEventListener('wheel', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (horizontalPages.matches && Math.abs(event.deltaX) < 1.35 * Math.abs(event.deltaY)) return;
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const delta = horizontal ? event.deltaX : event.deltaY;
    if (!delta) return;
    const sign = Math.sign(delta);
    // The momentum at the end of a touchpad gesture belongs to the same page.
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

  function cancelDrag() {
    if (touch?.positions) settle(positionsFor(index), slides[index]);
    touch = null;
  }
  deck.addEventListener('touchstart', event => {
    cancelDrag();
    if (event.touches.length !== 1 || event.target.closest(editable)) return;
    const point = event.touches[0];
    if (point.clientX < 20 || point.clientX > window.innerWidth - 20) return;
    touch = {id:point.identifier, x:point.clientX, y:point.clientY, target:event.target};
  }, {passive:true});

  function dragDistance(point) {
    const dx = touch.x - point.clientX, dy = touch.y - point.clientY;
    if (touch.page === undefined) {
      const x = Math.abs(dx), y = Math.abs(dy);
      const travel = Math.max(x, y);
      if (travel < 8) return 0;
      // Leave diagonal movement to the browser until a single intent is clear.
      if (Math.min(x, y) * 1.35 > travel) {
        if (travel > 18) touch = null;
        return 0;
      }
      touch.horizontal = x > y;
      if (horizontalPages.matches && !touch.horizontal) {
        touch = null;
        return 0;
      }
      const delta = touch.horizontal ? dx : dy;
      const page = index + Math.sign(delta);
      if (!slides[page] || canScroll(touch.target, delta, touch.horizontal)) {
        touch = null;
        return 0;
      }
      touch.page = page;
      // An adjacent panel starts at its beginning when shown under the finger.
      if (!moving.has(slides[page])) slides[page].scrollTop = 0;
    }
    return touch.horizontal ? dx : dy;
  }

  deck.addEventListener('touchmove', event => {
    if (!touch || event.touches.length !== 1) return;
    const point = event.touches[0];
    if (point.identifier !== touch.id) return;
    const distance = dragDistance(point);
    if (!touch || touch.page === undefined) return;
    if (!event.cancelable) {
      cancelDrag();
      return;
    }
    event.preventDefault();
    if (!animated()) return;
    if (!touch.positions) touch.positions = positionsFor(touch.page);
    const span = touch.horizontal ? deck.clientWidth : deck.clientHeight;
    const sign = Math.sign(touch.page - index);
    const progress = sign * Math.min(1, Math.max(0, sign * distance / span));
    for (const [slide, offset] of touch.positions) {
      slide.classList.add('is-moving');
      slide.style.transform = translate(offset - progress);
      moving.set(slide, null);
    }
  }, {passive:false});
  deck.addEventListener('touchcancel', cancelDrag, {passive:true});
  deck.addEventListener('touchend', event => {
    if (!touch || event.touches.length || event.changedTouches.length !== 1) return;
    const point = event.changedTouches[0];
    if (point.identifier !== touch.id) return;
    const distance = dragDistance(point);
    if (!touch || touch.page === undefined) { cancelDrag(); return; }
    if (distance * Math.sign(touch.page - index) < 48) { cancelDrag(); return; }
    if (event.cancelable) event.preventDefault();
    go(touch.page);
  }, {passive:false});

  function resetMotion() {
    touch = null;
    clearMotion();
  }
  reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) resetMotion(); });
  horizontalPages.addEventListener('change', resetMotion);
  window.matchMedia('(orientation: landscape)').addEventListener('change', resetMotion);
  window.addEventListener('popstate', fromLocation);
  window.addEventListener('hashchange', fromLocation);
  fromLocation();
  document.documentElement.classList.add('deck-ready');
})();
