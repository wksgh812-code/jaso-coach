import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, wordStats } from '../assets/engine/words.js';
import { analyzeCompanyLocally, normCompany, competencyMatrix } from '../assets/engine/company.js';

const home = '인재상\n고객을 먼저 생각하는 사람\n도전하는 인재\n협업으로 성과를 내는 사람\n우리는 고객가치를 최우선으로 혁신합니다.';
const ir = '2025년 매출은 전년 대비 12% 성장했습니다. 글로벌 시장 확대와 AI 기반 플랫폼 혁신으로 고객 가치를 높이겠습니다. 데이터 기반 의사결정을 강화합니다. 글로벌 고객 확대.';
const review = '면접에서 고객 경험 개선 경험을 많이 물어봤습니다. 협업 경험과 데이터 분석 역량을 중요하게 보는 분위기였습니다. 도전 경험도 질문했습니다. 고객 관점 질문이 많았습니다.';

test('조사·어미를 떼고 의미 있는 말만 남긴다', () => {
  assert.deepEqual(tokenize('고객을 먼저 생각하는 사람, 혁신하는 인재로서 성장했습니다').filter(Boolean), ['고객', '사람', '혁신', '인재', '성장']);
  assert.deepEqual(tokenize('데이터를 분석했습니다. SQL과 Python을 활용합니다').filter(Boolean), ['데이터', '분석', 'SQL', 'python']);
});

test('명사 끝 글자가 조사와 같아도 망가뜨리지 않는다', () => {
  const t = tokenize('성과를 냈습니다. 평가 결과와 태도, 회의 성과. 변화선도의 자세로 변화선도와 상생추구. 고객이 원하는 고객을 위해. ## 제목').filter(Boolean);
  for (const w of ['성과', '평가', '결과', '태도', '회의', '변화선도', '상생추구', '고객']) assert.ok(t.includes(w), `${w} 없음: ${t}`);
  for (const w of ['변화선', '##', '성', '평']) assert.ok(!t.includes(w), `${w} 있으면 안 됨`);
});

test('여러 자료에 공통으로 나온 말을 찾는다', () => {
  const s = wordStats([{ type: 'homepage', text: home }, { type: 'ir', text: ir }, { type: 'review', text: review }]);
  assert.equal(s.overall[0].word, '고객');
  assert.deepEqual(Object.keys(s.overall[0].types).sort(), ['homepage', 'ir', 'review']);
  assert.equal(s.shared[0].word, '고객');
  assert.ok(s.perType.ir.some((w) => w.word === '글로벌'));
});

test('자료 종류가 하나면 공통 단어는 비운다', () => {
  assert.deepEqual(wordStats([{ type: 'ir', text: ir + ir }]).shared, []);
});

test('역량 표: 여러 종류 자료에서 나온 역량이 위로, 근거 문장 포함', () => {
  const m = competencyMatrix([{ type: 'homepage', text: home }, { type: 'review', text: review }]);
  assert.equal(m.rows[0].spread, 2);
  assert.ok(m.rows[0].evidence.length >= 1);
  assert.deepEqual(m.types, ['homepage', 'review']);
});

test('인재상 문장과 자료 구성 요약', () => {
  const r = analyzeCompanyLocally({ company: 'A', sources: [{ type: 'homepage', text: home }, { type: 'ir', text: ir }, { type: 'ir', text: '' }] });
  assert.match(r.values[0].text, /인재상 \/ 고객을 먼저/);
  assert.deepEqual(r.sourceSummary.map((s) => [s.type, s.count]), [['ir', 1], ['homepage', 1]]);
});

test('기업명 정규화', () => {
  assert.equal(normCompany('(주) 카카오'), normCompany('카카오'));
  assert.equal(normCompany('삼성전자 주식회사'), '삼성전자');
});
