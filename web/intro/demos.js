(() => {
  'use strict';

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  for (const slide of document.querySelectorAll('[data-demo]')) {
    const toggle = slide.querySelector('[data-demo-toggle]');
    const figure = toggle ? document.getElementById(toggle.getAttribute('aria-controls')) :
      slide.querySelector('[data-gif-gallery]');
    if (!figure) continue;
    const caption = slide.querySelector('[data-demo-captions]');
    const steps = caption ? caption.dataset.demoCaptions.split('|') : [];
    const staticCaption = caption?.textContent;
    const images = Array.from(figure.querySelectorAll('img[data-animated-src]'), image => ({
      image,
      poster: image.getAttribute('src'),
      animation: image.dataset.animatedSrc,
      link: image.closest('a'),
    }));

    let paused = motion.matches;
    let inView = !('IntersectionObserver' in window);
    let running = false;
    let started = false;
    let step = 0;
    let timer;

    function updateButton() {
      if (!toggle) return;
      toggle.dataset.playing = String(!paused);
      toggle.querySelector('[data-demo-action]').textContent =
        paused ? (started ? '继续演示' : '播放演示') : '暂停演示';
    }

    function displayStep() {
      slide.dataset.demoStep = String(step);
      caption.textContent = steps[step];
      timer = window.setTimeout(() => {
        step = (step + 1) % steps.length;
        displayStep();
      }, step === steps.length - 1 ? 2100 : 1400);
    }

    function setImage({image, link}, source) {
      image.src = source;
      link.href = source;
    }

    for (const picture of images) {
      picture.image.addEventListener('error', () => {
        if (picture.image.getAttribute('src') === picture.animation) setImage(picture, picture.poster);
      });
    }

    function reconcile() {
      const play = !paused && inView && !document.hidden && slide.classList.contains('is-active');
      if (running === play) return;
      running = play;
      window.clearTimeout(timer);
      for (const picture of images) setImage(picture, play ? picture.animation : picture.poster);
      if (!play) return;

      started = true;
      if (steps.length) displayStep();
    }

    toggle?.addEventListener('click', () => {
      paused = !paused;
      updateButton();
      reconcile();
    });
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(([entry]) => {
        inView = entry.isIntersecting;
        reconcile();
      });
      observer.observe(figure);
    }
    new MutationObserver(reconcile).observe(slide, {attributes:true, attributeFilter:['aria-hidden']});
    document.addEventListener('visibilitychange', reconcile);
    motion.addEventListener('change', () => {
      paused = motion.matches;
      if (paused) {
        reconcile();
        started = false;
        step = 0;
        delete slide.dataset.demoStep;
        if (caption) caption.textContent = staticCaption;
      }
      updateButton();
      reconcile();
    });

    updateButton();
    if (toggle) toggle.hidden = false;
    reconcile();
  }
})();
