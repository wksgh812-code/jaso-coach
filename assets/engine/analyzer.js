// 규칙 기반 채용공고 분석기 — API 키 없이도 동작하는 기본 엔진

export const COMPETENCY_DICT = [
  { name: '문제해결력', keywords: ['문제 해결', '문제해결', '개선', '해결', '트러블슈팅', '이슈', '최적화'],
    how: '문제 상황 → 원인 분석 → 본인의 해결 행동 → 수치화된 결과 순서(STAR)로 서술하세요.' },
  { name: '커뮤니케이션', keywords: ['커뮤니케이션', '소통', '의사소통', '협의', '설득', '조율', '전달'],
    how: '이해관계가 다른 상대를 설득하거나 조율한 경험을 구체적인 대화·행동으로 보여주세요.' },
  { name: '협업/팀워크', keywords: ['협업', '팀워크', '협력', '유관부서', '팀원', '함께'],
    how: '팀 안에서 맡은 역할과 팀 성과에 기여한 방식을 분명히 구분해 쓰세요.' },
  { name: '리더십/주도성', keywords: ['리더십', '리드', '주도', '이끌', '추진', '오너십'],
    how: '누가 시키지 않았는데 먼저 나서서 일을 만들고 끝까지 이끈 사례를 쓰세요.' },
  { name: '도전정신', keywords: ['도전', '열정', '혁신', '새로운', '변화', '성장'],
    how: '실패 위험이 있었음에도 시도한 이유와, 그 과정에서 배운 점을 함께 쓰세요.' },
  { name: '책임감/성실성', keywords: ['책임', '성실', '꼼꼼', '정확', '주인의식', '끝까지'],
    how: '어려운 상황에서도 약속·마감·품질을 지켜낸 경험을 근거로 드세요.' },
  { name: '분석력/데이터', keywords: ['분석', '데이터', '지표', '통계', '인사이트', 'SQL', 'KPI'],
    how: '어떤 데이터를 보고 어떤 결론을 내렸으며, 그것이 의사결정에 어떻게 쓰였는지 쓰세요.' },
  { name: '고객지향', keywords: ['고객', '사용자', '유저', 'VOC', '니즈', '고객경험', 'CS'],
    how: '고객의 불편을 발견하고 개선한 경험을, 고객 반응·지표 변화와 함께 쓰세요.' },
  { name: '창의성/기획력', keywords: ['창의', '아이디어', '기획', '제안', '콘텐츠', '전략'],
    how: '기존 방식과 다르게 접근한 아이디어와 그 실행 결과를 보여주세요.' },
  { name: '직무 전문성', keywords: ['전공', '경력', '경험', '능숙', '이해', '지식', '자격증', '역량'],
    how: '직무와 직접 연결되는 프로젝트·경력·자격을 구체적인 도구·성과와 함께 제시하세요.' },
  { name: '글로벌 역량', keywords: ['영어', '외국어', '글로벌', '해외', '어학', '토익', 'OPIc', '비즈니스 영어'],
    how: '어학 점수보다 실제 외국어로 업무·협업한 경험을 강조하세요.' },
  { name: 'ESG·사회적 가치', keywords: ['ESG', '지속가능', '사회공헌', '사회적 가치', '친환경', '탄소', '상생', '윤리경영'],
    how: '환경·사회 문제를 직접 해결하려 한 경험을, 수혜자·지역에 생긴 변화와 함께 쓰세요.' },
  { name: '학습/자기계발', keywords: ['학습', '자기계발', '트렌드', '습득', '스터디', '빠르게 배우'],
    how: '새로운 지식을 짧은 기간에 익혀 성과로 연결한 경험을 쓰세요.' },
];

const SECTION_PATTERNS = [
  { key: 'responsibilities', re: /(주요\s*업무|담당\s*업무|업무\s*내용|하는\s*일|직무\s*내용|합류하면|이런\s*일을)/ },
  { key: 'preferred', re: /(우대\s*사항|우대\s*조건|우대|더\s*좋아요|이면\s*더|plus)/i },
  { key: 'requirements', re: /(자격\s*요건|지원\s*자격|필수\s*요건|자격\s*조건|필요\s*역량|이런\s*분을|요구\s*사항|qualifications?)/i },
  { key: 'talent', re: /(인재상|핵심\s*가치|기업\s*문화|조직\s*문화|일하는\s*방식)/ },
  { key: 'other', re: /(근무\s*조건|복리\s*후생|혜택|전형\s*절차|채용\s*절차|접수\s*방법|근무지|급여|제출\s*서류)/ },
];

const EN_STOPWORDS = new Set(['and', 'or', 'the', 'of', 'to', 'in', 'for', 'with', 'on', 'a', 'an', 'is', 'are',
  'be', 'we', 'you', 'our', 'your', 'etc', 'at', 'by', 'as', 'it', 'this', 'that', 'from', 'will', 'http', 'https', 'www', 'com']);

