// 자소서 코치 — 프론트엔드
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 20);
const STORE_KEY = 'jaso-coach:v1';
const IMP_LABEL = { high: '중요도 높음', medium: '중요도 보통', low: '참고' };
const MAX_VERSIONS = 30;
const PRESETS = [
  ['지원 동기', 1000], ['입사 후 포부', 1000], ['성장 과정', 1000], ['직무 역량·경험', 1500],
  ['협업·갈등 해결 경험', 1000], ['도전·실패 경험', 1000], ['성격의 장단점', 700],
];
const fmtTime = (t) => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ================= 상태 =================
let state = { apps: [], currentId: null, experiences: [] };
let user = null;            // 로그인 사용자 (null 이면 게스트: 브라우저 저장)
let meta = { ai: false, competencies: [] };
let currentQ = null;
let currentExp = null;
let fetchedImages = [];     // URL 불러오기에서 찾은 공고 이미지
let interviewFilter = '전체';

function newApp() {
  return { id: uid(), company: '', position: '', postingUrl: '', postingText: '', analysis: null, interview: null,
    questions: [{ id: uid(), title: '지원 동기와 입사 후 포부를 작성해 주세요.', limit: 1000, answer: '', versions: [] }], updatedAt: Date.now() };
}
const cur = () => state.apps.find((a) => a.id === state.currentId) || state.apps[0];

function loadLocal() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s?.apps?.length) return { apps: s.apps, currentId: s.currentId, experiences: s.experiences || [] };
  } catch { /* 저장소 사용 불가 */ }
  return null;
}
function ensureApp() {
  if (!state.apps.length) state.apps.push(newApp());
  if (!state.apps.find((a) => a.id === state.currentId)) state.currentId = state.apps[0].id;
}

// ================= 저장 (게스트: localStorage / 로그인: 서버) =================
const dirty = { apps: new Set(), experiences: new Set() };
let saveTimer;
function setSaveState(text) { for (const el of [$('#saveState'), $('#expSaveState')]) if (el) el.textContent = text; }

function save(kind = 'apps', id = state.currentId) {
  if (kind === 'apps') { const a = state.apps.find((x) => x.id === id); if (a) a.updatedAt = Date.now(); }
  dirty[kind].add(id);
  clearTimeout(saveTimer);
  setSaveState('저장 중…');
  saveTimer = setTimeout(() => flush(), user ? 800 : 300);
}

async function flush({ keepalive = false } = {}) {
  clearTimeout(saveTimer);
  if (!user) {
    dirty.apps.clear(); dirty.experiences.clear();
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); setSaveState('저장됨 · 이 브라우저'); }
    catch { setSaveState('저장 실패(브라우저 저장소 사용 불가)'); }
    return;
  }
  const jobs = [];
  for (const kind of ['apps', 'experiences']) {
    const list = kind === 'apps' ? state.apps : state.experiences;
    for (const id of dirty[kind]) {
      const doc = list.find((x) => x.id === id);
      jobs.push(doc
        ? api(`/api/${kind}/${id}`, { data: doc }, 'PUT', { keepalive })
        : api(`/api/${kind}/${id}`, {}, 'DELETE', { keepalive }));
    }
    dirty[kind].clear();
  }
  try { await Promise.all(jobs); setSaveState('저장됨 · 내 계정'); }
  catch (e) { setSaveState('저장 실패 — 네트워크를 확인하세요'); toast(e.message); }
}
window.addEventListener('pagehide', () => flush({ keepalive: true }));
document.addEventListener('visibilitychange', () => { if (document.hidden) flush({ keepalive: true }); });

// ================= 공통 =================
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600);
}
async function api(path, body, method = 'POST', extra = {}) {
  const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}), ...extra });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && user && !path.startsWith('/api/auth')) { user = null; renderAccount(); toast('로그인이 만료되었습니다. 다시 로그인해 주세요.'); }
  if (!r.ok) throw new Error(data.error || `요청 실패 (${r.status})`);
  return data;
}
const get = (path) => api(path, null, 'GET');
function busy(btn, on, label) {
  if (on) { btn.dataset.label = btn.textContent; btn.innerHTML = `<span class="spinner"></span>${esc(label)}`; btn.disabled = true; }
  else { btn.textContent = btn.dataset.label; btn.disabled = false; }
}

