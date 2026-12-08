(() => {
  const here = location.origin;
  const origins = ['http://127.0.0.1:8765', 'http://localhost:8765',
    'http://127.0.0.1:13333', 'http://localhost:13333'];
  if (!origins.includes(here) || window !== window.top ||
      !['/','/index.html'].includes(location.pathname)) return;
  const channel = 'sjtu-canvas-helper-teaching-v1';
  const operations = new Set(['probe','probeSSO','canvasBegin','canvasPoll','canvasRead','canvasDisconnect','begin','poll','scope','academicSession','resumeAcademic','lessons','exams','scores','academicCourses','disconnect']);
  window.addEventListener('message', async event => {
    const m = event.data;
    if (event.source !== window || event.origin !== here || m?.channel !== channel || m.direction !== 'request' ||
        typeof m.id !== 'string' || m.id.length > 80 || !operations.has(m.op) ||
        typeof m.owner !== 'string' || m.owner.length > 256) return;
    const reply = {channel,direction:'reply',id:m.id};
    try {
      if (m.op === 'probe'||m.op==='probeSSO') reply.value = !!chrome.runtime.id;
      else {
        const answer = await chrome.runtime.sendMessage({side:'helper', op:m.op, owner:m.owner, args:m.args || {}});
        if (answer?.error) reply.error = answer.error;
        else if (answer && 'value' in answer) reply.value = answer.value;
        else reply.error = '教务扩展尚未就绪';
      }
    } catch (_) { reply.error = '扩展已更新，请刷新本页面重试'; }
    window.postMessage(reply, here);
  });
})();
