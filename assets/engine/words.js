// 한국어 자료의 자주 쓰는 단어 집계 — 형태소 분석기 없이 동작하는 가벼운 규칙 기반 방식
// 1) 한글·영문 덩어리로 자르고 2) 조사·어미를 떼어 내고 3) 의미 없는 말을 빼고 센다.

// 길이가 긴 것부터 떼어야 '에서는' 이 '는' 보다 먼저 처리된다
const JOSA = ['으로부터', '에게서', '이라는', '에서는', '에서도', '으로는', '으로써', '으로서', '이라고', '까지는', '부터는', '에서의',
  '에게', '께서', '에서', '으로', '이나', '이며', '이고', '라는', '처럼', '보다', '까지', '부터', '마다', '조차', '이란', '과의', '와의',
  '에는', '에도', '로서', '로써', '로는', '만의', '들이', '들은', '들을', '들의', '들과', '들에',
  '은', '는', '이', '가', '을', '를', '의', '에', '와', '과', '도', '만', '로', '나', '들', '께'];

// 명사 + 하다/되다 계열: 앞의 명사만 남긴다 ('혁신하는' → '혁신')
const VERBAL = ['하겠습니다', '하였습니다', '했습니다', '합니다', '하였다', '하고자', '하기를', '하기에', '해야', '하려는', '하도록', '하면서', '하는데',
  '했던', '하던', '하며', '하고', '하여', '해서', '하는', '하기', '한다', '했다', '하자', '할', '한', '함',
  '되었습니다', '됩니다', '되는', '되고', '되어', '된다', '되며', '된', '될', '됨',
  '적인', '적으로', '적'];

// 동사·형용사로 끝나는 말은 버린다
const PREDICATE_END = /(습니다|입니다|합니다|있다|없다|이다|였다|었다|았다|겠다|는다|ㄴ다|니다|어요|아요|해요|세요|십시오|지만|면서|도록|으며|려고|으면|다면|다고|라고|는지|던|겠|있는|없는|있고|있어|있으며|같은|같이|위해|위한|대한|통해|따라|따른|관한|않는|않고|않은)$/;

const STOP = new Set([
  // 문서·채용 공통어
  '그리고', '그러나', '하지만', '또한', '및', '등', '등의', '또는', '혹은', '이상', '이하', '이내', '경우', '관련', '해당', '기타', '대상', '내용', '부분',
  '우리', '저희', '당사', '회사', '기업', '여러분', '고객님', '모든', '각종', '다양', '다양한', '주요', '기본', '필요', '가능', '진행', '활용', '수행', '담당', '업무',
  '지원', '채용', '모집', '입사', '지원자', '직무', '경력', '신입', '전형', '서류', '면접', '합격', '불합격', '후기', '질문', '답변', '분위기', '느낌', '생각',
  '년도', '이번', '지난', '올해', '작년', '현재', '최근', '향후', '앞으로', '이후', '이전', '동안', '때문', '정도', '가지', '하나', '두번째', '첫번째',
  '먼저', '함께', '직접', '항상', '계속', '다시', '이미', '서로', '모두', '스스로', '보다', '더욱더', '잘',
  '것', '수', '등등', '때', '곳', '중', '내', '외', '간', '분', '명', '건', '개', '원', '년', '월', '일', '시간', '전체', '대부분', '바로', '매우', '정말', '조금', '많이', '가장',
  '위해', '통해', '대해', '관해', '따라', '같은', '같이', '이런', '그런', '저런', '어떤', '무엇', '어떻게', '왜', '이것', '그것', '저것', '여기', '거기',
  '있다', '없다', '있는', '없는', '된다', '한다', '이다', '아니다', '않다', '좋다', '좋은', '많은', '높은', '새로운', '크게', '더욱', '특히', '바탕', '기반', '중심',
  '페이지', '목차', '참고', '자료', '출처', '단위', '억원', '백만원', '전년', '대비', '분기', '연결', '별도', '기준',
  '사회공헌백서', '분야', '제공', '실시', '마련', '해당없음', '찾지', '못함', '조사',
  // 영문
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'our', 'you', 'your', 'will', 'all', 'www', 'com', 'http', 'https', 'co', 'kr', 'inc', 'ltd',
]);

// 영문은 약어(SQL, ESG)는 그대로, 나머지는 소문자로 맞춰 같은 단어로 센다. 글자가 없는 '##', '3.5' 같은 것은 버린다
const ascii = (t) => (t.length >= 2 && /[a-z]/i.test(t) ? (t.toUpperCase() === t ? t : t.toLowerCase()) : '');

// 명사 끝 글자와 모양이 같은 한 글자 조사 — 성과(과)·평가(가)·태도(도)·회의(의)처럼 떼면 안 되는 경우가 많아
// 자료 전체에서 그 말이 어떻게 쓰였는지 보고 정한다
const AMBIGUOUS = new Set(['이', '가', '도', '과', '와', '로', '나', '의', '에', '만', '들', '께']);