// ================= 단계 이동 =================
function goto(step) {
  document.querySelectorAll('.step').forEach((b) => b.classList.toggle('active', b.dataset.step === step));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `step-${step}`));
  if (step === 'write') renderWriter();
  if (step === 'interview') renderInterview();
  if (step === 'bank') renderBank();
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('.step').forEach((b) => b.addEventListener('click', () => goto(b.dataset.step)));
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => goto(b.dataset.goto)));

// ================= 계정 =================
let authMode = 'login';
function renderAccount() {
  $('#loginBtn').hidden = !!user; $('#logoutBtn').hidden = !user;
  $('#userLabel').textContent = user ? `${user.name || user.email} 님` : '게스트 (이 브라우저에만 저장)';
}
function setAuthMode(mode) {
  authMode = mode;
  $('#authTitle').textContent = mode === 'login' ? '로그인' : '회원가입';
  $('#authSubmit').textContent = mode === 'login' ? '로그인' : '가입하기';
  $('#authSwitch').textContent = mode === 'login' ? '회원가입' : '로그인으로';
  $('#nameRow').hidden = mode === 'login';
  $('#authPw').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('#authMsg').textContent = '';
}
$('#loginBtn').addEventListener('click', () => { setAuthMode('login'); $('#authDialog').showModal(); $('#authEmail').focus(); });
$('#authSwitch').addEventListener('click', () => setAuthMode(authMode === 'login' ? 'signup' : 'login'));
$('#authCancel').addEventListener('click', () => $('#authDialog').close());
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#authSubmit'); busy(btn, true, '확인 중');
  try {
    const d = await api(`/api/auth/${authMode}`, { email: $('#authEmail').value, password: $('#authPw').value, name: $('#authName').value });
    await flush();                // 게스트 상태의 대기 중 저장 먼저 반영
    user = d.user;
    $('#authDialog').close(); $('#authPw').value = '';
    await loadFromServer({ offerImport: true });
    toast(`${user.name || user.email} 님, 환영합니다.`);
  } catch (err) { $('#authMsg').textContent = err.message; }
  finally { busy(btn, false); }
});
$('#logoutBtn').addEventListener('click', async () => {
  await flush();
  await api('/api/auth/logout', {}).catch(() => {});
  user = null; currentQ = null; currentExp = null;
  state = loadLocal() || { apps: [], currentId: null, experiences: [] };
  ensureApp(); renderAccount(); renderAll(); toast('로그아웃했습니다.');
});

async function loadFromServer({ offerImport = false } = {}) {
  const [apps, exps] = await Promise.all([get('/api/apps'), get('/api/experiences')]);
  state = { apps: apps.items, experiences: exps.items, currentId: apps.items[0]?.id };
  // 게스트로 쓰던 데이터가 있으면 계정으로 옮길지 묻는다
  const local = loadLocal();
  const meaningful = local && (local.apps.some((a) => a.postingText || a.questions.some((q) => q.answer)) || local.experiences.length);
  if (offerImport && meaningful) {
    const serverIds = new Set(state.apps.map((a) => a.id));
    const newApps = local.apps.filter((a) => !serverIds.has(a.id) && (a.postingText || a.questions.some((q) => q.answer)));
    const expIds = new Set(state.experiences.map((x) => x.id));
    const newExps = local.experiences.filter((x) => !expIds.has(x.id));
    if ((newApps.length || newExps.length) && confirm(`이 브라우저에 저장된 지원서 ${newApps.length}개, 경험 ${newExps.length}개를 내 계정으로 옮길까요?`)) {
      state.apps.push(...newApps); state.experiences.push(...newExps);
      newApps.forEach((a) => dirty.apps.add(a.id)); newExps.forEach((x) => dirty.experiences.add(x.id));
      await flush();
      try { localStorage.removeItem(STORE_KEY); } catch { /* 무시 */ }
      if (newApps[0]) state.currentId = newApps[0].id;
    }
  }
  if (!state.apps.length) { const a = newApp(); state.apps.push(a); state.currentId = a.id; dirty.apps.add(a.id); flush(); }
  ensureApp(); currentQ = null; currentExp = null;
  renderAccount(); renderAll();
}

