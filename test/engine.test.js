import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyzeLocally } from '../assets/engine/analyzer.js';
import { interviewLocally } from '../assets/engine/interview.js';
import { tileRects, MAX_W, TILE_H } from '../assets/tiles.js';

const posting = fs.readFileSync(new URL('../samples/sample-posting.txt', import.meta.url), 'utf8');

test('면접 예상 질문: 성과 수치 문장에만 꼬리 질문, 기업명 포함', () => {
  const analysis = analyzeLocally({ postingText: posting, company: 'OO커머스' });
  const r = interviewLocally({ analysis, questions: [{ title: '직무 경험', answer: '코호트 분석으로 재구매율을 12%에서 18%로 높였습니다. 3개월 동안 마케팅팀과 협업했습니다.' }] });
  const tail = r.questions.filter((q) => q.category === '자소서 기반');
  assert.equal(tail.length, 1);
  assert.match(tail[0].question, /12%/);
  assert.ok(r.questions.some((q) => q.question.includes('OO커머스')));
  assert.ok(r.questions.length >= 8 && r.questions.length <= 16);
});

test('ESG 공고는 ESG·사회적 가치 역량을 찾는다', () => {
  const r = analyzeLocally({ postingText: '주요 업무\n- ESG 경영 전략 수립 및 지속가능경영 보고서 작성\n- 사회공헌 프로그램 기획\n자격 요건\n- 친환경·탄소중립 정책 이해' });
  assert.equal(r.competencies[0].name, 'ESG·사회적 가치');
});

test('긴 이미지 타일 분할: 폭 1000px 이하, 높이 1400px 이하, 끝까지 덮음', () => {
  const { scale, rects } = tileRects(1720, 12000);
  assert.equal(rects.length, 6);
  for (const r of rects) { assert.ok(r.w <= MAX_W && r.h <= TILE_H); }
  const last = rects.at(-1);
  assert.ok(Math.abs((last.sy + last.sh) - 12000) < 2, '원본 끝까지');
  assert.ok(scale < 1);
  assert.equal(tileRects(800, 600).rects.length, 1);
});
