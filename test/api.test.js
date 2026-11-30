import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import sharp from 'sharp';

process.env.ALLOW_PRIVATE_FETCH = '1';   // 테스트용 로컬 페이지를 불러오기 위해서만 해제
delete process.env.ANTHROPIC_API_KEY;
delete process.env.DATABASE_URL;

const { initDb, closeDb } = await import('../lib/db.js');
const { createApp } = await import('../server.js');
const { closeBrowser, browserAvailable, assertPublicUrl } = await import('../lib/fetchPosting.js');
const { toTiles } = await import('../lib/images.js');

let base, server, fixture, fixtureBase;
const posting = fs.readFileSync(new URL('../samples/sample-posting.txt', import.meta.url), 'utf8');

before(async () => {
  await initDb({ dataDir: 'memory' });
  server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`;
  // 자바스크립트로 본문을 그리는 공고 페이지 + iframe 안에 본문이 있는 페이지 흉내
  fixture = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/js') return res.end(`<html><head><title>JS 공고</title></head><body><div id=r></div><script>
      document.getElementById('r').innerText = ${JSON.stringify(posting)};</script></body></html>`);
    if (req.url === '/frame') return res.end('<html><head><title>프레임 공고</title></head><body>상단 메뉴<iframe src="/detail" width=800 height=600></iframe></body></html>');
    if (req.url === '/detail') return res.end(`<html><body><pre>${posting}</pre></body></html>`);
    res.end('<html><body>not found</body></html>');
  }).listen(0);
  fixtureBase = `http://127.0.0.1:${fixture.address().port}`;
});
after(async () => { server.close(); fixture.close(); await closeBrowser(); await closeDb(); });

function client() {
  let cookie = '';
  return async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: method === 'GET' ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
}

test('회원가입 → 로그인 상태 → 로그아웃', async () => {
  const c = client();
  assert.equal((await c('/api/auth/signup', { email: 'a@test.com', password: 'short' })).status, 400);
  const s = await c('/api/auth/signup', { email: 'A@test.com', password: 'password123', name: '가나' });
  assert.equal(s.status, 200); assert.equal(s.body.user.email, 'a@test.com');
  assert.equal((await c('/api/auth/signup', { email: 'a@test.com', password: 'password123' })).status, 409);
  assert.equal((await c('/api/status')).body.user.name, '가나');
  await c('/api/auth/logout', {});
  assert.equal((await c('/api/status')).body.user, null);
  assert.equal((await c('/api/auth/login', { email: 'a@test.com', password: 'wrongpass1' })).status, 401);
  assert.equal((await c('/api/auth/login', { email: 'a@test.com', password: 'password123' })).status, 200);
});

test('지원서/경험은 본인 것만 보이고 덮어쓸 수 없다', async () => {
  const a = client(), b = client();
  await a('/api/auth/signup', { email: 'u1@test.com', password: 'password123' });
  await b('/api/auth/signup', { email: 'u2@test.com', password: 'password123' });
  assert.equal((await a('/api/apps/app_0001', { data: { company: 'A사' } }, 'PUT')).status, 200);
  assert.equal((await a('/api/experiences/exp_0001', { data: { title: '경험' } }, 'PUT')).status, 200);
  assert.deepEqual((await a('/api/apps')).body.items.map((x) => x.company), ['A사']);
  assert.equal((await b('/api/apps')).body.items.length, 0);
  assert.equal((await b('/api/apps/app_0001', { data: { company: '탈취' } }, 'PUT')).status, 409);
  await b('/api/apps/app_0001', {}, 'DELETE');
  assert.equal((await a('/api/apps')).body.items[0].company, 'A사');
  assert.equal((await client()('/api/apps')).status, 401);
});

test('JSON 이 아닌 상태 변경 요청은 거부 (CSRF 완화)', async () => {
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=a' });
  assert.equal(r.status, 415);
});

test('면접 예상 질문 (기본 엔진): 자소서 수치 기반 꼬리 질문 포함', async () => {
  const c = client();
  const analysis = (await c('/api/analyze', { postingText: posting, company: 'OO커머스' })).body;
  const r = await c('/api/interview', { analysis, questions: [{ title: '직무 경험', answer: '코호트 분석으로 재구매율을 12%에서 18%로 높였습니다. 마케팅팀과 협업했습니다.' }] });
  assert.equal(r.status, 200);
  assert.ok(r.body.questions.length >= 8);
  assert.ok(r.body.questions.some((q) => q.category === '자소서 기반' && q.question.includes('12%')));
  assert.ok(r.body.questions.some((q) => q.question.includes('OO커머스')));
});

test('OCR 은 AI 키가 없으면 안내 메시지', async () => {
  const r = await client()('/api/ocr', { images: [{ media_type: 'image/png', data: 'AAAA' }] });
  assert.equal(r.status, 400); assert.match(r.body.error, /API 키/);
});

test('세로로 긴 이미지는 타일로 나뉜다', async () => {
  const tall = await sharp({ create: { width: 1720, height: 12000, channels: 3, background: '#fff' } }).png().toBuffer();
  const tiles = await toTiles(tall);
  assert.equal(tiles.length, 6);   // 1720px → 1000px 폭, 높이 6977px → 1400px 타일(80px 겹침) 6장
  const m = await sharp(Buffer.from(tiles[0].data, 'base64')).metadata();
  assert.ok(m.width <= 1000 && m.height <= 1400);
});

test('내부망 주소 차단 (테스트 해제 플래그 없을 때)', async () => {
  process.env.ALLOW_PRIVATE_FETCH = '0';
  try {
    await assert.rejects(assertPublicUrl('http://127.0.0.1/'), /내부망/);
    await assert.rejects(assertPublicUrl('http://[::ffff:10.0.0.1]/'), /내부망/);
    await assert.rejects(assertPublicUrl('http://[::ffff:7f00:1]/'), /내부망/);
    await assert.rejects(assertPublicUrl('http://169.254.169.254/latest/meta-data'), /내부망/);
    await assert.rejects(assertPublicUrl('file:///etc/passwd'), /http/);
    await assertPublicUrl('http://[::ffff:8.8.8.8]/');   // 공인 IP 는 통과
  } finally { process.env.ALLOW_PRIVATE_FETCH = '1'; }
});

test('자바스크립트로 그리는 공고 / iframe 공고를 브라우저로 불러온다', { skip: !browserAvailable() && 'Playwright 없음' }, async () => {
  const c = client();
  const js = await c('/api/fetch-posting', { url: `${fixtureBase}/js` });
  assert.equal(js.body.via, 'browser'); assert.match(js.body.text, /자격 요건/);
  const fr = await c('/api/fetch-posting', { url: `${fixtureBase}/frame` });
  assert.equal(fr.body.via, 'browser'); assert.match(fr.body.text, /우대 사항/);
});