// ================= 지원서 선택 =================
function renderAppSelect() {
  const sel = $('#appSelect');
  sel.innerHTML = [...state.apps].sort((a, b) => b.updatedAt - a.updatedAt)
    .map((a) => `<option value="${a.id}">${esc([a.company, a.position].filter(Boolean).join(' · ') || '새 지원서')}</option>`).join('');
  sel.value = state.currentId;
}
$('#appSelect').addEventListener('change', (e) => { state.currentId = e.target.value; currentQ = null; fetchedImages = []; renderAll(); if (!user) save(); });
$('#newAppBtn').addEventListener('click', () => {
  const a = newApp(); state.apps.push(a); state.currentId = a.id; currentQ = null; fetchedImages = []; save('apps', a.id); renderAll(); goto('posting');
});
$('#deleteAppBtn').addEventListener('click', () => {
  if (!confirm('현재 지원서를 삭제할까요? 작성한 자소서도 함께 삭제됩니다.')) return;
  const id = state.currentId;
  state.apps = state.apps.filter((a) => a.id !== id);
  save('apps', id);
  if (!state.apps.length) { const a = newApp(); state.apps.push(a); save('apps', a.id); }
  state.currentId = state.apps[0].id; currentQ = null; renderAll();
});

// ================= STEP 1: 공고 입력 =================
function setPostingText(text) {
  cur().postingText = text; $('#postingText').value = text;
  $('#postingCount').textContent = `${text.length.toLocaleString()}자`;
  save();
}
function renderPosting() {
  const a = cur();
  $('#company').value = a.company; $('#position').value = a.position;
  $('#postingUrl').value = a.postingUrl || ''; $('#postingText').value = a.postingText;
  $('#postingCount').textContent = `${a.postingText.length.toLocaleString()}자`;
  $('#postingMsg').textContent = '';
  renderOcrUrlBtn();
}
function renderOcrUrlBtn() {
  const b = $('#ocrUrlBtn');
  b.hidden = !fetchedImages.length;
  b.textContent = `🔎 공고 이미지 ${fetchedImages.length}장에서 글자 읽기`;
}
for (const [id, key] of [['#company', 'company'], ['#position', 'position'], ['#postingUrl', 'postingUrl'], ['#postingText', 'postingText']]) {
  $(id).addEventListener('input', (e) => {
    cur()[key] = e.target.value;
    if (key === 'postingText') $('#postingCount').textContent = `${e.target.value.length.toLocaleString()}자`;
    if (key === 'company' || key === 'position') renderAppSelect();
    save();
  });
}
function postingMsg(text, warn = false) { $('#postingMsg').className = warn ? 'msg warn' : 'msg'; $('#postingMsg').textContent = text || ''; }

$('#fetchUrlBtn').addEventListener('click', async () => {
  const btn = $('#fetchUrlBtn'); const url = $('#postingUrl').value.trim();
  if (!url) return toast('URL을 입력하세요.');
  busy(btn, true, '불러오는 중 (최대 30초)');
  try {
    const d = await api('/api/fetch-posting', { url });
    if (d.text) setPostingText(d.text);
    fetchedImages = d.images || [];
    renderOcrUrlBtn();
    postingMsg(d.warning || '', true);
    toast(d.via === 'browser' ? '브라우저로 렌더링해 본문을 가져왔습니다.' : '공고 본문을 불러왔습니다. 불필요한 부분은 지워주세요.');
  } catch (e) { postingMsg(e.message); }
  finally { busy(btn, false); }
});

async function runOcr(body, btn) {
  if (!meta.ai) return postingMsg('이미지 글자 읽기는 서버에 AI(API 키)가 설정되어 있어야 사용할 수 있습니다.');
  busy(btn, true, 'AI가 이미지를 읽는 중');
  try {
    const d = await api('/api/ocr', body);
    const prev = cur().postingText.trim();
    setPostingText(prev ? `${prev}\n\n${d.text}` : d.text);
    postingMsg('');
    toast('이미지의 글자를 본문에 추가했습니다. 오탈자가 없는지 확인해 주세요.');
  } catch (e) { postingMsg(e.message); }
  finally { busy(btn, false); }
}
$('#ocrUrlBtn').addEventListener('click', () => runOcr({ imageUrls: fetchedImages.slice(0, 5) }, $('#ocrUrlBtn')));
$('#imageInput').addEventListener('change', async (e) => {
  const files = [...e.target.files].slice(0, 5);
  e.target.value = '';
  if (!files.length) return;
  if (files.some((f) => f.size > 10 * 1024 * 1024)) return postingMsg('이미지는 한 장에 10MB 이하만 올릴 수 있습니다.');
  const images = await Promise.all(files.map((f) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve({ media_type: f.type, data: String(r.result).split(',')[1] });
    r.onerror = reject; r.readAsDataURL(f);
  })));
  runOcr({ images }, $('.file-btn'));
});

