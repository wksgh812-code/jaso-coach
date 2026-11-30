// 규칙 기반 자소서 점검 — API 키가 없을 때 사용

export function feedbackLocally({ limit, answer, analysis }) {
  const text = answer || '';
  const len = text.length;
  const strengths = [];
  const improvements = [];
  let score = 60;

  if (limit) {
    const ratio = len / limit;
    if (ratio > 1) { improvements.push(`글자수 제한(${limit}자)을 ${len - limit}자 초과했습니다. 중복 표현과 수식어부터 줄이세요.`); score -= 15; }
    else if (ratio < 0.8) { improvements.push(`제한의 ${Math.round(ratio * 100)}%만 사용했습니다. 보통 90% 이상 채우는 것이 좋습니다. 경험의 '행동'과 '결과'를 보강하세요.`); score -= 8; }
    else { strengths.push(`분량이 제한의 ${Math.round(ratio * 100)}%로 적절합니다.`); score += 5; }
  }

  const numbers = text.match(/\d+(\.\d+)?\s*(%|명|건|개|원|만|억|배|시간|일|주|개월|년|점|위)/g) || [];
  if (numbers.length >= 2) { strengths.push(`수치(${numbers.slice(0, 3).join(', ')})로 성과를 구체화했습니다.`); score += 8; }
  else improvements.push('성과를 숫자로 표현하세요. 예: "참여율을 높였다" → "참여율을 32%에서 51%로 높였다"');

  const sentences = text.split(/(?<=[.!?다])\s+/).filter((s) => s.trim());
  const longOnes = sentences.filter((s) => s.length > 120).length;
  if (longOnes > 0) { improvements.push(`120자가 넘는 긴 문장이 ${longOnes}개 있습니다. 한 문장에는 한 가지 내용만 담으세요.`); score -= 4; }

  const first = sentences[0] || '';
  if (first && first.length <= 80) strengths.push('첫 문장이 간결해 핵심이 빠르게 전달됩니다.');
  else if (first) improvements.push('첫 문장에 결론(나의 강점/지원 이유)을 짧게 먼저 제시하세요.');

  const clichés = ['열심히', '최선을 다', '성실한 사람', '어릴 때부터', '저는 항상', '뽑아주신다면', '귀사'].filter((c) => text.includes(c));
  if (clichés.length) { improvements.push(`상투적 표현(${clichés.join(', ')})을 구체적인 행동 묘사로 바꾸세요.`); score -= 3 * clichés.length; }

  const starHints = ['당시', '상황', '목표', '과제', '그래서', '결과', '그 결과', '배웠', '이를 통해'];
  const starHits = starHints.filter((h) => text.includes(h)).length;
  if (starHits >= 3) { strengths.push('상황-행동-결과 흐름이 드러나는 구성입니다.'); score += 5; }
  else improvements.push('경험을 STAR(상황→과제→행동→결과) 구조로 정리하면 설득력이 높아집니다.');

  const coverage = (analysis?.competencies || []).map((c) => {
    const words = [...new Set([c.name.split('/')[0], ...(c.keywords || [])])];
    const found = words.filter((w) => w && text.includes(w));
    return {
      name: c.name,
      covered: found.length > 0,
      comment: found.length ? `'${found.join("', '")}' 표현으로 드러납니다.` : '이 역량을 보여주는 경험이나 표현이 보이지 않습니다.',
    };
  });
  const coveredN = coverage.filter((c) => c.covered).length;
  if (coverage.length) score += Math.round((coveredN / coverage.length) * 15) - 5;

  return {
    engine: 'local',
    score: Math.max(0, Math.min(100, score)),
    one_line: `기본 점검 결과입니다. 요구 역량 ${coverage.length}개 중 ${coveredN}개가 답변에 드러납니다.`,
    strengths: strengths.length ? strengths : ['초안을 작성했다는 것이 첫걸음입니다. 아래 개선점을 하나씩 반영해 보세요.'],
    improvements,
    competency_coverage: coverage,
    revised_example: '',
  };
}
