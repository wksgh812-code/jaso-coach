// 저장소 — 모든 데이터는 이 브라우저 안에만 저장된다. 서버로 보내지 않는다.
//
// · IndexedDB(DB 'jaso-coach'): 용량이 넉넉해(보통 수백 MB 이상) 모든 데이터를 여기에 둔다.
//     kv/profile : 지원서·경험·기업 목록 등 (자료 본문 제외, 작음)
//     texts/<자료 id> : 기업 자료 본문 (IR·후기 등, 클 수 있음)
// · localStorage(약 5MB, ESG 커리어 맵과 공유): AI 키, 그리고 탭을 닫는 순간의 임시 사본(pending)만 쓴다.
// · IndexedDB 를 쓸 수 없는 브라우저에서는 예전처럼 localStorage 에 저장한다.

const LEGACY_KEY = 'jc-profile-v1';        // v2.2 까지 localStorage 에 쓰던 데이터 (처음 열 때 IndexedDB 로 옮긴다)
const PENDING_KEY = 'jc-profile-pending';  // 탭을 닫을 때 아직 IndexedDB 에 못 쓴 최신 상태
const FALLBACK_TEXTS = 'jc-texts-v1';      // IndexedDB 를 못 쓸 때 자료 본문 보관
const ESG_KEY = 'ecm-profile-v1';          // ESG 커리어 맵(같은 주소)의 경험 데이터

export let backend = 'idb';
const empty = () => ({ apps: [], currentId: null, experiences: [], companies: [] });
const normalize = (s) => ({
  apps: Array.isArray(s?.apps) ? s.apps : [],
  currentId: s?.currentId || null,
  experiences: Array.isArray(s?.experiences) ? s.experiences : [],
  companies: Array.isArray(s?.companies) ? s.companies : [],
  updatedAt: s?.updatedAt || 0,
});
const ts = (s) => (typeof s?.updatedAt === 'number' ? s.updatedAt : Date.parse(s?.updatedAt || 0) || 0);
const readLS = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };

// ---------------- IndexedDB 기본 ----------------
let dbPromise;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB 없음'));
      const req = indexedDB.open('jaso-coach', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('kv'); req.result.createObjectStore('texts'); };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();   // 다른 탭이 DB 를 지우거나 올리면 비켜 준다
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('다른 탭이 저장소를 쓰고 있습니다.'));
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}
/** fn(store) 가 돌려준 요청의 결과를, 트랜잭션이 디스크에 반영된 뒤 돌려준다 */
async function tx(name, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(name, mode, { durability: 'strict' });
    const req = fn(t.objectStore(name));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('저장이 취소되었습니다.'));
  });
}
async function allTexts() {
  const [keys, vals] = await Promise.all([tx('texts', 'readonly', (s) => s.getAllKeys()), tx('texts', 'readonly', (s) => s.getAll())]);
  return new Map(keys.map((k, i) => [k, vals[i]]));
}

/** 상태 안의 자료 본문(text)을 떼어 내 texts 맵으로 옮기고, 본문 길이(chars)만 남긴다 */
function splitTexts(state, texts = new Map()) {
  for (const c of state.companies) {
    for (const src of c.sources || []) {
      if (typeof src.text === 'string') { texts.set(src.id, src.text); src.chars = src.text.length; delete src.text; }
    }
  }
  return texts;
}

// ---------------- 시작: 불러오기 + 예전 데이터 옮기기 ----------------
/** → { state, texts: Map(자료 id → 본문), migrated } */
export async function init() {
  try {
    await openDb();
  } catch (e) {
    console.warn('IndexedDB 를 쓸 수 없어 localStorage 에 저장합니다.', e);
    backend = 'local';
    const state = normalize(readLS(PENDING_KEY) || readLS(LEGACY_KEY));
    const texts = new Map(Object.entries(readLS(FALLBACK_TEXTS) || {}));
    splitTexts(state, texts);
    return { state, texts, migrated: false };
  }

  let profile = await tx('kv', 'readonly', (s) => s.get('profile'));
  let migrated = false;
  const legacy = readLS(LEGACY_KEY);
  if (legacy && !profile) {
    // v2.2 까지의 데이터: 본문을 texts 로, 나머지를 profile 로 옮긴 뒤 localStorage 에서 지운다
    const state = normalize(legacy);
    const texts = splitTexts(state);
    for (const [id, text] of texts) await tx('texts', 'readwrite', (s) => s.put(text, id));
    state.updatedAt = Date.now();
    await tx('kv', 'readwrite', (s) => s.put(state, 'profile'));
    profile = state;
    migrated = true;
  }
  if (legacy && profile) { try { localStorage.removeItem(LEGACY_KEY); } catch { /* 무시 */ } }

  // 탭을 닫을 때 남긴 임시 사본이 더 새것이면 그것을 쓴다
  const pending = readLS(PENDING_KEY);
  if (pending && ts(pending) >= ts(profile)) {
    profile = normalize(pending);
    splitTexts(profile);   // 임시 사본에는 본문이 없지만 혹시 모를 경우 대비
    await tx('kv', 'readwrite', (s) => s.put(profile, 'profile'));
  }
  if (pending) { try { localStorage.removeItem(PENDING_KEY); } catch { /* 무시 */ } }

  return { state: normalize(profile || empty()), texts: await allTexts(), migrated };
}

