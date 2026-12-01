// Claude API 연결 — 사용자가 "AI 설정"에 입력한 본인 API 키로 브라우저에서 직접 호출한다.
// 키는 이 브라우저에만 저장되며 어떤 서버로도 보내지지 않는다.
// ESG 커리어 맵(wksgh812-code.github.io/esg-career-map)과 같은 주소에서 열리므로 같은 저장 이름을 써서
// 한쪽에서 입력한 키·모델을 다른 쪽에서도 그대로 쓴다.
import Anthropic from '../vendor/anthropic-sdk-1.7.0.mjs';

const KEY_NAME = 'ecm-ai-key';
const MODEL_NAME = 'ecm-ai-model';
const USD_KRW = 1400;

// 100만 토큰당 가격(달러). Haiku 5.5 는 요청당 입력 10만 토큰 이하 기준
export const MODELS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', short: 'Opus 5.5', in: 4, out: 20, desc: '가장 정확합니다. 공고 분석·첨삭의 질이 가장 좋습니다.', fallback: true, fetchTool: 'web_fetch_20260209', searchTool: 'web_search_20260209' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', short: 'Sonnet 5.5', in: 2, out: 10, desc: 'Opus의 절반 가격입니다. 대부분의 작업에 충분합니다.', fallback: true, fetchTool: 'web_fetch_20260209', searchTool: 'web_search_20260209' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', short: 'Haiku 5.5', in: 0.10, out: 0.50, desc: '가장 저렴하고 빠릅니다. 깊은 첨삭은 다소 약할 수 있습니다.', fallback: false, fetchTool: 'web_fetch_20250910', searchTool: 'web_search_20250305' },
];
// 기능별 1회 예상 토큰 (입력, 출력) — 공고·글 길이에 따라 달라지는 대략값
const USAGE = [
  ['공고 분석', 5000, 4000], ['문항 첨삭', 5000, 4000], ['면접 질문 생성', 7000, 5000],
  ['URL로 공고 불러오기', 25000, 4000], ['이미지 공고 읽기 (이미지 5장 기준)', 12000, 4000],
  ['기업 심층 분석 (자료 합계 5만 자 기준)', 40000, 8000], ['AI 웹 조사 (검색 포함)', 60000, 6000],
];

const store = {
  get(k) { try { return sessionStorage.getItem(k) || localStorage.getItem(k) || ''; } catch { return ''; } },
};
export function getModel() {
  let id = '';
  try { id = localStorage.getItem(MODEL_NAME) || ''; } catch { /* 저장소 사용 불가 */ }
  return MODELS.find((m) => m.id === id) || MODELS[0];
}
export const getKey = () => store.get(KEY_NAME);
export const hasKey = () => !!getKey();
function setKey(key, remember) {
  try {
    sessionStorage.removeItem(KEY_NAME); localStorage.removeItem(KEY_NAME);
    if (key) (remember ? localStorage : sessionStorage).setItem(KEY_NAME, key);
  } catch { /* 저장소 사용 불가 */ }
}
function setModel(id) { try { localStorage.setItem(MODEL_NAME, id); } catch { /* 무시 */ } }

