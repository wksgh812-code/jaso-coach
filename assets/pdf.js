// PDF(IR 자료·사업보고서 등) → 텍스트. 브라우저 안에서 pdf.js 로 처리하며 파일은 어디에도 올라가지 않는다.
let lib;
async function pdfjs() {
  if (!lib) {
    lib = await import('../vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return lib;
}

/** file → { text, pages(전체 쪽수), from, to } — 쪽 범위를 주면 그 부분만 읽는다 */
export async function extractPdfText(file, { from = 1, to = Infinity, onProgress } = {}) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: new URL('../vendor/pdfjs/cmaps/', import.meta.url).href,   // 한글 등 CJK 글꼴의 글자 정보
    cMapPacked: true,
    isEvalSupported: false,
  }).promise;
  const total = doc.numPages;
  const start = Math.max(1, from), end = Math.min(total, to);
  const parts = [];
  for (let p = start; p <= end; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    // 같은 줄(y 좌표가 같은 글자)끼리 묶어 줄바꿈을 되살린다
    let lastY = null, line = '';
    const lines = [];
    for (const it of content.items) {
      if (!('str' in it)) continue;
      const y = Math.round(it.transform[5]);
      if (lastY !== null && Math.abs(y - lastY) > 2) { if (line.trim()) lines.push(line.trim()); line = ''; }
      line += it.str + (it.hasEOL ? '\n' : '');
      lastY = y;
    }
    if (line.trim()) lines.push(line.trim());
    parts.push(lines.join('\n'));
    onProgress?.(p - start + 1, end - start + 1);
  }
  await doc.destroy();
  return { text: parts.join('\n\n').replace(/[ \t]+/g, ' ').trim(), pages: total, from: start, to: end };
}
