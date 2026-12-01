// 지원서·경험 저장소 — 모든 데이터는 이 브라우저(localStorage)에만 저장된다.
const KEY = 'jc-profile-v1';
const ESG_KEY = 'ecm-profile-v1';   // ESG 커리어 맵(같은 주소)의 경험 데이터

export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Array.isArray(s.apps)) return { apps: s.apps, currentId: s.currentId, experiences: Array.isArray(s.experiences) ? s.experiences : [], companies: Array.isArray(s.companies) ? s.companies : [] };
  } catch { /* 저장소 사용 불가 */ }
  return { apps: [], currentId: null, experiences: [], companies: [] };
}
export function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...state, updatedAt: new Date().toISOString() })); return true; }
  catch { return false; }
}

export function exportJSON(state) {
  return JSON.stringify({ app: 'jaso-coach', version: 1, exportedAt: new Date().toISOString(), ...state }, null, 2);
}
export function importJSON(text) {
  const d = JSON.parse(text);
  if (!d || d.app !== 'jaso-coach' || !Array.isArray(d.apps)) throw new Error('자소서 코치 백업 파일이 아닙니다.');
  return { apps: d.apps, currentId: d.currentId || d.apps[0]?.id || null, experiences: Array.isArray(d.experiences) ? d.experiences : [], companies: Array.isArray(d.companies) ? d.companies : [] };
}

/** ESG 커리어 맵에 정리한 경험을 이 사이트의 경험 은행 형식으로 변환 (아직 가져오지 않은 것만) */
const ESG_COMP = { problem: '문제해결력', collab: '협업/팀워크', lead: '리더십/주도성', plan: '창의성/기획력', data: '분석력/데이터',
  drive: '책임감/성실성', creative: '창의성/기획력', resp: '책임감/성실성', challenge: '도전정신', customer: '고객지향', global: '글로벌 역량', esg: 'ESG·사회적 가치' };
export function esgExperiences(existing = []) {
  let p;
  try { p = JSON.parse(localStorage.getItem(ESG_KEY) || 'null'); } catch { return []; }
  if (!p || !Array.isArray(p.experiences)) return [];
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

/** 저장 공간 사용량(대략, 글자 수 기준). 브라우저 저장소는 사이트 주소당 약 5MB 이며 ESG 커리어 맵과 함께 쓴다 */
export function usageChars() {
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } } catch { /* 무시 */ }
  return n;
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
