(function () {
    // This expression runs only on an explicit share from a file preview or the original Canvas course.
    const canvas = location.hostname === 'oc.sjtu.edu.cn';
    const root = canvas ? document.querySelector('#wiki_page_show .show-content, #assignment_show .description, .user_content, main#content, #content') : document.body;
    if (!root || document.querySelector('input[type=password]')) return '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const rows = [];
    let count = 0, node;
    function visibleChar(textNode, y, after) {
        let a = 0, b = textNode.length;
        while (a < b) {
            const mid = (a + b) >>> 1;
            range.setStart(textNode, mid);
            range.setEnd(textNode, mid + 1);
            const r = range.getBoundingClientRect();
            if ((after ? r.top : r.bottom) <= y) a = mid + 1; else b = mid;
        }
        return a;
    }
    while ((node = walker.nextNode()) && count < 12000) {
        const element = node.parentElement;
        if (!element || !node.length || !node.nodeValue.trim() ||
            element.closest('script,style,textarea,select,button,input,nav,aside,form,[hidden],[aria-hidden=true],[contenteditable=true]')) continue;
        range.selectNodeContents(node);
        const area = range.getBoundingClientRect();
        if (!area.width || !area.height || area.bottom <= 0 || area.right <= 0 ||
            area.top >= innerHeight || area.left >= innerWidth) continue;
        const start = area.top < 0 ? visibleChar(node, 0, false) : 0;
        const end = area.bottom > innerHeight ? visibleChar(node, innerHeight, true) : node.length;
        const text = node.nodeValue.slice(start, Math.min(end, start + 12000 - count)).trim();
        if (text) { rows.push(text); count += text.length + 1; }
    }
    return rows.join('\n');
})()