function client() {
  const apiKey = getKey();
  if (!apiKey) throw new Error('NO_KEY');
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
}
// Opus·Sonnet 은 안전 분류기가 거절하면 서버가 다른 모델로 다시 시도한다(fallbacks). Haiku 5.5 는 이 기능이 없다.
function base() {
  const m = getModel();
  return m.fallback ? { model: m.id, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : { model: m.id };
}

export function errorMessage(e) {
  if (e?.message === 'NO_KEY') return 'AI 기능을 쓰려면 먼저 상단의 "AI 설정"에서 Claude API 키를 입력하세요.';
  if (e instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않습니다. "AI 설정"에서 키를 다시 확인하세요.';
  if (e instanceof Anthropic.PermissionDeniedError) return '이 API 키로는 해당 모델이나 기능을 쓸 권한이 없습니다. Claude Console에서 확인하세요.';
  if (e instanceof Anthropic.RateLimitError) return '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.';
  if (e instanceof Anthropic.BadRequestError) return '요청 형식에 문제가 있습니다: ' + (e.message || '');
  if (e instanceof Anthropic.APIConnectionError) return '네트워크 연결에 실패했습니다. 인터넷 연결을 확인하세요.';
  if (e instanceof Anthropic.APIError) return `API 오류(${e.status ?? '알 수 없음'})가 발생했습니다. 잠시 뒤 다시 시도하세요.`;
  return e?.message || String(e);
}

function checkStop(msg) {
  if (msg.stop_reason === 'refusal') throw new Error('AI가 이 요청에 답하지 않았습니다. 내용을 바꿔 다시 시도하세요.');
  if (msg.stop_reason === 'max_tokens') throw new Error('AI 응답이 너무 길어 중간에 끊겼습니다. 입력을 줄여 다시 시도하세요.');
}
const textOf = (msg) => msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');

async function json({ system, user, schema, effort = 'medium' }) {
  const msg = await client().beta.messages.create({
    ...base(), max_tokens: 16000, system,
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content: user }],
  });
  checkStop(msg);
  return JSON.parse(textOf(msg));
}

// ---------------- 스키마 ----------------
const str = { type: 'string' };
const strArr = { type: 'array', items: str };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

const ANALYSIS_SCHEMA = obj({
  company: str, position: str, summary: str,
  responsibilities: strArr, requirements: strArr, preferred: strArr, talent_profile: str,
  competencies: { type: 'array', items: obj({ name: str, importance: { type: 'string', enum: ['high', 'medium', 'low'] }, evidence: str, keywords: strArr, how_to_show: str }) },
  keywords: strArr, writing_tips: strArr,
});
const FEEDBACK_SCHEMA = obj({
  score: { type: 'integer' }, one_line: str, strengths: strArr, improvements: strArr,
  competency_coverage: { type: 'array', items: obj({ name: str, covered: { type: 'boolean' }, comment: str }) },
  revised_example: str,
});
const INTERVIEW_SCHEMA = obj({
  questions: { type: 'array', items: obj({ category: { type: 'string', enum: ['직무', '인성', '자소서 기반', '압박', '기업/산업'] }, question: str, intent: str, tip: str }) },
});

// ---------------- 공고 분석 ----------------
const ANALYSIS_SYSTEM = `당신은 한국 기업 채용 담당자이자 자기소개서 컨설턴트입니다.
사용자가 붙여넣은 채용공고를 읽고, 지원자가 자기소개서를 쓸 때 바로 활용할 수 있도록 분석합니다.

규칙:
- 모든 출력은 한국어로 작성합니다.
- responsibilities / requirements / preferred 는 공고 원문의 내용을 간결한 항목으로 정리합니다. 공고에 없으면 빈 배열로 둡니다.
- competencies 는 이 공고가 요구하는 역량 4~7개를 중요도 순으로 제시합니다. 직무 역량(예: 데이터 분석, 백엔드 설계)과 태도 역량(예: 주도성, 협업)을 모두 고려합니다.
  - evidence: 그 역량을 요구한다고 판단한 공고 속 근거 문장(원문 인용, 짧게)
  - keywords: 자소서에 녹이면 좋은 표현 2~5개
  - how_to_show: 자소서에서 이 역량을 어떤 종류의 경험으로, 어떻게 보여주면 좋은지 1~2문장
- keywords 는 자소서·면접에서 활용할 핵심 키워드 10~20개(기술 스택, 도메인 용어 포함).
- talent_profile 은 공고에서 읽히는 인재상을 2~3문장으로 요약합니다. 공고에 명시된 인재상이 있으면 그것을 우선합니다.
- writing_tips 는 이 공고에 지원할 때만 해당되는 구체적인 작성 전략 3~6개입니다. 일반론은 피합니다.
- 공고에 없는 사실(연봉, 회사 실적 등)을 지어내지 않습니다.`;

export async function analyze({ postingText, company, position }) {
  const user = `기업명: ${company || '(미입력)'}\n직무: ${position || '(미입력)'}\n\n<채용공고>\n${postingText}\n</채용공고>`;
  return { engine: 'ai', ...(await json({ system: ANALYSIS_SYSTEM, user, schema: ANALYSIS_SCHEMA })) };
}