$('#analyzeBtn').addEventListener('click', async () => {
  const a = cur(); const btn = $('#analyzeBtn');
  busy(btn, true, meta.ai && !$('#forceLocal').checked ? 'AI가 공고를 읽는 중 (최대 1분)' : '분석 중');
  postingMsg('');
  try {
    a.analysis = await api('/api/analyze', { postingText: a.postingText, company: a.company, position: a.position, mode: $('#forceLocal').checked ? 'local' : 'auto' });
    if (!a.company && a.analysis.company) a.company = a.analysis.company;
    if (!a.position && a.analysis.position) a.position = a.analysis.position;
    save(); renderAppSelect(); renderAnalysis(); goto('analysis');
  } catch (e) { postingMsg(e.message); }
  finally { busy(btn, false); }
});

// ================= STEP 2: 분석 결과 =================
const list = (el, items) => { el.innerHTML = items?.length ? items.map((i) => `<li>${esc(i)}</li>`).join('') : '<li class="muted">공고에서 찾지 못했습니다</li>'; };
function renderAnalysis() {
  const an = cur().analysis;
  $('#analysisEmpty').hidden = !!an; $('#analysisView').hidden = !an;
  if (!an) return;
  const a = cur();
  $('#aTitle').textContent = [a.company || an.company, a.position || an.position].filter(Boolean).join(' · ') || '공고 분석 결과';
  $('#aSummary').textContent = an.summary;
  $('#aEngine').className = `badge ${an.engine}`; $('#aEngine').textContent = an.engine === 'ai' ? 'AI 분석' : '기본 분석';
  $('#aWarning').textContent = an.warning || '';
  $('#aCompetencies').innerHTML = (an.competencies || []).map((c, i) => `
    <div class="comp ${esc(c.importance)}">
      <div class="comp-head"><strong>${i + 1}. ${esc(c.name)}</strong><span class="imp ${esc(c.importance)}">${IMP_LABEL[c.importance] || ''}</span></div>
      ${c.evidence ? `<div class="evidence">“${esc(c.evidence)}”</div>` : ''}
      <div class="chips">${(c.keywords || []).map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</div>
      <p class="how">💡 ${esc(c.how_to_show)}</p>
    </div>`).join('') || '<div class="card empty">감지된 역량이 없습니다. 공고 본문을 더 자세히 넣어보세요.</div>';
  $('#aKeywords').innerHTML = (an.keywords || []).map((k) => `<span class="chip">${esc(k)}</span>`).join('');
  $('#aTalent').textContent = an.talent_profile || '';
  list($('#aResp'), an.responsibilities); list($('#aReq'), an.requirements); list($('#aPref'), an.preferred);
  $('#aTips').innerHTML = (an.writing_tips || []).map((t) => `<li>${esc(t)}</li>`).join('');
}

// ================= STEP 3: 작성기 =================
const countNoSpace = (s) => s.replace(/\s/g, '').length;
const countBytes = (s) => [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 127 ? 2 : ch === '\n' ? 2 : 1), 0); // 채용 사이트 관행(한글·줄바꿈 2byte)
const lc = (s) => String(s || '').toLowerCase();
const has = (text, w) => w && lc(text).includes(lc(w));

$('#presetChips').innerHTML = PRESETS.map(([t], i) => `<button class="chip btnlike" data-i="${i}">${esc(t)}</button>`).join('');
$('#presetChips').addEventListener('click', (e) => {
  const i = e.target.dataset.i; if (i == null) return;
  const [title, limit] = PRESETS[i]; addQuestion(title, limit);
});
function addQuestion(title = '', limit = 1000) {
  const q = { id: uid(), title, limit, answer: '', versions: [] };
  cur().questions.push(q); currentQ = q.id; save(); renderWriter(); $('#qTitle').focus();
}
$('#addQuestionBtn').addEventListener('click', () => addQuestion());
$('#deleteQuestionBtn').addEventListener('click', () => {
  if (!confirm('이 문항을 삭제할까요?')) return;
  const a = cur(); a.questions = a.questions.filter((q) => q.id !== currentQ); currentQ = a.questions[0]?.id || null; save(); renderWriter();
});
const getQ = () => cur().questions.find((q) => q.id === currentQ);

function renderQuestionList() {
  const a = cur();
  if (!a.questions.find((q) => q.id === currentQ)) currentQ = a.questions[0]?.id || null;
  $('#questionList').innerHTML = a.questions.map((q, i) => `
    <li data-id="${q.id}" class="${q.id === currentQ ? 'active' : ''}">
      <span class="qt">${i + 1}. ${esc(q.title || '(제목 없음)')}</span>
      <span class="qc">${q.answer.length}${q.limit ? '/' + q.limit : ''}</span>
    </li>`).join('');
}
$('#questionList').addEventListener('click', (e) => {
  const li = e.target.closest('li'); if (!li) return; currentQ = li.dataset.id; $('#versionPanel').hidden = true; renderWriter();
});