// ---------------- 저장 ----------------
/** 지원서·경험·기업 목록 저장 (본문 제외) */
export async function saveProfile(state) {
  const snapshot = { ...state, updatedAt: Date.now() };
  if (backend === 'local') {
    localStorage.setItem(PENDING_KEY, JSON.stringify(snapshot));
    return true;
  }
  await tx('kv', 'readwrite', (s) => s.put(JSON.parse(JSON.stringify(snapshot)), 'profile'));
  return true;
}
/** 탭을 닫는 순간: 비동기 저장이 끝나지 못할 수 있으니 작은 사본을 동기로 남긴다 (다음에 열 때 반영) */
export function savePendingSync(state) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify({ ...state, updatedAt: Date.now() })); return true; } catch { return false; }
}
export function clearPending() { if (backend === 'idb') { try { localStorage.removeItem(PENDING_KEY); } catch { /* 무시 */ } } }

export async function putText(id, text) {
  if (backend === 'local') {
    const all = readLS(FALLBACK_TEXTS) || {}; all[id] = text;
    localStorage.setItem(FALLBACK_TEXTS, JSON.stringify(all));   // 공간이 부족하면 예외 → 호출한 쪽에서 안내
    return;
  }
  await tx('texts', 'readwrite', (s) => s.put(text, id));
}
export async function deleteText(id) {
  if (backend === 'local') { const all = readLS(FALLBACK_TEXTS) || {}; delete all[id]; try { localStorage.setItem(FALLBACK_TEXTS, JSON.stringify(all)); } catch { /* 무시 */ } return; }
  await tx('texts', 'readwrite', (s) => s.delete(id));
}

/** 백업 파일로 전체 바꾸기 */
export async function replaceAll(state, texts) {
  if (backend === 'local') {
    localStorage.setItem(FALLBACK_TEXTS, JSON.stringify(Object.fromEntries(texts)));
    return saveProfile(state);
  }
  await tx('texts', 'readwrite', (s) => s.clear());
  for (const [id, text] of texts) await tx('texts', 'readwrite', (s) => s.put(text, id));
  return saveProfile(state);
}

// ---------------- 백업 파일 ----------------
/** 백업 파일에는 자료 본문까지 모두 넣는다 (AI 키는 넣지 않음) */
export function exportJSON(state, texts) {
  const copy = JSON.parse(JSON.stringify(state));
  for (const c of copy.companies) for (const src of c.sources || []) { src.text = texts.get(src.id) || ''; delete src.chars; }
  return JSON.stringify({ app: 'jaso-coach', version: 2, exportedAt: new Date().toISOString(), ...copy }, null, 2);
}
/** → { state, texts } (version 1·2 백업 모두 읽는다) */
export function importJSON(text) {
  const d = JSON.parse(text);
  if (!d || d.app !== 'jaso-coach' || !Array.isArray(d.apps)) throw new Error('자소서 코치 백업 파일이 아닙니다.');
  const state = normalize(d);
  state.currentId ||= state.apps[0]?.id || null;
  return { state, texts: splitTexts(state) };
}