// ---------------- 첨삭 ----------------
const FEEDBACK_SYSTEM = `당신은 한국 대기업·스타트업 서류 평가 경험이 많은 자기소개서 첨삭 전문가입니다.
지원자의 자기소개서 문항 답변을 채용공고 분석 결과에 비추어 평가합니다.

규칙:
- 모든 출력은 한국어로 작성합니다.
- score: 0~100 정수. 서류 합격 가능성 관점의 종합 점수.
- one_line: 한 줄 총평.
- strengths: 잘된 점 2~4개(본문의 구체적 표현을 근거로).
- improvements: 고칠 점 3~5개. "무엇을 → 어떻게" 형태로 바로 실행 가능하게.
- competency_coverage: 분석된 각 요구 역량이 답변에 드러났는지(covered)와 짧은 코멘트.
- revised_example: 답변 중 가장 개선 효과가 큰 한 단락을 다듬은 예시. 지원자가 쓰지 않은 경험·수치를 지어내지 말고, 필요하면 [구체적 수치] 같은 자리표시로 남깁니다.
- 글자수 제한이 주어지면 초과/부족 여부를 improvements 에 반영합니다.`;

export async function feedback({ question, limit, answer, analysis, companyBrief = '' }) {
  const comp = (analysis?.competencies || []).map((c) => `- ${c.name}: ${c.how_to_show || ''}`).join('\n');
  const user = `<공고 분석>
기업/직무: ${analysis?.company || ''} / ${analysis?.position || ''}
요약: ${analysis?.summary || ''}
요구 역량:
${comp || '(없음)'}
핵심 키워드: ${(analysis?.keywords || []).join(', ')}
</공고 분석>
${companyBrief ? `\n<기업 심층 분석>\n${companyBrief}\n</기업 심층 분석>\n(인재상·핵심가치·기업이 자주 쓰는 말이 답변에 자연스럽게 녹아 있는지도 평가하세요.)\n` : ''}
<문항>${question}</문항>
<글자수 제한>${limit ? `${limit}자 (현재 ${answer.length}자)` : '제한 없음'}</글자수 제한>

<답변>
${answer}
</답변>`;
  return { engine: 'ai', ...(await json({ system: FEEDBACK_SYSTEM, user, schema: FEEDBACK_SCHEMA })) };
}

// ---------------- 면접 예상 질문 ----------------
const INTERVIEW_SYSTEM = `당신은 한국 기업의 1차(실무)·2차(임원) 면접관입니다.
채용공고 분석과 지원자의 자기소개서를 바탕으로, 실제 면접에서 나올 법한 예상 질문을 만듭니다.

규칙:
- 모든 출력은 한국어로 작성합니다.
- 12~16개. 카테고리를 고르게 섞되 '자소서 기반'은 자소서의 구체적 문장·수치·경험을 직접 겨냥한 꼬리 질문으로 최소 4개 만듭니다(자소서가 비어 있으면 생략).
- '직무'는 공고의 업무·자격요건에서 실무 역량을 검증하는 질문, '압박'은 약점이나 모순을 파고드는 질문입니다.
- intent: 면접관이 이 질문으로 확인하려는 것(1문장).
- tip: 답변 방향과 피해야 할 함정(1~2문장). 지원자의 경험을 지어내지 않습니다.
- 공고나 자소서에 없는 회사 정보를 사실처럼 쓰지 않습니다.`;