function renderWriter() {
  renderQuestionList();
  const q = getQ();
  $('#editorEmpty').hidden = !!q; $('#editorBody').hidden = !q;
  $('#feedbackView').innerHTML = q?.feedback ? feedbackHtml(q.feedback) : '';
  renderExpSuggest();
  if (!q) { renderCoverage(''); return; }
  q.versions ||= [];
  $('#qTitle').value = q.title; $('#qLimit').value = q.limit || ''; $('#qAnswer').value = q.answer;
  updateCounters();
  renderVersions();
}
$('#qTitle').addEventListener('input', (e) => { getQ().title = e.target.value; renderQuestionList(); save(); });
$('#qLimit').addEventListener('input', (e) => { getQ().limit = Number(e.target.value) || 0; updateCounters(); renderQuestionList(); save(); });
$('#qAnswer').addEventListener('input', (e) => { getQ().answer = e.target.value; updateCounters(); renderQuestionList(); save(); });

function updateCounters() {
  const q = getQ(); if (!q) return;
  const t = q.answer, n = t.length, lim = q.limit;
  const bar = $('#limitBar');
  bar.style.width = lim ? `${Math.min(100, (n / lim) * 100)}%` : '0';
  bar.className = lim && n > lim ? 'over' : lim && n >= lim * 0.9 ? 'good' : '';
  $('#countWith').innerHTML = lim
    ? `<span class="${n > lim ? 'over-text' : ''}">${n.toLocaleString()} / ${lim.toLocaleString()}자</span>${n > lim ? ` (${n - lim}자 초과)` : ''}`
    : `${n.toLocaleString()}자`;
  $('#countWithout').textContent = `공백 제외 ${countNoSpace(t).toLocaleString()}자`;
  $('#countBytes').textContent = `${countBytes(t).toLocaleString()} byte`;
  renderCoverage(t);
}

function renderCoverage(currentText) {
  const an = cur().analysis;
  if (!an) {
    $('#coverageList').innerHTML = '<li class="muted">공고를 먼저 분석하면 역량 체크리스트가 표시됩니다.</li>';
    $('#keywordUse').innerHTML = ''; return;
  }
  const all = cur().questions.map((q) => q.answer).join('\n');
  $('#coverageList').innerHTML = (an.competencies || []).map((c) => {
    const words = [...new Set([c.name.split('/')[0].trim(), ...(c.keywords || [])])];
    const here = words.filter((w) => has(currentText, w));
    const anywhere = words.some((w) => has(all, w));
    return `<li class="${here.length ? 'on' : ''}" title="${esc(c.how_to_show)}">
      <span class="dot">${here.length ? '✓' : ''}</span>
      <span><b>${esc(c.name)}</b><br><span class="muted small">${here.length ? '이 문항: ' + esc(here.join(', ')) : anywhere ? '다른 문항에서 다룸' : '아직 드러나지 않음'}</span></span>
    </li>`;
  }).join('');
  $('#keywordUse').innerHTML = (an.keywords || []).map((k) => `<span class="chip ${has(all, k) ? 'used' : 'unused'}">${esc(k)}</span>`).join('');
}