/** 한 덩어리 → { r: 조사를 떼기 전, s: 조사를 뗀 뒤, amb: 애매한 한 글자 조사를 뗐는지 } 또는 null */
function candidate(token) {
  let t = token;
  if (/^[a-z0-9+#.\-]+$/i.test(t)) { const w = ascii(t); return w ? { r: w, s: w, amb: false } : null; }
  // 'SQL과', 'Python을' 처럼 영문 뒤에 조사가 붙은 경우
  const m = t.match(/^([A-Za-z0-9+#.\-]+)([가-힣]{1,3})$/);
  if (m && JOSA.includes(m[2])) { const w = ascii(m[1]); return w ? { r: w, s: w, amb: false } : null; }
  for (const v of VERBAL) {
    if (t.length > v.length && t.endsWith(v)) {
      // '원하는' → '원' 처럼 한 글자만 남으면 명사+하다 가 아니라 동사('원하다')이므로 버린다
      if (t.length - v.length < 2) return null;
      t = t.slice(0, -v.length); break;
    }
  }
  if (PREDICATE_END.test(t)) return null;
  const r = t;
  let amb = false;
  for (const j of JOSA) {
    if (t.length > j.length && t.endsWith(j)) { t = t.slice(0, -j.length); amb = AMBIGUOUS.has(j); break; }
  }
  if (t.length < 2) { t = r; amb = false; }          // '평가' → '평' 처럼 한 글자만 남으면 떼지 않는다
  if (t.length < 2 || t.length > 12) return null;
  return { r, s: t, amb: amb && r !== t };
}

function splitRaw(text) {
  const out = [];
  for (const sentence of String(text || '').split(/[.!?。\n·•ㆍ|/,;:()[\]{}"'“”‘’<>~]+/)) {
    for (const raw of sentence.split(/[^가-힣A-Za-z0-9+#\-]+/)) if (raw) out.push(candidate(raw));
    out.push(null);   // 문장 경계 (구 집계에서 이어 붙이지 않게)
  }
  return out;
}

/** 애매한 조사는 기본으로 떼되, 떼기 전 말(r)이 다른 곳에서 독립된 단어로 쓰였으면 그대로 둔다
 *  예) '변화선도의'·'변화선도와' 가 있으면 '변화선도' 는 '변화선'+'도' 가 아니라 한 단어 */
function resolver(candLists) {
  const seen = new Set();
  for (const list of candLists) for (const c of list) if (c) seen.add(c.s);
  return (c) => {
    if (!c) return null;
    const w = c.amb && seen.has(c.r) ? c.r : c.s;
    return STOP.has(w) || STOP.has(w.toLowerCase()) ? null : w;
  };
}

/** 텍스트 → 단어 목록 (문장 경계는 null) */
export function tokenize(text) {
  const list = splitRaw(text);
  return list.map(resolver([list]));
}

/**
 * sources: [{ type, text }], exclude: 세지 않을 말(회사 이름 등)
 * 순위는 '자료 종류별 비중'의 합으로 매긴다 → 길이가 긴 자료 하나가 결과를 덮지 않는다
 * 반환: overall(전체 상위 단어, 등장한 자료 종류 포함), perType(자료 종류별 상위), shared(2종류 이상 자료에 공통), phrases(두 단어 구)
 */
export function wordStats(sources, { top = 40, exclude = [] } = {}) {
  const skip = new Set(exclude.filter(Boolean).map((w) => w.toLowerCase()));
  const typeTotal = {};
  const total = new Map();   // word → { word, count, types: Map(type → count) }
  const phrases = new Map();
  const perType = {};
  const raws = sources.map((s) => splitRaw(s.text));
  const pick = resolver(raws);   // 모든 자료를 함께 보고 애매한 조사를 판단
  for (const [si, s] of sources.entries()) {
    const toks = raws[si].map(pick);
    const bucket = (perType[s.type] ||= new Map());
    for (let i = 0; i < toks.length; i++) {
      if (toks[i] && skip.has(toks[i].toLowerCase())) toks[i] = null;
    }
    for (let i = 0; i < toks.length; i++) {
      const w = toks[i];
      if (!w) continue;
      typeTotal[s.type] = (typeTotal[s.type] || 0) + 1;
      const e = total.get(w) || { word: w, count: 0, types: new Map() };
      e.count++; e.types.set(s.type, (e.types.get(s.type) || 0) + 1); total.set(w, e);
      bucket.set(w, (bucket.get(w) || 0) + 1);
      const nx = toks[i + 1];
      if (nx && nx !== w) {
        const p = `${w} ${nx}`;
        const pe = phrases.get(p) || { phrase: p, count: 0, types: new Set() };
        pe.count++; pe.types.add(s.type); phrases.set(p, pe);
      }
    }
  }
  const typeCount = Object.keys(perType).length;
  // 자료 종류마다 '그 종류 안에서 차지하는 비중'을 더한 점수
  for (const e of total.values()) e.score = [...e.types].reduce((sum, [t, n]) => sum + n / typeTotal[t], 0) * 1000;
  const plain = (e) => ({ word: e.word, count: e.count, score: Math.round(e.score), types: Object.fromEntries(e.types) });
  const overall = [...total.values()].filter((e) => e.count >= 2).sort((a, b) => b.score - a.score || a.word.localeCompare(b.word, 'ko')).slice(0, top).map(plain);
  // 여러 종류의 자료에 고르게 나오는 말일수록 그 회사의 '공식 언어'일 가능성이 높다
  const shared = typeCount >= 2
    ? [...total.values()].filter((e) => e.types.size >= 2 && e.count >= 3)
      .sort((a, b) => b.types.size - a.types.size || b.score - a.score).slice(0, 20).map(plain)
    : [];
  return {
    overall,
    shared,
    perType: Object.fromEntries(Object.entries(perType).map(([t, m]) => [t,
      [...m.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([word, count]) => ({ word, count }))])),
    phrases: [...phrases.values()].filter((p) => p.count >= 3).sort((a, b) => b.count - a.count).slice(0, 15)
      .map((p) => ({ phrase: p.phrase, count: p.count, types: [...p.types] })),
  };
}
