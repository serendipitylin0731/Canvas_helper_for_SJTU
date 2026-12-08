// Called only in a document on the official teaching portal.
(function queryAcademic(slot, path, body, field, fields) {
  if (location.origin !== 'https://i.sjtu.edu.cn') return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  const run = async () => {
    const response = await fetch(path, {
      method: 'POST', credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
      headers: {'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With':'XMLHttpRequest', 'Accept':'application/json'},
      body, signal: controller.signal
    });
    const status = response.status;
    if (response.type === 'opaqueredirect' || [401,901].includes(status) ||
        response.headers.get('sessionstatus')?.toLowerCase() === 'timeout') return {error:'login',status};
    if (!response.ok) return {error:'http',status};
    if (Number(response.headers.get('content-length')) > 8 * 1024 * 1024) return {error:'size'};
    const raw = await response.text();
    if (raw.length > 8 * 1024 * 1024) return {error:'size'};
    if (raw.trimStart().startsWith('<')) {
      return {error:/jaccount\.sjtu\.edu\.cn|\/jaccountlogin|login_slogin\.html/i.test(raw)?'login':'html',status};
    }
    let data;
    try { data = JSON.parse(raw); } catch (_) { return {error:'json',status}; }
    if (!Array.isArray(data?.[field])) return {error:'schema',status};
    // The teaching portal overrides Array.prototype.filter with a nonstandard signature.
    const select = (row, keys) => {
      const result = {};
      for (const key of keys) if (row && row[key]!=null) result[key]=row[key];
      return result;
    };
    const owner = ['xh','XH','xh_id','XH_ID'];
    if (field === 'kbList') {
      const keys = ['kcmc','kch','xf','jxb_id','jxbmc','xqj','jcs','jc','zcd','cdmc','xm','xqmc'];
      return {data:{kbList:data.kbList.map(row=>select(row,keys)),
        xsxx:select(data.xsxx,[...owner,'xqksrq']),xqksrq:data.xqksrq}};
    }
    const keys = [...owner,...(fields || ['kcmc','kch','xf','jxb_id','xnm','xqm','xnmmc','xqmmc','cj','jd'])];
    return {data:{items:data.items.map(row=>select(row,keys)),totalPage:data.totalPage}};
  };
  run().then(value => {window[slot] = value;}, error => {
    window[slot] = {error:error?.name === 'AbortError'?'timeout':'network'};
  }).finally(() => clearTimeout(timer));
  return true;
})