// ---------- 버전 기록 ----------
function snapshot(q, note) {
  if (!q.answer.trim()) return false;
  q.versions ||= [];
  if (q.versions[0]?.answer === q.answer) return false;     // 직전 버전과 같으면 생략
  q.versions.unshift({ at: Date.now(), answer: q.answer, note });
  q.versions.splice(MAX_VERSIONS);
  return true;
}
function renderVersions() {
  const q = getQ(); if (!q) return;
  $('#toggleVersionsBtn').textContent = `버전 기록 (${q.versions.length})`;
  $('#versionPanel').innerHTML = q.versions.length
    ? q.versions.map((v, i) => `
      <div class="v">
        <div class="v-head">
          <b>${fmtTime(v.at)}</b><span class="muted">${v.answer.length.toLocaleString()}자</span><span class="muted small">${esc(v.note || '')}</span>
          <span class="spacer"></span>
          <button class="btn ghost" data-vview="${i}">보기</button>
          <button class="btn ghost" data-vrestore="${i}">이 버전으로 복원</button>
        </div>
        <pre hidden data-vbody="${i}">${esc(v.answer)}</pre>
      </div>`).join('')
    : '<div class="v muted">저장된 버전이 없습니다. "버전 저장"을 누르거나 첨삭을 받으면 자동으로 저장됩니다.</div>';
}
$('#saveVersionBtn').addEventListener('click', () => {
  const q = getQ(); if (!q) return;
  const note = prompt('이 버전에 메모를 남길까요? (선택)', '') ?? null;
  if (note === null) return;
  if (snapshot(q, note || '직접 저장')) { save(); renderVersions(); toast('현재 답변을 버전으로 저장했습니다.'); }
  else toast('저장할 변경 사항이 없습니다.');
});
$('#toggleVersionsBtn').addEventListener('click', () => { $('#versionPanel').hidden = !$('#versionPanel').hidden; });
$('#versionPanel').addEventListener('click', (e) => {
  const q = getQ();
  const view = e.target.dataset.vview, restore = e.target.dataset.vrestore;
  if (view != null) { const pre = $(`[data-vbody="${view}"]`); pre.hidden = !pre.hidden; }
  if (restore != null) {
    const v = q.versions[Number(restore)];
    if (!confirm(`${fmtTime(v.at)} 버전으로 되돌릴까요? 현재 내용은 버전 기록에 남습니다.`)) return;
    snapshot(q, '복원 전 자동 저장');
    q.answer = v.answer; save(); renderWriter(); toast('복원했습니다.');
  }
});

// ---------- 추천 경험 ----------
function expText(x) { return [x.title, x.role, x.s, x.t, x.a, x.r, ...(x.competencies || [])].join(' '); }
function scoreExp(x, an) {
  if (!an) return 0;
  let s = 0;
  for (const c of an.competencies || []) {
    if ((x.competencies || []).includes(c.name)) s += c.importance === 'high' ? 4 : 3;
    if ((c.keywords || []).some((k) => has(expText(x), k))) s += 1;
  }
  s += (an.keywords || []).filter((k) => has(expText(x), k)).length * 0.5;
  return s;
}
function renderExpSuggest() {
  const an = cur().analysis;
  const exps = state.experiences.map((x) => ({ x, s: scoreExp(x, an) })).sort((a, b) => b.s - a.s);
  const top = exps.filter((e) => e.s > 0).slice(0, 3);
  const shown = top.length ? top : exps.slice(0, 3);
  $('#expSuggest').innerHTML = !state.experiences.length
    ? '<p class="muted small">경험 은행에 경험을 정리해 두면 이 공고에 맞는 경험을 추천해 드려요. <a href="#" data-goto-bank>경험 추가하기</a></p>'
    : shown.map(({ x, s }) => `
      <div class="exp-card">
        <b>${esc(x.title || '(제목 없음)')}</b> ${s > 0 ? `<span class="badge ai">적합도 ${Math.round(s)}</span>` : ''}
        <div class="muted small">${esc((x.competencies || []).join(' · ') || x.period || '')}</div>
        <button class="btn ghost" data-insert-exp="${x.id}">답변에 STAR 뼈대 넣기</button>
      </div>`).join('') + (top.length ? '' : '<p class="muted small">공고 역량과 겹치는 경험이 아직 없습니다.</p>');
}
$('#expSuggest').addEventListener('click', (e) => {
  if (e.target.matches('[data-goto-bank]')) { e.preventDefault(); goto('bank'); return; }
  const id = e.target.dataset.insertExp; if (!id) return;
  const x = state.experiences.find((v) => v.id === id); const q = getQ(); if (!x || !q) return;
  const block = `[경험: ${x.title}]\n(상황) ${x.s || ''}\n(과제) ${x.t || ''}\n(행동) ${x.a || ''}\n(결과) ${x.r || ''}\n`;
  const ta = $('#qAnswer'); const pos = ta.selectionStart ?? q.answer.length;
  q.answer = q.answer.slice(0, pos) + (pos && q.answer[pos - 1] !== '\n' ? '\n' : '') + block + q.answer.slice(pos);
  save(); renderWriter(); toast('뼈대를 넣었습니다. 문장으로 다듬어 주세요.');
});

