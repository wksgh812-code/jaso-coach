import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { analyzeLocally, COMPETENCY_DICT } from './lib/localAnalyzer.js';
import { feedbackLocally } from './lib/localFeedback.js';
import { interviewLocally } from './lib/localInterview.js';
import { aiAvailable, analyzeWithClaude, feedbackWithClaude, interviewWithClaude, ocrWithClaude } from './lib/claude.js';
import { initDb, dbKind, query, listDocs, upsertDoc, deleteDoc } from './lib/db.js';
import { hashPassword, verifyPassword, createSession, destroySession, loadUser, requireUser, tooManyAttempts } from './lib/auth.js';
import { fetchPosting, downloadImage, browserAvailable, UserError } from './lib/fetchPosting.js';
import { toTiles, MAX_TILES } from './lib/images.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_POSTING = 30000;
const DOC_ID = /^[A-Za-z0-9_-]{4,64}$/;

function describeError(err) {
  if (err instanceof UserError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않습니다.';
  if (err instanceof Anthropic.RateLimitError) return '요청이 많아 잠시 후 다시 시도해 주세요.';
  if (err instanceof Anthropic.APIConnectionError) return 'AI 서버에 연결할 수 없습니다.';
  if (err instanceof Anthropic.APIError) return `AI 요청 오류 (${err.status ?? '?'})`;
  return err?.message || '알 수 없는 오류';
}
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // 이미지 업로드(OCR)만 큰 본문 허용
  const bigJson = express.json({ limit: '25mb' });
  const smallJson = express.json({ limit: '2mb' });
  app.use((req, res, next) => (req.path === '/api/ocr' ? bigJson : smallJson)(req, res, next));

  // CSRF 완화: 상태를 바꾸는 API 요청은 JSON 만 받는다 (다른 사이트의 form 전송 차단)
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method) && !req.is('application/json')) {
      return res.status(415).json({ error: 'Content-Type: application/json 이 필요합니다.' });
    }
    next();
  });
  app.use('/api', loadUser);
  app.use(express.static(path.join(here, 'public')));

  app.get('/api/status', (req, res) => {
    res.json({
      ai: aiAvailable(),
      model: process.env.CLAUDE_MODEL || 'claude-opus-5-5',
      browser: browserAvailable(),
      db: dbKind(),
      user: req.user,
      competencies: COMPETENCY_DICT.map((c) => c.name),
    });
  });

  // ---------------- 인증 ----------------
  app.post('/api/auth/signup', wrap(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim().slice(0, 40);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return res.status(400).json({ error: '이메일 형식을 확인해 주세요.' });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: '비밀번호는 8자 이상이어야 합니다.' });
    if (tooManyAttempts(`signup:${req.ip}`)) return res.status(429).json({ error: '잠시 후 다시 시도해 주세요.' });
    const id = crypto.randomUUID();
    try {
      await query('INSERT INTO users (id, email, name, pw_hash) VALUES ($1, $2, $3, $4)', [id, email, name, await hashPassword(password)]);
    } catch (e) {
      if (String(e.code) === '23505' || /unique|duplicate/i.test(e.message)) return res.status(409).json({ error: '이미 가입된 이메일입니다.' });
      throw e;
    }
    await createSession(res, id);
    res.json({ user: { id, email, name } });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (tooManyAttempts(`login:${req.ip}:${email}`)) return res.status(429).json({ error: '로그인 시도가 너무 많습니다. 15분 후 다시 시도해 주세요.' });
    const { rows } = await query('SELECT id, email, name, pw_hash FROM users WHERE email = $1', [email]);
    const u = rows[0];
    if (!u || !(await verifyPassword(password, u.pw_hash))) return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    await createSession(res, u.id);
    res.json({ user: { id: u.id, email: u.email, name: u.name } });
  }));

  app.post('/api/auth/logout', wrap(async (req, res) => {
    await destroySession(req, res);
    res.json({ ok: true });
  }));

  // ---------------- 사용자 데이터 (지원서 / 경험 은행) ----------------
  for (const [route, table] of [['apps', 'applications'], ['experiences', 'experiences']]) {
    app.get(`/api/${route}`, requireUser, wrap(async (req, res) => res.json({ items: await listDocs(table, req.user.id) })));
    app.put(`/api/${route}/:id`, requireUser, wrap(async (req, res) => {
      if (!DOC_ID.test(req.params.id) || typeof req.body?.data !== 'object') return res.status(400).json({ error: '잘못된 요청입니다.' });
      const ok = await upsertDoc(table, req.user.id, req.params.id, req.body.data);
      if (!ok) return res.status(409).json({ error: '같은 ID의 다른 문서가 있습니다.' });
      res.json({ ok: true });
    }));
    app.delete(`/api/${route}/:id`, requireUser, wrap(async (req, res) => {
      await deleteDoc(table, req.user.id, req.params.id);
      res.json({ ok: true });
    }));
  }

  // ---------------- 분석 / 첨삭 / 면접 ----------------
  app.post('/api/analyze', wrap(async (req, res) => {
    const { postingText = '', company = '', position = '', mode = 'auto' } = req.body || {};
    const text = String(postingText).trim().slice(0, MAX_POSTING);
    if (text.length < 30) return res.status(400).json({ error: '채용공고 내용을 30자 이상 입력해 주세요.' });
    const args = { postingText: text, company: String(company), position: String(position) };
    if (mode !== 'local' && aiAvailable()) {
      try { return res.json(await analyzeWithClaude(args)); }
      catch (err) {
        console.error('[analyze] AI 실패, 기본 분석으로 대체:', err);
        return res.json({ ...analyzeLocally(args), warning: `AI 분석 실패: ${describeError(err)} — 기본 분석 결과를 보여드립니다.` });
      }
    }
    res.json(analyzeLocally(args));
  }));

  app.post('/api/feedback', wrap(async (req, res) => {
    const { question = '', limit = 0, answer = '', analysis = null, mode = 'auto' } = req.body || {};
    if (String(answer).trim().length < 20) return res.status(400).json({ error: '답변을 20자 이상 작성한 뒤 첨삭을 요청해 주세요.' });
    const args = { question: String(question), limit: Number(limit) || 0, answer: String(answer).slice(0, 10000), analysis };
    if (mode !== 'local' && aiAvailable()) {
      try { return res.json({ engine: 'ai', ...(await feedbackWithClaude(args)) }); }
      catch (err) {
        console.error('[feedback] AI 실패:', err);
        return res.json({ ...feedbackLocally(args), warning: `AI 첨삭 실패: ${describeError(err)} — 기본 점검 결과를 보여드립니다.` });
      }
    }
    res.json(feedbackLocally(args));
  }));

  app.post('/api/interview', wrap(async (req, res) => {
    const { analysis = null, questions = [], mode = 'auto' } = req.body || {};
    if (!analysis) return res.status(400).json({ error: '먼저 공고를 분석해 주세요.' });
    const qs = (Array.isArray(questions) ? questions : []).slice(0, 10).map((q) => ({ title: String(q?.title || ''), answer: String(q?.answer || '') }));
    if (mode !== 'local' && aiAvailable()) {
      try { return res.json({ engine: 'ai', ...(await interviewWithClaude({ analysis, questions: qs })) }); }
      catch (err) {
        console.error('[interview] AI 실패:', err);
        return res.json({ ...interviewLocally({ analysis, questions: qs }), warning: `AI 질문 생성 실패: ${describeError(err)} — 기본 질문을 보여드립니다.` });
      }
    }
    res.json(interviewLocally({ analysis, questions: qs }));
  }));

  // ---------------- 공고 불러오기 / 이미지 공고 글자 읽기 ----------------
  app.post('/api/fetch-posting', wrap(async (req, res) => {
    try { res.json(await fetchPosting(req.body?.url)); }
    catch (err) { res.status(err instanceof UserError ? 400 : 502).json({ error: describeError(err) }); }
  }));

  app.post('/api/ocr', wrap(async (req, res) => {
    if (!aiAvailable()) return res.status(400).json({ error: '이미지 글자 읽기는 AI(API 키)가 설정된 경우에만 사용할 수 있습니다.' });
    const urls = (req.body?.imageUrls || []).slice(0, 5);
    const uploads = (req.body?.images || []).slice(0, 5);
    try {
      const raw = [
        ...(await Promise.all(urls.map((u) => downloadImage(String(u))))),
        ...uploads.map((im) => {
          if (typeof im?.data !== 'string' || im.data.length > 14_000_000) throw new UserError('이미지는 한 장에 10MB 이하만 지원합니다.');
          return { data: im.data };
        }),
      ];
      const images = [];
      for (const r of raw) {
        try { images.push(...(await toTiles(Buffer.from(r.data, 'base64')))); }
        catch { throw new UserError('이미지를 읽을 수 없습니다. PNG/JPG/WEBP 파일인지 확인해 주세요.'); }
      }
      images.splice(MAX_TILES);
      if (!images.length) return res.status(400).json({ error: '이미지가 없습니다.' });
      res.json({ text: await ocrWithClaude(images) });
    } catch (err) {
      console.error('[ocr]', err);
      res.status(err instanceof UserError ? 400 : 502).json({ error: describeError(err) });
    }
  }));

  app.use('/api', (_req, res) => res.status(404).json({ error: '없는 API입니다.' }));
  app.use((err, _req, res, _next) => {
    console.error(err);
    if (err.type === 'entity.too.large') return res.status(413).json({ error: '요청이 너무 큽니다.' });
    res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  });
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await initDb();
  const PORT = Number(process.env.PORT) || 3000;
  createApp().listen(PORT, () => {
    console.log(`자소서 코치 실행 중 → http://localhost:${PORT}`);
    console.log(`  AI: ${aiAvailable() ? '켜짐' : '꺼짐(기본 분석)'} | DB: ${dbKind()} | 헤드리스 브라우저: ${browserAvailable() ? '있음' : '없음'}`);
  });
}