// ---------------- 저장 공간 ----------------
/** → { usage, quota (바이트, 알 수 없으면 null), persisted (영구 저장 여부), backend } */
export async function storageInfo() {
  const out = { usage: null, quota: null, persisted: false, backend };
  try { const e = await navigator.storage?.estimate?.(); if (e) { out.usage = e.usage ?? null; out.quota = e.quota ?? null; } } catch { /* 무시 */ }
  try { out.persisted = !!(await navigator.storage?.persisted?.()); } catch { /* 무시 */ }
  return out;
}
/** 브라우저에 '영구 저장'을 요청 (디스크가 부족해도 자동으로 지우지 않게). 사용자 동작(클릭) 안에서 부르는 것이 좋다 */
export async function requestPersist() {
  try { return !!(await navigator.storage?.persist?.()); } catch { return false; }
}
export function formatBytes(n) {
  if (n == null) return '알 수 없음';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(n / 1e3))}KB`;
}

/** ESG 커리어 맵에 정리한 경험을 이 사이트의 경험 은행 형식으로 변환 (아직 가져오지 않은 것만) */
const ESG_COMP = { problem: '문제해결력', collab: '협업/팀워크', lead: '리더십/주도성', plan: '창의성/기획력', data: '분석력/데이터',
  drive: '책임감/성실성', creative: '창의성/기획력', resp: '책임감/성실성', challenge: '도전정신', customer: '고객지향', global: '글로벌 역량', esg: 'ESG·사회적 가치' };
/** ESG 커리어 맵의 경험 데이터 읽기: 그쪽 IndexedDB(없으면 예전 localStorage) 중 가장 최신 것.
 *  ESG 쪽 DB 가 아직 없으면 만들지 않고 그냥 돌아온다(빈 DB 를 만들면 ESG 커리어 맵이 저장소를 못 찾는다). */
async function readEsgProfile() {
  const ok = (p) => p && Array.isArray(p.experiences);
  const fromIdb = await new Promise((resolve) => {
    let req;
    try { req = indexedDB.open('esg-career-map'); } catch { return resolve(null); }
    req.onupgradeneeded = () => req.transaction.abort();   // DB 가 없다는 뜻: 만들지 않고 취소
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) { db.close(); return resolve(null); }
      const t = db.transaction('kv'); const g = t.objectStore('kv').get('profile');
      t.oncomplete = () => { db.close(); resolve(g.result || null); };
      t.onerror = () => { db.close(); resolve(null); };
    };
  });
  const list = [fromIdb, readLS('ecm-profile-pending'), readLS(ESG_KEY)].filter(ok);
  list.sort((x, y) => (Date.parse(y.updatedAt || 0) || 0) - (Date.parse(x.updatedAt || 0) || 0));
  return list[0] || null;
}

/** ESG 커리어 맵에 정리한 경험을 이 사이트의 경험 은행 형식으로 변환 (아직 가져오지 않은 것만) */
export async function esgExperiences(existing = []) {
  const p = await readEsgProfile();
  if (!p) return [];
  const have = new Set(existing.map((x) => x.esgId).filter(Boolean));
  return p.experiences.filter((e) => !e.example && !have.has(e.id)).map((e) => ({
    id: 'esg_' + e.id, esgId: e.id,
    title: e.title || '', period: e.period || '', role: e.role || '',
    s: e.situation || '', t: e.task || '', a: e.action || '', r: e.result || '',
    competencies: [...new Set((e.competencies || []).map((c) => ESG_COMP[c]).filter(Boolean))],
    tags: (e.keywords || []).map((k) => k.kw),
    updatedAt: Date.now(),
  }));
}

export function downloadFile(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}

/** ESG 커리어 맵의 사회공헌백서 프로그램 자료에서 이 기업 것만 골라 텍스트로 만든다 */
export async function esgPrograms(company, normCompany) {
  const url = new URL('../esg-career-map/programs.json', location.href);
  const res = await fetch(url);
  if (!res.ok) throw new Error('ESG 커리어 맵 자료를 불러오지 못했습니다.');
  const all = await res.json();
  const key = normCompany(company);
  const hits = all.filter((p) => [p.org, p.org_raw].some((o) => normCompany(o) === key));
  if (!hits.length) return null;
  hits.sort((a, b) => (b.edition || 0) - (a.edition || 0));
  return {
    org: hits[0].org,
    count: hits.length,
    text: hits.map((p) => `[사회공헌백서 ${p.edition}] ${p.program}${p.field_std ? ` (분야: ${p.field_std}${p.target_std ? ', 대상: ' + p.target_std : ''})` : ''}\n${p.description || ''}`).join('\n\n'),
  };
}