// ---------- 첨삭 ----------
function feedbackHtml(f) {
  const ul = (arr) => `<ul>${(arr || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  return `<div class="fb">
    <div class="score"><b>${esc(f.score)}</b><span class="muted">/ 100 · ${f.engine === 'ai' ? 'AI 첨삭' : '기본 점검'}</span></div>
    ${f.warning ? `<p class="msg warn">${esc(f.warning)}</p>` : ''}
    <p>${esc(f.one_line)}</p>
    <h4>👍 잘된 점</h4>${ul(f.strengths)}
    <h4>✏️ 고칠 점</h4>${ul(f.improvements)}
    ${f.competency_coverage?.length ? `<h4>역량 반영도</h4><ul>${f.competency_coverage.map((c) => `<li>${c.covered ? '✅' : '⬜'} <b>${esc(c.name)}</b> — ${esc(c.comment)}</li>`).join('')}</ul>` : ''}
    ${f.revised_example ? `<h4>수정 예시 (참고용)</h4><div class="revised">${esc(f.revised_example)}</div>` : ''}
  </div>`;
}
$('#feedbackBtn').addEventListener('click', async () => {
  const q = getQ(); if (!q) return;
  const btn = $('#feedbackBtn'); busy(btn, true, '첨삭 중');
  try {
    q.feedback = await api('/api/feedback', { question: q.title, limit: q.limit, answer: q.answer, analysis: cur().analysis });
    snapshot(q, `첨삭 ${q.feedback.score}점`);
    $('#feedbackView').innerHTML = feedbackHtml(q.feedback); renderVersions(); save();
  } catch (e) { toast(e.message); }
  finally { busy(btn, false); }
});

// ---------- 내보내기 ----------
function fullText() {
  const a = cur();
  return [`[${a.company || ''} ${a.position || ''}] 자기소개서`, '',
    ...a.questions.map((q, i) => `${i + 1}. ${q.title}${q.limit ? ` (${q.answer.length}/${q.limit}자)` : ''}\n\n${q.answer}\n`)].join('\n');
}
$('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([fullText()], { type: 'text/plain;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `자소서_${cur().company || '지원서'}_${new Date().toISOString().slice(0, 10)}.txt`;
  link.click(); URL.revokeObjectURL(link.href);
});
$('#copyAllBtn').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(fullText()); toast('전체 자소서를 복사했습니다.'); } catch { toast('복사에 실패했습니다.'); }
});

// ================= STEP 4: 면접 대비 =================
function renderInterview() {
  const iv = cur().interview;
  $('#interviewMsg').className = 'msg warn';
  $('#interviewMsg').textContent = !cur().analysis ? '먼저 1단계에서 공고를 분석해 주세요.' : (iv?.warning || '');
  if (!iv) { $('#interviewList').innerHTML = ''; $('#interviewFilter').innerHTML = ''; return; }
  const cats = ['전체', ...new Set(iv.questions.map((q) => q.category))];
  if (!cats.includes(interviewFilter)) interviewFilter = '전체';
  $('#interviewFilter').innerHTML = cats.map((c) => `<button class="chip toggle ${c === interviewFilter ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}${c === '전체' ? '' : ` ${iv.questions.filter((q) => q.category === c).length}`}</button>`).join('')
    + `<span class="badge ${iv.engine}">${iv.engine === 'ai' ? 'AI 생성' : '기본 생성'} · ${fmtTime(iv.at)}</span>`;
  $('#interviewList').innerHTML = iv.questions.map((q, i) => (interviewFilter === '전체' || q.category === interviewFilter) ? `
    <div class="iq">
      <div class="iq-head"><span class="cat ${esc(q.category.split(' ')[0])}">${esc(q.category)}</span><strong>Q${i + 1}. ${esc(q.question)}</strong></div>
      <div class="meta"><b>질문 의도</b> ${esc(q.intent)}</div>
      <div class="meta"><b>답변 팁</b> ${esc(q.tip)}</div>
      <textarea data-note="${i}" placeholder="내 답변을 미리 정리해 보세요 (자동 저장)">${esc(q.note || '')}</textarea>
    </div>` : '').join('');
}
$('#interviewFilter').addEventListener('click', (e) => { const c = e.target.dataset.cat; if (c) { interviewFilter = c; renderInterview(); } });
$('#interviewList').addEventListener('input', (e) => {
  const i = e.target.dataset.note; if (i == null) return;
  cur().interview.questions[Number(i)].note = e.target.value; save();
});
$('#interviewBtn').addEventListener('click', async () => {
  const a = cur();
  if (!a.analysis) return goto('posting');
  const prev = a.interview;
  if (prev?.questions.some((q) => q.note) && !confirm('새로 생성하면 기존 질문과 답변 메모가 바뀝니다. 계속할까요?')) return;
  const btn = $('#interviewBtn'); busy(btn, true, meta.ai ? 'AI가 질문을 만드는 중 (최대 1분)' : '생성 중');
  try {
    const d = await api('/api/interview', { analysis: a.analysis, questions: a.questions.map((q) => ({ title: q.title, answer: q.answer })) });
    a.interview = { ...d, at: Date.now() }; save(); renderInterview();
  } catch (e) { $('#interviewMsg').className = 'msg'; $('#interviewMsg').textContent = e.message; }
  finally { busy(btn, false); }
});

