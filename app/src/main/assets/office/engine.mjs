export async function openSource(name, width, url='./source') {
  const source = await fetch(url, { cache: 'no-store' });
  if (!source.ok) throw new Error('无法读取本地文件');
  const bytes = new Uint8Array(await source.arrayBuffer());
  if (/\.(pptx?|pptm|ppsx?|ppsm|potx?|potm)$/i.test(name)) {
    const { presentation } = await import('./presentation.mjs');
    return presentation(bytes);
  }
  const { Odr } = await import('./vendor/index.js');
  const odr = await Odr.load();
  // A compound Office file can arrive without a meaningful extension or MIME type.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && !/\.(doc|dot|xls|xlt)$/i.test(name) &&
      odr.detect(bytes, name).fileTypes.includes(odr.enums.FileType.ppt)) {
    const { presentation } = await import('./presentation.mjs');
    return presentation(bytes);
  }
  return decode(odr, bytes, name, width);
}

export function decode(odr, bytes, name, width) {
  const doc = odr.open(bytes, {
    name, viewportWidth: width, viewportMode: odr.enums.HtmlViewportMode.fit_width_by_view,
    pageLayout: odr.enums.HtmlPageLayout.continuous, editable: false, allowExternalContent: false,
    colorScheme: odr.enums.HtmlColorScheme.light, embedImages: true, lazyLayout: false, spreadsheetGrid: false, keyboardNavigation: false
  });
  try {
    if (doc.isPasswordEncrypted()) throw new Error('此文件已加密，请下载后用 Office 打开');
    const views = doc.listViews();
    if (!views.length) throw new Error('此文件没有可预览的页面');
    const type = odr.enums.FileType;
    const slides = [type.ppt, type.pptx, type.odp, type.key].includes(doc.fileType);
    const sheets = [type.xls, type.xlsx, type.xlsb, type.ods, type.numbers].includes(doc.fileType);
    // The first view contains the whole document; the rest correspond to individual slides/sheets.
    const all = views[0];
    const choices = [];
    const parts = views.slice(1);
    if (!parts.length || (!slides && !sheets) || (slides && bytes.length <= 8 * 1024 * 1024 && parts.length <= 30))
      choices.push({ index: all.index, name: slides ? '全部幻灯片' : '全文' });
    if (slides || sheets) parts.forEach((view, i) => choices.push({
      index: view.index, name: slides ? '第 ' + (i + 1) + ' 张' : view.name || ('工作表 ' + (i + 1))
    }));
    return {
      choices,
      render(index) { return doc.render(index).html; },
      close() { doc.close(); }
    };
  } catch (error) { doc.close(); throw error; }
}