export async function interview({ analysis, questions, companyBrief = '' }) {
  const essays = (questions || []).filter((q) => q.answer?.trim())
    .map((q, i) => `<문항 ${i + 1}>${q.title}</문항 ${i + 1}>\n<답변 ${i + 1}>\n${q.answer.slice(0, 4000)}\n</답변 ${i + 1}>`).join('\n\n');
  const user = `<공고 분석>
기업/직무: ${analysis?.company || ''} / ${analysis?.position || ''}
요약: ${analysis?.summary || ''}
주요 업무: ${(analysis?.responsibilities || []).join(' / ')}
자격 요건: ${(analysis?.requirements || []).join(' / ')}
우대 사항: ${(analysis?.preferred || []).join(' / ')}
요구 역량: ${(analysis?.competencies || []).map((c) => c.name).join(', ')}
</공고 분석>
${companyBrief ? `\n<기업 심층 분석>\n${companyBrief}\n</기업 심층 분석>\n(취업 후기에 나온 실제 면접 경향과 기업 사업 이슈를 '기업/산업'·'인성' 질문에 반영하세요.)\n` : ''}
<자기소개서>
${essays || '(아직 작성하지 않음)'}
</자기소개서>`;
  return { engine: 'ai', ...(await json({ system: INTERVIEW_SYSTEM, user, schema: INTERVIEW_SCHEMA })) };
}

// ---------------- 이미지 공고 글자 읽기 ----------------
export async function ocr(tiles) {
  const msg = await client().beta.messages.create({
    ...base(), max_tokens: 16000, output_config: { effort: 'low' },
    system: '당신은 채용공고 이미지를 텍스트로 옮기는 도우미입니다. 이미지는 긴 공고를 위에서부터 순서대로 자른 조각이며 경계가 조금 겹칩니다. 겹친 줄은 한 번만 쓰고, 공고 내용을 빠짐없이 원문 그대로 옮기세요. 제목·주요 업무·자격 요건·우대 사항·인재상 같은 섹션 제목은 각각 한 줄로, 항목은 "- "로 시작하는 줄로 정리합니다. 설명이나 요약은 덧붙이지 않습니다.',
    messages: [{ role: 'user', content: [
      ...tiles.map((t) => ({ type: 'image', source: { type: 'base64', media_type: t.media_type, data: t.data } })),
      { type: 'text', text: '위 채용공고 이미지의 내용을 텍스트로 옮겨 주세요.' },
    ] }],
  });
  checkStop(msg);
  return textOf(msg).trim();
}

// ---------------- URL 로 공고 불러오기 (Claude 웹 가져오기 도구) ----------------
// 브라우저는 다른 사이트의 페이지를 직접 읽을 수 없어서(CORS) Claude 가 서버 쪽에서 페이지를 가져와 본문만 옮긴다.
const FETCH_SYSTEM = `당신은 채용공고 페이지에서 공고 본문만 옮겨 적는 도우미입니다.
- web_fetch 도구로 사용자가 준 URL 을 가져옵니다.
- 사람인·잡코리아처럼 상세 내용이 iframe 이나 별도 상세 주소에 있으면, 가져온 내용에 나온 그 주소를 다시 가져옵니다.
- 공고 제목, 회사명, 주요 업무, 자격 요건, 우대 사항, 인재상, 근무 조건, 전형 절차를 원문 그대로 옮깁니다. 메뉴·광고·다른 공고 목록은 뺍니다.
- 섹션 제목은 각각 한 줄로, 항목은 "- "로 시작하는 줄로 정리합니다. 설명이나 요약, 머리말은 덧붙이지 않습니다.
- 본문을 찾지 못했거나 로그인이 필요하면 첫 줄에 정확히 "[본문 없음]"이라고 쓰고 이유를 한 줄로 적습니다.
- 본문이 이미지로만 되어 있으면 첫 줄에 "[이미지 공고]"라고 쓰고, 다음 줄부터 이미지 주소를 한 줄에 하나씩 적습니다.`;

