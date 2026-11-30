// 채용공고 URL → 본문 텍스트 (+ 이미지 공고 URL)
// 1차: 정적 HTML 요청  2차: 본문이 부족하면 헤드리스 브라우저로 렌더링(iframe 포함)
import dns from 'node:dns/promises';
import net from 'node:net';
import { createRequire } from 'node:module';

const MAX_TEXT = 30000;
const MIN_GOOD_TEXT = 300;

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  // IPv4 매핑 주소: ::ffff:10.0.0.1 또는 16진수 표기 ::ffff:a00:1
  const mapped = v.match(/^(?:0*:)*:?ffff:(.+)$/);
  if (mapped) {
    const rest = mapped[1];
    if (net.isIPv4(rest)) return isPrivateIp(rest);
    const hex = rest.split(':');
    if (hex.length === 2) {
      const n = (parseInt(hex[0], 16) << 16 >>> 0) + parseInt(hex[1], 16);
      return isPrivateIp([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
    }
    return true;
  }
  if (v.startsWith('64:ff9b:')) return true;   // NAT64 — 보수적으로 차단
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

/** 공개 인터넷 주소인지 확인 (테스트에서만 ALLOW_PRIVATE_FETCH=1 로 해제) */
export async function assertPublicUrl(u) {
  const url = u instanceof URL ? u : new URL(u);
  if (!['http:', 'https:'].includes(url.protocol)) throw new UserError('http/https 주소만 지원합니다.');
  if (process.env.ALLOW_PRIVATE_FETCH === '1') return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (addrs.some((a) => isPrivateIp(a.address))) throw new UserError('내부망 주소는 불러올 수 없습니다.');
  return url;
}

export class UserError extends Error {}

export function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|dt|dd)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

/** 리다이렉트도 매 단계 주소 검사 */
export async function safeFetch(startUrl, { accept = 'text/html,text/plain', maxBytes = 3_000_000 } = {}) {
  let current = await assertPublicUrl(startUrl);
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JasoCoach/1.0)', Accept: accept, 'Accept-Language': 'ko-KR,ko;q=0.9' },
    });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      current = await assertPublicUrl(new URL(loc, current));
      continue;
    }
    if (!res.ok) throw new UserError(`페이지를 불러오지 못했습니다 (HTTP ${res.status}).`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) throw new UserError('파일이 너무 큽니다.');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new UserError('파일이 너무 큽니다.');
    return { url: current, buf, contentType: res.headers.get('content-type') || '' };
  }
  throw new UserError('리다이렉트가 너무 많습니다.');
}

async function staticFetch(url) {
  const { buf } = await safeFetch(url);
  const html = buf.toString('utf8');
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
  return { title, text: htmlToText(html).slice(0, MAX_TEXT), images: [], via: 'static' };
}

let playwright;
function loadPlaywright() {
  if (playwright !== undefined) return playwright;
  try { playwright = createRequire(import.meta.url)('playwright'); }
  catch { playwright = null; }
  return playwright;
}
export const browserAvailable = () => Boolean(loadPlaywright());

let browserPromise;
async function getBrowser() {
  const pw = loadPlaywright();
  if (!pw) return null;
  if (!browserPromise) {
    browserPromise = pw.chromium.launch({ args: ['--no-sandbox'] }).catch((e) => { browserPromise = null; throw e; });
  }
  return browserPromise;
}

async function renderFetch(url) {
  const browser = await getBrowser();
  if (!browser) return null;
  const context = await browser.newContext({ locale: 'ko-KR', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36 JasoCoach/1.0' });
  const page = await context.newPage();
  // 페이지가 내부망을 호출하지 못하도록 모든 요청을 검사, 동영상·폰트는 생략
  const hostCache = new Map();
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (['media', 'font', 'websocket'].includes(req.resourceType())) return route.abort();
    try {
      const u = new URL(req.url());
      if (u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
      if (!hostCache.has(u.host)) hostCache.set(u.host, assertPublicUrl(u).then(() => true, () => false));
      return (await hostCache.get(u.host)) ? route.continue() : route.abort();
    } catch { return route.abort(); }
  });
  try {
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    const title = await page.title();
    // 메인 문서와 모든 iframe 중 본문이 가장 긴 것을 고른다 (사람인/잡코리아 상세는 iframe 안에 있는 경우가 많음)
    let best = { text: '', images: [] };
    for (const frame of page.frames()) {
      const r = await frame.evaluate(() => {
        const text = document.body ? document.body.innerText : '';
        const images = [...document.images]
          .filter((im) => im.naturalWidth >= 400 && im.naturalHeight >= 300)
          .map((im) => im.currentSrc || im.src)
          .filter((s) => /^https?:/.test(s));
        return { text, images };
      }).catch(() => null);
      if (r && (r.text.length + r.images.length * 500) > (best.text.length + best.images.length * 500)) best = r;
    }
    const text = best.text.split('\n').map((l) => l.trim()).filter(Boolean).join('\n').slice(0, MAX_TEXT);
    return { title, text, images: [...new Set(best.images)].slice(0, 8), via: 'browser' };
  } finally {
    await context.close();
  }
}

export async function fetchPosting(rawUrl) {
  let url;
  try { url = new URL(String(rawUrl || '')); } catch { throw new UserError('올바른 URL이 아닙니다.'); }
  await assertPublicUrl(url);

  let result = null;
  let staticErr = null;
  try { result = await staticFetch(url); } catch (e) { staticErr = e; }

  if (!result || result.text.length < MIN_GOOD_TEXT) {
    try {
      const rendered = await renderFetch(url);
      if (rendered && (!result || rendered.text.length + rendered.images.length * 500 > result.text.length)) result = rendered;
    } catch (e) {
      console.error('[fetch] 브라우저 렌더링 실패', e.message);
    }
  }
  if (!result) throw staticErr || new UserError('페이지를 불러오지 못했습니다.');

  if (result.text.length < MIN_GOOD_TEXT) {
    result.warning = result.images.length
      ? `본문 글자가 적고 공고 이미지 ${result.images.length}장을 찾았습니다. '이미지에서 글자 읽기'로 내용을 추출해 보세요.`
      : browserAvailable()
        ? '본문을 거의 찾지 못했습니다. 로그인이 필요한 페이지일 수 있어요. 공고 내용을 직접 복사해 붙여넣어 주세요.'
        : '본문이 거의 없습니다. 자바스크립트로 그려지는 페이지는 서버에 헤드리스 브라우저(Playwright)가 있어야 불러올 수 있습니다. 공고 내용을 직접 붙여넣어 주세요.';
  }
  return result;
}

/** 공고 이미지 다운로드 → Claude 비전 입력용 base64 */
export async function downloadImage(rawUrl) {
  const { buf, contentType } = await safeFetch(rawUrl, { accept: 'image/*', maxBytes: 5_000_000 });
  const type = contentType.split(';')[0].trim();
  if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type)) throw new UserError('지원하지 않는 이미지 형식입니다.');
  return { media_type: type, data: buf.toString('base64') };
}

export async function closeBrowser() {
  if (browserPromise) (await browserPromise.catch(() => null))?.close();
}