// ================= 경험 은행 =================
const EXP_FIELDS = [['#eTitle', 'title'], ['#ePeriod', 'period'], ['#eRole', 'role'], ['#eS', 's'], ['#eT', 't'], ['#eA', 'a'], ['#eR', 'r']];
const getExp = () => state.experiences.find((x) => x.id === currentExp);
function renderBank() {
  if (!getExp()) currentExp = state.experiences[0]?.id || null;
  $('#expList').innerHTML = state.experiences.map((x) => `
    <li data-id="${x.id}" class="${x.id === currentExp ? 'active' : ''}">${esc(x.title || '(제목 없음)')}<small>${esc(x.period || '')}${x.competencies?.length ? ' · ' + esc(x.competencies.slice(0, 2).join(', ')) : ''}</small></li>`).join('')
    || '<li class="muted">아직 경험이 없습니다.</li>';
  const x = getExp();
  $('#expEmpty').hidden = !!x; $('#expForm').hidden = !x;
  if (!x) return;
  for (const [sel, key] of EXP_FIELDS) $(sel).value = x[key] || '';
  $('#eComps').innerHTML = meta.competencies.map((c) => `<button type="button" class="chip toggle ${(x.competencies || []).includes(c) ? 'on' : ''}" data-comp="${esc(c)}">${esc(c)}</button>`).join('');
}
$('#expList').addEventListener('click', (e) => { const li = e.target.closest('li[data-id]'); if (li) { currentExp = li.dataset.id; renderBank(); } });
$('#addExpBtn').addEventListener('click', () => {
  const x = { id: uid(), title: '', period: '', role: '', s: '', t: '', a: '', r: '', competencies: [], updatedAt: Date.now() };
  state.experiences.unshift(x); currentExp = x.id; save('experiences', x.id); renderBank(); $('#eTitle').focus();
});
for (const [sel, key] of EXP_FIELDS) {
  $(sel).addEventListener('input', (e) => {
    const x = getExp(); x[key] = e.target.value; x.updatedAt = Date.now(); save('experiences', x.id);
    if (key === 'title' || key === 'period') renderBankListOnly();
  });
}
function renderBankListOnly() {
  const x = getExp(); const li = $(`#expList li[data-id="${x.id}"]`);
  if (li) li.innerHTML = `${esc(x.title || '(제목 없음)')}<small>${esc(x.period || '')}</small>`;
}
$('#eComps').addEventListener('click', (e) => {
  const c = e.target.dataset.comp; if (!c) return;
  const x = getExp(); x.competencies ||= [];
  x.competencies = x.competencies.includes(c) ? x.competencies.filter((v) => v !== c) : [...x.competencies, c];
  e.target.classList.toggle('on'); save('experiences', x.id);
});
$('#deleteExpBtn').addEventListener('click', () => {
  const x = getExp(); if (!x || !confirm('이 경험을 삭제할까요?')) return;
  state.experiences = state.experiences.filter((v) => v.id !== x.id); save('experiences', x.id); currentExp = null; renderBank();
});

// ================= 시작 =================
function renderAll() {
  renderAppSelect(); renderPosting(); renderAnalysis(); renderWriter();
  if ($('#step-interview').classList.contains('active')) renderInterview();
  if ($('#step-bank').classList.contains('active')) renderBank();
}

(async function start() {
  try { meta = await get('/api/status'); } catch { $('#engineBadge').textContent = '서버 연결 실패'; }
  const b = $('#engineBadge'); b.className = `badge ${meta.ai ? 'ai' : 'local'}`;
  b.textContent = meta.ai ? 'AI 분석 사용 가능' : '기본 분석 모드';
  b.title = meta.ai ? `모델: ${meta.model}` : '서버에 ANTHROPIC_API_KEY를 설정하면 AI 분석/첨삭/면접 질문이 켜집니다.';
  user = meta.user || null;
  if (user) {
    try { await loadFromServer(); return; } catch { user = null; }
  }
  state = loadLocal() || { apps: [], currentId: null, experiences: [] };
  ensureApp(); renderAccount(); renderAll();
})();
