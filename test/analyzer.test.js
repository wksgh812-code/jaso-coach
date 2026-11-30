import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyzeLocally, splitSections } from '../assets/engine/analyzer.js';
import { feedbackLocally } from '../assets/engine/feedback.js';

const posting = fs.readFileSync(new URL('../samples/sample-posting.txt', import.meta.url), 'utf8');

test('공고 섹션을 분리한다', () => {
  const s = splitSections(posting);
  assert.equal(s.responsibilities.length, 3);
  assert.equal(s.requirements.length, 3);
  assert.equal(s.preferred.length, 3);
  assert.match(s.talent[0], /고객 관점/);
  assert.ok(s.requirements[0].startsWith('SQL'));
});

test('요구 역량과 키워드를 추출한다', () => {
  const r = analyzeLocally({ postingText: posting, company: 'OO커머스', position: '데이터 분석가' });
  const names = r.competencies.map((c) => c.name);
  assert.ok(names.includes('분석력/데이터'), names.join());
  assert.ok(names.includes('고객지향'));
  assert.ok(r.keywords.includes('SQL'));
  assert.ok(r.competencies.every((c) => ['high', 'medium', 'low'].includes(c.importance)));
  assert.ok(r.writing_tips.length >= 3);
});

test('기본 첨삭: 글자수 초과와 역량 커버리지를 판단한다', () => {
  const analysis = analyzeLocally({ postingText: posting });
  const answer = '저는 SQL로 고객 데이터를 분석해 재구매율을 12%에서 18%로 높인 경험이 있습니다. 그 결과 팀의 KPI 달성에 기여했습니다.';
  const f = feedbackLocally({ limit: 30, answer, analysis });
  assert.ok(f.improvements.some((i) => i.includes('초과')));
  assert.ok(f.competency_coverage.find((c) => c.name === '분석력/데이터').covered);
  assert.ok(f.score >= 0 && f.score <= 100);
});