const cleanLine = (l) => l.replace(/^[\s•·\-*ㆍ▪■□◦○●▶►✔✓※\d.)]+/, '').trim();

export function splitSections(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const sections = { responsibilities: [], requirements: [], preferred: [], talent: [], other: [], intro: [] };
  let current = 'intro';
  for (const raw of lines) {
    const isShort = raw.length <= 30;
    const match = isShort && SECTION_PATTERNS.find((s) => s.re.test(raw));
    if (match) {
      current = match.key;
      // "자격요건: 학사 이상" 처럼 같은 줄에 내용이 있는 경우
      const rest = raw.split(/[:：]/).slice(1).join(':').trim();
      if (rest) sections[current].push(cleanLine(rest));
      continue;
    }
    const line = cleanLine(raw);
    if (line) sections[current].push(line);
  }
  return sections;
}

function countOccurrences(text, kw) {
  const re = new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return (text.match(re) || []).length;
}

export function extractTechKeywords(text, limit = 15) {
  const counts = new Map();
  for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9+#.\-/]{1,24}/g)) {
    const word = m[0].replace(/[.\-/]+$/, '');
    if (word.length < 2 || EN_STOPWORDS.has(word.toLowerCase()) || /^(.)\1+$/i.test(word)) continue;
    const key = word.toLowerCase();
    const prev = counts.get(key);
    counts.set(key, { word: prev?.word ?? word, n: (prev?.n ?? 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n).slice(0, limit).map((v) => v.word);
}

export function analyzeLocally({ postingText, company = '', position = '' }) {
  const text = postingText || '';
  const sections = splitSections(text);
  // 근거 문장은 업무·요건·우대·인재상 본문에서 우선 찾고, 없으면 전체(제목 줄 제외)에서 찾는다
  const bodyLines = [...sections.requirements, ...sections.responsibilities, ...sections.preferred, ...sections.talent];
  const lines = [...bodyLines, ...text.split(/\r?\n/).map(cleanLine).filter(Boolean).slice(1)];
  // 자격요건·우대사항에 등장하면 가중치를 더 준다
  const weighted = [...sections.requirements, ...sections.preferred, ...sections.talent].join('\n');

  const scored = COMPETENCY_DICT.map((c) => {
    const hits = c.keywords.filter((k) => countOccurrences(text, k) > 0);
    const score = c.keywords.reduce((s, k) => s + countOccurrences(text, k) + countOccurrences(weighted, k), 0);
    const evidence = lines.find((l) => c.keywords.some((k) => l.toLowerCase().includes(k.toLowerCase()))) || '';
    return { ...c, hits, score, evidence };
  }).filter((c) => c.score > 0).sort((a, b) => b.score - a.score);

  const top = scored.slice(0, 6);
  const max = top[0]?.score || 1;
  const competencies = top.map((c) => ({
    name: c.name,
    importance: c.score >= max * 0.66 ? 'high' : c.score >= max * 0.33 ? 'medium' : 'low',
    evidence: c.evidence.slice(0, 160),
    keywords: c.hits.slice(0, 5),
    how_to_show: c.how,
  }));

  const keywords = [...new Set([...competencies.flatMap((c) => c.keywords), ...extractTechKeywords(text)])].slice(0, 20);

  const tips = [
    '첫 문장에 결론(나는 어떤 역량을 가진 사람인지)을 먼저 제시하세요.',
    '경험은 STAR(상황-과제-행동-결과) 구조로, 결과는 가능한 한 숫자로 쓰세요.',
  ];
  if (competencies[0]) tips.push(`이 공고는 '${competencies[0].name}'을(를) 가장 강조합니다. 최소 한 문항은 이 역량을 중심으로 쓰세요.`);
  if (sections.preferred.length) tips.push('우대사항 중 해당되는 항목이 있다면 반드시 구체적 근거와 함께 언급하세요.');
  if (company) tips.push(`'${company}'의 최근 사업·제품 이슈를 지원동기에 한 줄 이상 연결하면 차별화됩니다.`);

  return {
    engine: 'local',
    company,
    position,
    summary: position
      ? `${company || '해당 기업'}의 ${position} 포지션은 ${competencies.slice(0, 3).map((c) => c.name).join(', ') || '직무 역량'} 중심의 인재를 찾고 있습니다.`
      : `공고에서 가장 많이 강조된 역량은 ${competencies.slice(0, 3).map((c) => c.name).join(', ') || '(감지되지 않음)'}입니다.`,
    responsibilities: sections.responsibilities.slice(0, 10),
    requirements: sections.requirements.slice(0, 10),
    preferred: sections.preferred.slice(0, 10),
    talent_profile: sections.talent.slice(0, 3).join(' ') || '공고에 인재상이 명시되어 있지 않습니다. 기업 홈페이지의 인재상/핵심가치를 함께 확인하세요.',
    competencies,
    keywords,
    writing_tips: tips,
  };
}