export async function fetchPosting(url) {
  const m = getModel();
  const params = {
    ...base(), max_tokens: 16000, output_config: { effort: 'low' }, system: FETCH_SYSTEM,
    tools: [{ type: m.fetchTool, name: 'web_fetch', max_uses: 4 }],
    messages: [{ role: 'user', content: `이 채용공고의 본문을 옮겨 주세요: ${url}` }],
  };
  let msg;
  for (let i = 0; i < 4; i++) {
    msg = await client().beta.messages.create(params);
    if (msg.stop_reason !== 'pause_turn') break;
    // 서버 쪽 도구 반복이 길어 잠시 멈춘 경우: 받은 응답을 그대로 붙여 다시 보내면 이어서 진행한다
    params.messages = [...params.messages, { role: 'assistant', content: msg.content }];
  }
  checkStop(msg);
  // 웹 가져오기 도구 자체 오류는 예외가 아니라 결과 블록 안의 error 로 온다
  const fetchErr = msg.content.find((b) => b.type === 'web_fetch_tool_result' && b.content?.type?.includes('error'));
  const text = textOf(msg).trim();
  if (!text && fetchErr) throw new Error(`페이지를 가져오지 못했습니다 (${fetchErr.content.error_code || '오류'}).`);
  if (text.startsWith('[본문 없음]')) throw new Error(text.replace('[본문 없음]', '').trim() || '공고 본문을 찾지 못했습니다. 내용을 직접 복사해 붙여넣어 주세요.');
  if (text.startsWith('[이미지 공고]')) {
    const images = text.split('\n').slice(1).map((s) => s.trim()).filter((s) => /^https?:\/\//.test(s));
    return { text: '', images };
  }
  return { text, images: [] };
}

// ---------------- 기업 심층 분석 ----------------
const COMPANY_SCHEMA = obj({
  summary: str,
  competencies: { type: 'array', items: obj({
    name: str, importance: { type: 'string', enum: ['high', 'medium', 'low'] }, why: str,
    evidence: { type: 'array', items: obj({ source: str, quote: str }) }, how_to_show: str }) },
  core_values: { type: 'array', items: obj({ value: str, meaning: str, source: str }) },
  company_language: { type: 'array', items: obj({ term: str, meaning: str, usage_tip: str }) },
  business_points: { type: 'array', items: obj({ point: str, source: str }) },
  hiring_insights: { type: 'array', items: obj({ insight: str, source: str }) },
  motivation_hooks: strArr,
  cautions: strArr,
});

const COMPANY_SYSTEM = `당신은 한국 기업 분석과 자기소개서 전략을 돕는 취업 컨설턴트입니다.
사용자가 모은 여러 자료(채용공고, 취업·면접 후기, IR·사업보고서, 홈페이지·인재상, 기사, 사회공헌 자료, 웹 조사 결과)를 함께 읽고,
이 기업이 실제로 원하는 사람과 이 기업이 쓰는 말을 정리합니다.

규칙:
- 모든 출력은 한국어로 작성합니다. 자료에 없는 사실은 지어내지 않습니다. 자료끼리 다르면 공식 자료(공고·홈페이지·IR)를 우선하되 차이를 why 나 cautions 에 적습니다.
- source 에는 근거가 된 자료 종류 이름을 그대로 씁니다(예: "채용공고", "취업·면접 후기", "IR·사업보고서").
- competencies: 5~8개, 중요도 순. 여러 종류의 자료에서 공통으로 드러날수록 중요도를 높입니다.
  why 는 왜 이 회사에 이 역량이 필요한지(사업·직무와 연결) 1~2문장, evidence 는 자료별 근거 인용 1~3개(짧게), how_to_show 는 자소서에서 보여 주는 방법.
- core_values: 공식 인재상·핵심가치·일하는 방식. 공식 표현이 있으면 그대로 씁니다.
- company_language: 이 회사가 자료 전반에서 반복해서 쓰는 고유한 표현·키워드 8~15개(사용자가 준 단어 빈도 표를 참고하되, 흔한 일반 명사보다 이 회사다운 말을 고릅니다).
  meaning 은 회사가 그 말을 어떤 뜻으로 쓰는지, usage_tip 은 자소서에서 어색하지 않게 녹이는 방법.
- business_points: IR·기사·홈페이지에서 읽히는 사업 현황, 성장 전략, 최근 이슈 3~7개(지원동기·입사 후 포부 소재로 쓸 수 있게).
- hiring_insights: 후기에서 읽히는 전형 특징, 면접에서 자주 묻는 것, 중요하게 보는 점 3~7개. 후기가 없으면 빈 배열.
- motivation_hooks: 이 자료로 쓸 수 있는 지원동기·포부 소재 3~5개(지원자 경험을 지어내지 않고 연결 방향만 제시).
- cautions: 피해야 할 표현이나 오해, 자료 간 차이, 자료가 부족한 부분 1~4개.`;

const MAX_SOURCE_CHARS = 40000, MAX_TOTAL_CHARS = 150000;
export function trimSources(sources) {
  let budget = MAX_TOTAL_CHARS;
  return sources.map((s) => {
    const text = s.text.slice(0, Math.min(MAX_SOURCE_CHARS, Math.max(0, budget)));
    budget -= text.length;
    return { ...s, text, cut: text.length < s.text.length };
  }).filter((s) => s.text);
}

export async function companyAnalyze({ company, position, sources, typeName, words }) {
  const trimmed = trimSources(sources);
  const docs = trimmed.map((s, i) => `<자료 ${i + 1} 종류="${typeName(s.type)}" 제목="${(s.title || '').replace(/"/g, "'")}"${s.cut ? ' 일부만="예"' : ''}>\n${s.text}\n</자료 ${i + 1}>`).join('\n\n');
  const freq = (words?.overall || []).slice(0, 30).map((w) => `${w.word}(${w.count})`).join(', ');
  const user = `기업명: ${company}\n지원 직무: ${position || '(미입력)'}\n\n<자주 나온 단어 (자동 집계, 참고용)>\n${freq || '(없음)'}\n</자주 나온 단어>\n\n${docs}`;
  const res = await json({ system: COMPANY_SYSTEM, user, schema: COMPANY_SCHEMA, effort: 'medium' });
  return { ...res, cut: trimmed.some((s) => s.cut) || trimmed.length < sources.length };
}

// ---------------- AI 웹 조사 (검색 + 페이지 읽기) ----------------
const RESEARCH_SYSTEM = `당신은 취업 준비생을 위한 기업 조사 도우미입니다. 웹 검색과 페이지 읽기로 아래를 조사해 한국어로 정리합니다.
1. 공식 인재상·핵심가치·일하는 방식 (회사 공식 홈페이지·채용 사이트 우선)
2. 최근 1~2년 사업 현황과 전략 (IR 자료, 사업보고서, 공식 보도자료, 주요 기사)
3. 채용 전형과 면접 경향 (취업 후기·면접 후기에서 반복되는 내용을 요약. 개인을 특정할 수 있는 내용이나 긴 원문은 옮기지 않음)
4. 지원 직무와 관련된 조직·서비스

형식:
- "## 인재상·핵심가치", "## 사업 현황·전략", "## 채용·면접 경향", "## 직무 관련" 네 개의 제목 아래 "- " 항목으로 씁니다.
- 각 항목 끝에 (출처: 사이트 이름) 을 붙입니다. 확인하지 못한 내용은 쓰지 않고, 찾지 못한 부분은 "찾지 못함"이라고 씁니다.
- 공식 표현(인재상 문구 등)은 원문 그대로 인용합니다.`;

export async function webResearch({ company, position }) {
  const m = getModel();
  const params = {
    ...base(), max_tokens: 16000, output_config: { effort: 'medium' }, system: RESEARCH_SYSTEM,
    tools: [{ type: m.searchTool, name: 'web_search', max_uses: 8 }, { type: m.fetchTool, name: 'web_fetch', max_uses: 6 }],
    messages: [{ role: 'user', content: `기업: ${company}\n지원 직무: ${position || '(미정)'}\n이 기업을 조사해 주세요.` }],
  };
  let msg;
  for (let i = 0; i < 5; i++) {
    msg = await client().beta.messages.create(params);
    if (msg.stop_reason !== 'pause_turn') break;
    params.messages = [...params.messages, { role: 'assistant', content: msg.content }];
  }
  checkStop(msg);
  const text = textOf(msg).trim();
  if (!text) throw new Error('웹 조사 결과가 비어 있습니다. 잠시 뒤 다시 시도하세요.');
  // 답변에 인용된 페이지 주소를 모아 출처 목록으로 붙인다
  const urls = new Map();
  for (const b of msg.content) for (const c of b.citations || []) if (c.url) urls.set(c.url, c.title || c.url);
  const refs = [...urls].map(([u, t]) => `- ${t}: ${u}`).join('\n');
  return refs ? `${text}\n\n## 참고한 페이지\n${refs}` : text;
}

// ---------------- 설정 대화 상자 ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function openSettings(onChange) {
  const cur = getKey();
  const model = getModel();
  let remembered = false;
  try { remembered = !!localStorage.getItem(KEY_NAME); } catch { /* 무시 */ }
  const dlg = document.createElement('dialog');
  dlg.className = 'settings';
  dlg.innerHTML = `
    <h2>AI 설정</h2>
    <p class="muted small">공고 분석·첨삭·면접 질문·URL/이미지 공고 읽기는 Claude API를 씁니다. 본인 API 키를 입력하면 이 브라우저에서 바로 호출하고, 사용한 만큼 키의 계정에 요금이 부과됩니다. 키가 없어도 기본 분석으로 모든 화면을 쓸 수 있습니다.</p>
    <label>Claude API 키<input id="ai-key" type="password" autocomplete="off" placeholder="sk-ant-로 시작하는 키" value="${esc(cur)}"></label>
    <label class="inline"><input id="ai-remember" type="checkbox" ${remembered ? 'checked' : ''}> 이 브라우저에 기억하기 (체크하지 않으면 창을 닫을 때 지워짐)</label>
    <div class="models">${MODELS.map((m) => `
      <label class="model"><input type="radio" name="ai-model" value="${m.id}" ${m.id === model.id ? 'checked' : ''}>
        <span><b>${m.name}</b><br><span class="muted small">${m.desc}</span></span>
        <span class="muted small price">입력 $${m.in}<br>출력 $${m.out}</span></label>`).join('')}</div>
    <p class="muted small">가격은 100만 토큰당 달러입니다.</p>
    <h4>한 번 누를 때 예상 비용 <small id="ai-cost-m" class="muted"></small></h4>
    <table class="cost" id="ai-cost"></table>
    <p class="muted small">대략값입니다(1달러 ${USD_KRW.toLocaleString()}원 환산). 실제 사용량은 Claude Console의 Usage에서 확인하세요.</p>
    <p class="muted small">키와 작성한 글은 어떤 서버나 GitHub 저장소로도 보내지지 않고, AI 버튼을 누를 때만 해당 내용이 Anthropic API로 전송됩니다. <b>ESG 커리어 맵과 같은 키·모델 설정을 함께 씁니다.</b> 공용 컴퓨터에서는 기억하기를 켜지 마세요. 키는 <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">Claude Console</a>에서 발급합니다.</p>
    <div class="actions">
      <button class="btn ghost danger" id="ai-del" type="button" ${cur ? '' : 'hidden'}>키 삭제</button>
      <button class="btn ghost" id="ai-cancel" type="button">취소</button>
      <button class="btn primary" id="ai-save" type="button">저장</button>
    </div>`;
  document.body.appendChild(dlg);
  const close = () => { dlg.close(); dlg.remove(); onChange?.(); };
  const paintCost = () => {
    const id = dlg.querySelector('input[name="ai-model"]:checked')?.value;
    const m = MODELS.find((x) => x.id === id) || model;
    dlg.querySelector('#ai-cost-m').textContent = `· ${m.short}`;
    dlg.querySelector('#ai-cost').innerHTML = USAGE.map(([n, i, o]) => {
      const usd = (i * m.in + o * m.out) / 1e6; const krw = Math.round(usd * USD_KRW);
      return `<tr><td>${n}</td><td class="num">약 $${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(3)}</td><td class="num muted">${krw < 1 ? '1원 미만' : '약 ' + krw.toLocaleString() + '원'}</td></tr>`;
    }).join('');
  };
  dlg.querySelectorAll('input[name="ai-model"]').forEach((r) => r.addEventListener('change', paintCost));
  paintCost();
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.querySelector('#ai-cancel').onclick = close;
  dlg.querySelector('#ai-del').onclick = () => { setKey('', false); close(); };
  dlg.querySelector('#ai-save').onclick = () => {
    setKey(dlg.querySelector('#ai-key').value.trim(), dlg.querySelector('#ai-remember').checked);
    const sel = dlg.querySelector('input[name="ai-model"]:checked'); if (sel) setModel(sel.value);
    close();
  };
  dlg.showModal();
  dlg.querySelector('#ai-key').focus();
}
