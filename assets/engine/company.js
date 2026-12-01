// 기업 심층 분석 — 여러 종류의 자료(공고·후기·IR·홈페이지 등)를 모아 요구 역량과 자주 쓰는 말을 정리 (AI 없이 동작하는 기본 엔진)
import { COMPETENCY_DICT } from './analyzer.js';
import { wordStats } from './words.js';

export const SOURCE_TYPES = [
  { id: 'posting', name: '채용공고', color: '#3a5bd9' },
  { id: 'review', name: '취업·면접 후기', color: '#c2410c' },
  { id: 'ir', name: 'IR·사업보고서', color: '#0f766e' },
  { id: 'homepage', name: '홈페이지·인재상', color: '#7c3aed' },
  { id: 'news', name: '기사·기타', color: '#64748b' },
  { id: 'esg', name: '사회공헌(ESG 커리어 맵)', color: '#15803d' },
  { id: 'web', name: 'AI 웹 조사', color: '#b45309' },
];
export const typeName = (id) => SOURCE_TYPES.find((t) => t.id === id)?.name || id;

export const normCompany = (s) => String(s || '').replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\s+/g, '').toLowerCase();

const VALUE_RE = /(인재상|핵심\s*가치|핵심가치|비전|미션|경영\s*철학|경영철학|일하는\s*방식|조직\s*문화|행동\s*원칙|Core\s*Value|Way)/i;

function countIn(text, kw) {
  const re = new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return (text.match(re) || []).length;
}

/** 자료별·역량별 언급 횟수 표 + 근거 문장 */
export function competencyMatrix(sources) {
  const types = [...new Set(sources.map((s) => s.type))];
  const rows = COMPETENCY_DICT.map((c) => {
    const byType = {};
    const evidence = [];
    let total = 0;
    for (const s of sources) {
      const n = c.keywords.reduce((sum, k) => sum + countIn(s.text, k), 0);
      if (!n) continue;
      byType[s.type] = (byType[s.type] || 0) + n;
      total += n;
      if (evidence.length < 3) {
        const line = s.text.split(/\n|(?<=[.!?다])\s+/).map((l) => l.trim())
          .find((l) => l.length > 8 && l.length < 200 && c.keywords.some((k) => l.toLowerCase().includes(k.toLowerCase())));
        if (line) evidence.push({ type: s.type, quote: line });
      }
    }
    return { name: c.name, how_to_show: c.how, total, spread: Object.keys(byType).length, byType, evidence };
  }).filter((r) => r.total > 0)
    // 여러 종류의 자료에서 공통으로 강조될수록, 그다음 언급량이 많을수록 앞으로
    .sort((a, b) => b.spread - a.spread || b.total - a.total);
  return { types, rows };
}

/** 홈페이지·IR 에서 인재상/핵심가치/비전 문장 뽑기 */
export function valueLines(sources) {
  const out = [];
  for (const s of sources.filter((x) => ['homepage', 'ir', 'web', 'posting'].includes(x.type))) {
    const lines = s.text.split('\n').map((l) => l.trim()).filter(Boolean);
    lines.forEach((l, i) => {
      if (VALUE_RE.test(l) && l.length < 160) {
        const next = lines.slice(i + 1, i + 4).filter((n) => n.length < 120 && !VALUE_RE.test(n));
        out.push({ type: s.type, text: [l, ...next].join(' / ') });
      }
    });
  }
  return out.slice(0, 8);
}

export function analyzeCompanyLocally({ company, sources }) {
  const used = sources.filter((s) => s.text?.trim());
  return {
    engine: 'local',
    company,
    sourceSummary: SOURCE_TYPES.map((t) => ({ type: t.id, count: used.filter((s) => s.type === t.id).length, chars: used.filter((s) => s.type === t.id).reduce((n, s) => n + s.text.length, 0) })).filter((x) => x.count),
    // 회사 이름 자체는 어디에나 나오므로 빈도에서 뺀다 ('삼성전자' → '삼성전자', '삼성')
    words: wordStats(used, { exclude: [company, normCompany(company), String(company || '').replace(/\(주\)|㈜|주식회사|\s+/g, '').slice(0, 2)] }),
    matrix: competencyMatrix(used),
    values: valueLines(used),
  };
}
