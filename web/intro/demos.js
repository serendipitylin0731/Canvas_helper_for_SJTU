(() => {
  'use strict';

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  for (const slide of document.querySelectorAll('[data-demo]')) {
    const toggle = slide.querySelector('[data-demo-toggle]');
    const figure = document.getElementById(toggle.getAttribute('aria-controls'));
    const caption = slide.querySelector('[data-demo-captions]');
    const steps = caption ? caption.dataset.demoCaptions.split('|') : [];
    const staticCaption = caption?.textContent;
    const videos = Array.from(figure.querySelectorAll('video[data-src]'));
    if (videos.length && !videos[0].canPlayType('video/mp4')) continue;

    let paused = motion.matches;
    let inView = !('IntersectionObserver' in window);
    let running = false;
    let started = false;
    let step = 0;
    let timer;
    let playbackAttempt = 0;

    function updateButton() {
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
      }, step === steps.length - 1 ? 4800 : 2600);
    }

    function usePoster(video) {
      video.removeAttribute('data-present');
      video.closest('a').href = video.parentElement.querySelector('img').src;
    }

    for (const video of videos) {
      video.addEventListener('playing', () => {
        if (!running) return;
        video.closest('a').href = video.currentSrc;
      });
      video.addEventListener('error', () => usePoster(video));
    }

    function reconcile() {
      const play = !paused && inView && !document.hidden && slide.classList.contains('is-active');
      if (running === play) return;
      running = play;
      const attempt = ++playbackAttempt;
      window.clearTimeout(timer);
      if (!play) {
        for (const video of videos) video.pause();
        return;
      }

      started = true;
      if (steps.length) displayStep();
      if (!videos.length) return;
      const attempts = videos.map(video => {
        video.muted = true;
        if (!video.poster) video.poster = video.parentElement.querySelector('img').src;
        video.dataset.present = '';
        if (!video.hasAttribute('src') || video.error) video.src = video.dataset.src;
        return video.play();
      });
      // Browsers may require a tap even for silent, inline playback.
      Promise.allSettled(attempts).then(results => {
        if (attempt !== playbackAttempt || results.some(result => result.status === 'fulfilled')) return;
        started = false;
        paused = true;
        for (const video of videos) usePoster(video);
        updateButton();
        reconcile();
      });
    }

    toggle.addEventListener('click', () => {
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
        for (const video of videos) {
          usePoster(video);
          if (video.readyState) video.currentTime = 0;
        }
      }
      updateButton();
      reconcile();
    });

    updateButton();
    toggle.hidden = false;
    reconcile();
  }
})();
