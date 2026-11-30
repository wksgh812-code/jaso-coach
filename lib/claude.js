// Claude API 연동 — 공고 분석 & 자소서 첨삭 (JSON 스키마 구조화 출력)
import Anthropic from '@anthropic-ai/sdk';

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';

let client = null;
export function aiAvailable() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

const str = { type: 'string' };
const strArr = { type: 'array', items: str };
const obj = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const ANALYSIS_SCHEMA = obj({
  company: str,
  position: str,
  summary: str,
  responsibilities: strArr,
  requirements: strArr,
  preferred: strArr,
  talent_profile: str,
  competencies: {
    type: 'array',
    items: obj({
      name: str,
      importance: { type: 'string', enum: ['high', 'medium', 'low'] },
      evidence: str,
      keywords: strArr,
      how_to_show: str,
    }),
  },
  keywords: strArr,
  writing_tips: strArr,
});

const FEEDBACK_SCHEMA = obj({
  score: { type: 'integer' },
  one_line: str,
  strengths: strArr,
  improvements: strArr,
  competency_coverage: {
    type: 'array',
    items: obj({ name: str, covered: { type: 'boolean' }, comment: str }),
  },
  revised_example: str,
});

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

async function callStructured({ system, user, schema, maxTokens = 16000 }) {
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    // 안전 분류기가 요청을 거절하면 서버가 자동으로 대체 모델로 재시도
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    output_config: {
      effort: 'medium',
      format: { type: 'json_schema', schema },
    },
    messages: [{ role: 'user', content: user }],
  });

  if (response.stop_reason === 'refusal') {
    throw new Error('AI가 이 요청을 처리할 수 없다고 응답했습니다.');
  }
  if (response.stop_reason === 'max_tokens') {
    throw new Error('AI 응답이 너무 길어 중간에 잘렸습니다. 입력을 줄여 다시 시도해 주세요.');
  }
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}

export async function analyzeWithClaude({ postingText, company, position }) {
  const user = `기업명: ${company || '(미입력)'}
직무: ${position || '(미입력)'}

<채용공고>
${postingText}
</채용공고>`;
  const result = await callStructured({ system: ANALYSIS_SYSTEM, user, schema: ANALYSIS_SCHEMA });
  return { engine: 'ai', ...result };
}

export async function feedbackWithClaude({ question, limit, answer, analysis }) {
  const comp = (analysis?.competencies || []).map((c) => `- ${c.name}: ${c.how_to_show || ''}`).join('\n');
  const user = `<공고 분석>
기업/직무: ${analysis?.company || ''} / ${analysis?.position || ''}
요약: ${analysis?.summary || ''}
요구 역량:
${comp || '(없음)'}
핵심 키워드: ${(analysis?.keywords || []).join(', ')}
</공고 분석>

<문항>${question}</문항>
<글자수 제한>${limit ? `${limit}자 (현재 ${answer.length}자)` : '제한 없음'}</글자수 제한>

<답변>
${answer}
</답변>`;
  return callStructured({ system: FEEDBACK_SYSTEM, user, schema: FEEDBACK_SCHEMA });
}

// ---------------- 면접 예상 질문 ----------------
const INTERVIEW_SCHEMA = obj({
  questions: {
    type: 'array',
    items: obj({
      category: { type: 'string', enum: ['직무', '인성', '자소서 기반', '압박', '기업/산업'] },
      question: str,
      intent: str,
      tip: str,
    }),
  },
});

const INTERVIEW_SYSTEM = `당신은 한국 기업의 1차(실무)·2차(임원) 면접관입니다.
채용공고 분석과 지원자의 자기소개서를 바탕으로, 실제 면접에서 나올 법한 예상 질문을 만듭니다.

규칙:
- 모든 출력은 한국어로 작성합니다.
- 12~16개. 카테고리를 고르게 섞되 '자소서 기반'은 자소서의 구체적 문장·수치·경험을 직접 겨냥한 꼬리 질문으로 최소 4개 만듭니다(자소서가 비어 있으면 생략).
- '직무'는 공고의 업무·자격요건에서 실무 역량을 검증하는 질문, '압박'은 약점이나 모순을 파고드는 질문입니다.
- intent: 면접관이 이 질문으로 확인하려는 것(1문장).
- tip: 답변 방향과 피해야 할 함정(1~2문장). 지원자의 경험을 지어내지 않습니다.
- 공고나 자소서에 없는 회사 정보를 사실처럼 쓰지 않습니다.`;

export async function interviewWithClaude({ analysis, questions }) {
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

<자기소개서>
${essays || '(아직 작성하지 않음)'}
</자기소개서>`;
  return callStructured({ system: INTERVIEW_SYSTEM, user, schema: INTERVIEW_SCHEMA });
}

// ---------------- 이미지 공고 글자 읽기 ----------------
export async function ocrWithClaude(images) {
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    system: '당신은 채용공고 이미지를 텍스트로 옮기는 도우미입니다. 이미지에 적힌 공고 내용을 빠짐없이 원문 그대로 옮기되, 제목·주요 업무·자격 요건·우대 사항·인재상 같은 섹션 제목은 각각 한 줄로, 항목은 "- "로 시작하는 줄로 정리합니다. 설명이나 요약은 덧붙이지 않고 옮긴 텍스트만 출력합니다.',
    messages: [{
      role: 'user',
      content: [
        ...images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data } })),
        { type: 'text', text: '위 채용공고 이미지의 내용을 텍스트로 옮겨 주세요.' },
      ],
    }],
  });
  if (response.stop_reason === 'refusal') throw new Error('AI가 이 이미지를 처리할 수 없다고 응답했습니다.');
  return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}
