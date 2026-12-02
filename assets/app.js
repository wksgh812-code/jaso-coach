// 자소서 코치 — 정적 웹사이트 (서버 없음). 데이터는 이 브라우저에만, AI 는 본인 키로 브라우저에서 직접 호출
import * as ai from './ai.js';
import * as store from './store.js';
import { fileToTiles, MAX_TILES } from './tiles.js';
import { analyzeLocally, COMPETENCY_DICT } from './engine/analyzer.js';
import { feedbackLocally } from './engine/feedback.js';
import { interviewLocally } from './engine/interview.js';
import { SOURCE_TYPES, typeName, normCompany, analyzeCompanyLocally } from './engine/company.js';
import { extractPdfText } from './pdf.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 20);
const IMP_LABEL = { high: '중요도 높음', medium: '중요도 보통', low: '참고' };
const MAX_VERSIONS = 30;
const PRESETS = [
  ['지원 동기', 1000], ['입사 후 포부', 1000], ['성장 과정', 1000], ['직무 역량·경험', 1500],
  ['협업·갈등 해결 경험', 1000], ['도전·실패 경험', 1000], ['성격의 장단점', 700],
];
const fmtTime = (t) => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ================= 상태 =================
let state = { apps: [], currentId: null, experiences: [], companies: [] };
const COMPETENCIES = COMPETENCY_DICT.map((c) => c.name);
let currentQ = null;
let currentExp = null;
let fetchedImages = [];     // URL 불러오기에서 찾은 공고 이미지
let interviewFilter = '전체';

function newApp() {
  return { id: uid(), company: '', position: '', postingUrl: '', postingText: '', analysis: null, interview: null,
    questions: [{ id: uid(), title: '지원 동기와 입사 후 포부를 작성해 주세요.', limit: 1000, answer: '', versions: [] }], updatedAt: Date.now() };
}
const cur = () => state.apps.find((a) => a.id === state.currentId) || state.apps[0];

function ensureApp() {
  state.companies ||= [];
  if (!state.apps.length) state.apps.push(newApp());
  if (!state.apps.find((a) => a.id === state.currentId)) state.currentId = state.apps[0].id;
}

// ================= 저장 (이 브라우저) =================
let saveTimer;
function setSaveState(text) { for (const el of [$('#saveState'), $('#expSaveState')]) if (el) el.textContent = text; }
function save(kind = 'apps', id = state.currentId) {
  if (kind === 'apps') { const a = state.apps.find((x) => x.id === id); if (a) a.updatedAt = Date.now(); }
  clearTimeout(saveTimer);
  setSaveState('저장 중…');
  saveTimer = setTimeout(() => { saveTimer = null; flush(); }, 300);
}
// 저장은 IndexedDB 에 비동기로 한다. 저장이 끝나기 전에 바뀐 내용이 있으면 끝난 뒤 한 번 더 저장한다.
let unsaved = false, saving = null;
function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  unsaved = true;
  if (saving) return saving;
  saving = (async () => {
    while (unsaved) {
      unsaved = false;
      try { await store.saveProfile(state); setSaveState('저장됨 · 이 브라우저'); }
      catch (e) { console.error(e); setSaveState('저장 실패 — 백업 파일을 받아 두세요'); toast('저장하지 못했습니다: ' + (e?.message || e)); break; }
    }
    saving = null;
  })();
  return saving;
}
// 탭을 닫거나 새로고침할 때: 비동기 저장이 끝나지 못할 수 있으니 작은 사본을 동기로 남겨 둔다(다음에 열 때 반영)
function flushOnHide() {
  if (!(unsaved || saving || saveTimer)) return;   // 저장할 것이 없으면 아무것도 하지 않는다
  store.savePendingSync(state);
  flush();
}
window.addEventListener('pagehide', flushOnHide);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushOnHide(); });

// ================= 공통 =================
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600);
}
// AI 를 쓸 수 있으면 AI 로, 아니면(또는 실패하면) 기본 엔진으로
async function withFallback(aiFn, localFn, label) {
  if (!ai.hasKey()) return localFn();
  try { return await aiFn(); }
  catch (e) { console.error(e); return { ...localFn(), warning: `${label} 실패: ${ai.errorMessage(e)} — 기본 결과를 보여드립니다.` }; }
}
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
  if (step === 'company') renderCompany();
  if (step === 'bank') renderBank();
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('.step').forEach((b) => b.addEventListener('click', () => goto(b.dataset.step)));
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => goto(b.dataset.goto)));

// ================= AI 설정 · 백업 =================
function renderAiBtn() {
  const b = $('#aiBtn');
  b.textContent = ai.hasKey() ? `AI 설정 · ${ai.getModel().short}` : 'AI 설정';
  b.classList.toggle('primary', !ai.hasKey());
  b.title = ai.hasKey() ? 'AI 분석·첨삭 사용 중' : '키가 없으면 기본 분석으로 동작합니다';
}
$('#aiBtn').addEventListener('click', () => ai.openSettings(renderAiBtn));

const counts = () => `지원서 ${state.apps.length}개, 경험 ${state.experiences.length}개, 기업 자료 ${state.companies.reduce((n, c) => n + (c.sources?.length || 0), 0)}개`;
async function renderStorage() {
  const info = await store.storageInfo();
  const where = info.backend === 'idb' ? '브라우저 저장소(IndexedDB)' : '브라우저 기본 저장소(localStorage, 약 5MB)';
  // 브라우저의 사용량 추정치는 늦게 갱신되므로, 저장한 글자 수를 직접 센다
  let chars = JSON.stringify(state).length;
  for (const t of textCache.values()) chars += t.length;
  const size = `저장한 데이터 약 ${chars.toLocaleString()}자${info.quota ? ` · 쓸 수 있는 공간 약 ${store.formatBytes(info.quota)}` : ''}`;
  $('#storageInfo').innerHTML = `${esc(where)} · ${esc(size)}<br>영구 저장: <b>${info.persisted ? '켜짐 — 디스크가 부족해도 브라우저가 자동으로 지우지 않습니다' : '꺼짐'}</b>`;
  $('#persistBtn').hidden = info.persisted || !navigator.storage?.persist;
  // 기업 분석 화면의 작은 안내
  const note = $('#storageNote');
  if (note) { note.textContent = `${size} · 영구 저장 ${info.persisted ? '켜짐' : '꺼짐'}`; note.className = info.backend === 'local' ? 'msg warn' : 'muted small'; }
  return info;
}
$('#backupBtn').addEventListener('click', () => {
  $('#backupMsg').textContent = `현재 ${counts()}`;
  renderStorage();
  $('#backupDialog').showModal();
});
$('#backupClose').addEventListener('click', () => $('#backupDialog').close());
$('#persistBtn').addEventListener('click', async () => {
  const ok = await store.requestPersist();
  await renderStorage();
  toast(ok ? '영구 저장이 켜졌습니다.' : '브라우저가 아직 허용하지 않았습니다. 사이트를 자주 쓰거나 홈 화면에 추가하면 허용되는 경우가 많습니다.');
});
$('#backupSave').addEventListener('click', async () => {
  await flush();
  store.downloadFile(`jaso-coach-backup-${new Date().toISOString().slice(0, 10)}.json`, store.exportJSON(state, textCache));
});
$('#backupFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const next = store.importJSON(await f.text());
    const n = next.state;
    if (!confirm(`백업 파일(지원서 ${n.apps.length}개, 경험 ${n.experiences.length}개, 기업 자료 ${next.texts.size}개)로 현재 데이터를 바꿀까요?`)) return;
    await store.replaceAll(n, next.texts);
    state = n; textCache = next.texts; ensureApp(); currentQ = null; currentExp = null; renderAll();
    $('#backupMsg').textContent = `복원했습니다: ${counts()}`;
    renderStorage();
  } catch (err) { $('#backupMsg').textContent = '복원하지 못했습니다. ' + err.message; }
});

// ================= 지원서 선택 =================
function renderAppSelect() {
  const sel = $('#appSelect');
  sel.innerHTML = [...state.apps].sort((a, b) => b.updatedAt - a.updatedAt)
    .map((a) => `<option value="${a.id}">${esc([a.company, a.position].filter(Boolean).join(' · ') || '새 지원서')}</option>`).join('');
  sel.value = state.currentId;
}
$('#appSelect').addEventListener('change', (e) => { state.currentId = e.target.value; currentQ = null; fetchedImages = []; renderAll(); save(); });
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
  if (!/^https?:\/\//.test(url)) return toast('http:// 또는 https:// 로 시작하는 URL을 입력하세요.');
  if (!ai.hasKey()) return postingMsg('URL 불러오기는 AI가 페이지를 대신 읽어 오는 방식이라 "AI 설정"에서 키를 입력해야 합니다. 키가 없으면 공고 내용을 복사해 붙여넣어 주세요.', true);
  busy(btn, true, 'AI가 페이지를 읽는 중 (최대 1분)');
  try {
    const d = await ai.fetchPosting(url);
    fetchedImages = d.images;
    renderOcrUrlBtn();
    if (d.text) { setPostingText(d.text); postingMsg(''); toast('공고 본문을 불러왔습니다. 빠진 내용이 없는지 확인해 주세요.'); }
    else postingMsg(`본문이 이미지로 되어 있습니다. 이미지를 저장해 '이미지 공고 업로드'로 올리거나, 아래 버튼으로 읽어 보세요.`, true);
  } catch (e) { postingMsg(ai.errorMessage(e)); }
  finally { busy(btn, false); }
});

async function runOcr(getTiles, btn) {
  if (!ai.hasKey()) return postingMsg('이미지 글자 읽기는 "AI 설정"에서 Claude API 키를 입력해야 쓸 수 있습니다.');
  busy(btn, true, 'AI가 이미지를 읽는 중');
  try {
    const tiles = (await getTiles()).slice(0, MAX_TILES);
    if (!tiles.length) throw new Error('읽을 이미지가 없습니다.');
    const text = await ai.ocr(tiles);
    const prev = cur().postingText.trim();
    setPostingText(prev ? `${prev}\n\n${text}` : text);
    postingMsg('');
    toast('이미지의 글자를 본문에 추가했습니다. 오탈자가 없는지 확인해 주세요.');
  } catch (e) { postingMsg(ai.errorMessage(e)); }
  finally { busy(btn, false); }
}
// URL 에서 찾은 이미지: 브라우저가 직접 받을 수 있는 경우만(CORS 허용) 가능
$('#ocrUrlBtn').addEventListener('click', () => runOcr(async () => {
  const out = [];
  for (const u of fetchedImages.slice(0, 5)) {
    try { const r = await fetch(u); if (r.ok) out.push(...(await fileToTiles(await r.blob()))); } catch { /* 다른 사이트가 막은 이미지 */ }
  }
  if (!out.length) throw new Error('이 사이트는 이미지를 직접 가져오는 것을 막고 있습니다. 공고 이미지를 저장한 뒤 "이미지 공고 업로드"로 올려 주세요.');
  return out;
}, $('#ocrUrlBtn')));
$('#imageInput').addEventListener('change', (e) => {
  const files = [...e.target.files].slice(0, 5);
  e.target.value = '';
  if (!files.length) return;
  if (files.some((f) => f.size > 20 * 1024 * 1024)) return postingMsg('이미지는 한 장에 20MB 이하만 올릴 수 있습니다.');
  runOcr(async () => (await Promise.all(files.map(fileToTiles))).flat(), $('.file-btn'));
});

$('#analyzeBtn').addEventListener('click', async () => {
  const a = cur(); const btn = $('#analyzeBtn');
  const text = a.postingText.trim();
  if (text.length < 30) return postingMsg('채용공고 내용을 30자 이상 입력해 주세요.');
  const useAi = ai.hasKey() && !$('#forceLocal').checked;
  busy(btn, true, useAi ? 'AI가 공고를 읽는 중 (최대 1분)' : '분석 중');
  postingMsg('');
  const args = { postingText: text.slice(0, 30000), company: a.company, position: a.position };
  try {
    a.analysis = useAi
      ? await withFallback(() => ai.analyze(args), () => analyzeLocally(args), 'AI 분석')
      : analyzeLocally(args);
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

// 기업 심층 분석(3단계) 요약: 인재상·핵심가치 + 기업이 자주 쓰는 말(이 문항에 썼는지 표시)
function companyNeeds(isOpen) {
  const c = getCompany(); const an = c?.analysis;
  if (!an) return `<p class="muted small nd-more">기업 분석을 하면 인재상과 기업이 자주 쓰는 말도 여기에 표시됩니다. <button class="link-btn" data-goto="company">기업 분석 ›</button></p>`;
  const values = an.ai?.core_values?.length ? an.ai.core_values.map((v) => `<li><b>${esc(v.value)}</b> ${esc(v.meaning)}</li>`)
    : an.local.values.map((v) => `<li>${esc(v.text)}</li>`);
  const terms = companyTerms();
  return `
    <details class="sub co" data-key="cterms" ${isOpen('cterms', true)}><summary><span class="nm">🏢 기업이 자주 쓰는 말</span><span class="muted small">${terms.length}</span></summary>
      <div class="nd-body"><div class="chips">${terms.map((t) => `<span class="chip term" data-term="${esc(t.term)}" title="${esc(t.tip)}">${esc(t.term)}</span>`).join('')}</div>
      <p class="muted small" style="margin:6px 0 0">초록색은 이 문항에 이미 쓴 말입니다. 마우스를 올리면 뜻과 활용 팁이 보입니다.</p></div></details>
    ${values.length ? `<details class="sub co" data-key="cvalues" ${isOpen('cvalues', false)}><summary><span class="nm">🏢 인재상·핵심가치</span><span class="muted small">${values.length}</span></summary>
      <div class="nd-body"><ul>${values.join('')}</ul></div></details>` : ''}`;
}

// 2단계 분석 결과를 작성 화면 왼쪽(문항 아래)에 요약해서 보여 준다
function renderNeeds() {
  const an = cur().analysis;
  const el = $('#needsView');
  if (!an) {
    el.innerHTML = '<p class="muted small">공고를 분석하면 이 공고가 요구하는 역량이 여기에 정리됩니다. <button class="link-btn" data-goto="posting">공고 입력하기 ›</button></p>' + companyNeeds(() => '');
    return;
  }
  const open = new Set([...el.querySelectorAll('details[open]')].map((d) => d.dataset.key));
  const first = !el.dataset.rendered || el.dataset.for !== cur().id;
  const isOpen = (key, dflt) => (first ? dflt : open.has(key)) ? 'open' : '';
  const sub = (key, title, items, tag = 'ul') => items?.length
    ? `<details class="sub" data-key="${key}" ${isOpen(key, false)}><summary><span class="nm">${title}</span><span class="muted small">${items.length}</span></summary>
        <div class="nd-body"><${tag}>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}></div></details>` : '';
  el.innerHTML = `
    ${an.summary ? `<p class="lead-sm">${esc(an.summary)}</p>` : ''}
    ${(an.competencies || []).map((c, i) => `
      <details class="${esc(c.importance)}" data-key="c${i}" data-need="${i}" ${isOpen('c' + i, i === 0)}>
        <summary><span class="tick" aria-hidden="true">✓</span><span class="nm">${i + 1}. ${esc(c.name)}</span><span class="imp ${esc(c.importance)}">${IMP_LABEL[c.importance] || ''}</span></summary>
        <div class="nd-body">
          ${c.evidence ? `<div class="evidence">“${esc(c.evidence)}”</div>` : ''}
          ${c.keywords?.length ? `<div class="chips">${c.keywords.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</div>` : ''}
          ${c.how_to_show ? `<p class="how">💡 ${esc(c.how_to_show)}</p>` : ''}
        </div>
      </details>`).join('') || '<p class="muted small">감지된 역량이 없습니다.</p>'}
    ${sub('req', '자격 요건', an.requirements)}
    ${sub('pref', '우대 사항', an.preferred)}
    ${sub('tips', '맞춤 작성 전략', an.writing_tips, 'ol')}
    ${companyNeeds(isOpen)}`;
  el.dataset.rendered = '1'; el.dataset.for = cur().id;
}
$('#needsView').addEventListener('click', (e) => { const g = e.target.closest('[data-goto]'); if (g) goto(g.dataset.goto); });

function renderWriter() {
  renderQuestionList();
  renderNeeds();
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
  document.querySelectorAll('#needsView .term').forEach((el) => el.classList.toggle('used', has(t, el.dataset.term)));
  renderCoverage(t);
}

function renderCoverage(currentText) {
  const an = cur().analysis;
  if (!an) {
    $('#coverageList').innerHTML = '<li class="muted">공고를 먼저 분석하면 역량 체크리스트가 표시됩니다.</li>';
    $('#keywordUse').innerHTML = ''; return;
  }
  const all = cur().questions.map((q) => q.answer).join('\n');
  $('#coverageList').innerHTML = (an.competencies || []).map((c, i) => {
    const words = [...new Set([c.name.split('/')[0].trim(), ...(c.keywords || [])])];
    const here = words.filter((w) => has(currentText, w));
    const need = $(`#needsView [data-need="${i}"]`);
    if (need) { need.classList.toggle('on', here.length > 0); need.title = here.length ? `이 문항에 드러남: ${here.join(', ')}` : '이 문항에서 아직 드러나지 않음'; }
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
function expText(x) { return [x.title, x.role, x.s, x.t, x.a, x.r, ...(x.competencies || []), ...(x.tags || [])].join(' '); }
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
    if (q.answer.trim().length < 20) throw new Error('답변을 20자 이상 작성한 뒤 첨삭을 요청해 주세요.');
    const args = { question: q.title, limit: q.limit, answer: q.answer.slice(0, 10000), analysis: cur().analysis, companyBrief: companyBrief() };
    q.feedback = await withFallback(() => ai.feedback(args), () => feedbackLocally(args), 'AI 첨삭');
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
  const btn = $('#interviewBtn'); busy(btn, true, ai.hasKey() ? 'AI가 질문을 만드는 중 (최대 1분)' : '생성 중');
  try {
    const args = { analysis: a.analysis, questions: a.questions.slice(0, 10).map((q) => ({ title: q.title, answer: q.answer })), companyBrief: companyBrief() };
    const d = await withFallback(() => ai.interview(args), () => interviewLocally(args), 'AI 질문 생성');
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
  $('#eComps').innerHTML = [...new Set([...COMPETENCIES, ...(x.competencies || [])])].map((c) => `<button type="button" class="chip toggle ${(x.competencies || []).includes(c) ? 'on' : ''}" data-comp="${esc(c)}">${esc(c)}</button>`).join('');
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
$('#importEsgBtn').addEventListener('click', async () => {
  const list = await store.esgExperiences(state.experiences);
  if (!list.length) return toast('가져올 경험이 없습니다. ESG 커리어 맵의 "경험 키워드"에 정리한 경험을 가져옵니다(이미 가져온 것·예시 제외).');
  if (!confirm(`ESG 커리어 맵에 정리한 경험 ${list.length}개를 경험 은행으로 가져올까요?`)) return;
  state.experiences.unshift(...list); currentExp = list[0].id; save('experiences'); renderBank();
  toast(`경험 ${list.length}개를 가져왔습니다.`);
});
$('#deleteExpBtn').addEventListener('click', () => {
  const x = getExp(); if (!x || !confirm('이 경험을 삭제할까요?')) return;
  state.experiences = state.experiences.filter((v) => v.id !== x.id); save('experiences', x.id); currentExp = null; renderBank();
});

// ================= 기업 심층 분석 =================
const MAX_SRC_CHARS = 1_000_000;   // 자료 하나당 상한 (IndexedDB 라 넉넉함. 책 한 권 분량)
let textCache = new Map();         // 자료 id → 본문 (IndexedDB 에서 불러와 메모리에 둔다)
const srcText = (s) => textCache.get(s.id) || '';
const typeColor = (id) => SOURCE_TYPES.find((t) => t.id === id)?.color || '#64748b';
const typeBadge = (id) => `<span class="src-badge" style="--c:${typeColor(id)}">${esc(typeName(id))}</span>`;
let srcMode = 'text';

/** 현재 지원서의 기업명에 연결된 기업 자료 (create 이면 없을 때 만든다) */
function getCompany(create = false) {
  const name = (cur().company || '').trim();
  const key = normCompany(name);
  if (!key) return null;
  let c = state.companies.find((x) => x.key === key);
  if (!c && create) {
    c = { id: uid(), key, name, sources: [], includePosting: true, analysis: null, updatedAt: Date.now() };
    state.companies.push(c);
  }
  return c || null;
}
/** 분석에 넣을 자료: 직접 추가한 자료 + (선택) 이 지원서의 채용공고 */
function companySources(c) {
  const list = (c?.sources || []).filter((s) => s.include !== false && srcText(s).trim()).map((s) => ({ ...s, text: srcText(s) }));
  if ((c?.includePosting ?? true) && cur().postingText.trim()) list.unshift({ id: 'posting', type: 'posting', title: '이 지원서의 채용공고', text: cur().postingText });
  return list;
}
function srcMsg(text, warn = false) { $('#srcMsg').className = warn ? 'msg warn' : 'msg'; $('#srcMsg').textContent = text || ''; }

let persistAsked = false;
async function addSource({ type, title, text, url = '' }) {
  if (!(cur().company || '').trim()) { srcMsg('먼저 기업명을 입력해 주세요.'); $('#cCompany').focus(); return false; }
  const clean = String(text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length < 20) { srcMsg('자료 내용이 너무 짧습니다 (20자 이상).'); return false; }
  const c = getCompany(true);
  const cut = clean.length > MAX_SRC_CHARS;
  const body = clean.slice(0, MAX_SRC_CHARS);
  const id = uid();
  const titleBox = $('#srcTitle'); const typedTitle = titleBox.value;
  titleBox.value = '';   // 저장이 끝나기 전에 다음 자료를 입력해도 지워지지 않도록 바로 비운다
  try { await store.putText(id, body); }   // 본문을 먼저 디스크에 쓴 뒤 목록에 넣는다
  catch (e) {
    console.error(e);
    if (!titleBox.value) titleBox.value = typedTitle;
    srcMsg('저장 공간이 부족해 자료를 저장하지 못했습니다. 오래된 자료를 지우거나 백업 후 정리해 주세요.'); return false;
  }
  textCache.set(id, body);
  c.sources.push({ id, type, title: title || `${typeName(type)} ${c.sources.filter((s) => s.type === type).length + 1}`, url, chars: body.length, addedAt: Date.now(), include: true });
  c.updatedAt = Date.now();
  await flush();
  // 큰 자료를 넣기 시작하면 브라우저에 '영구 저장'을 한 번 요청 (사용자 동작 직후라 허용되기 쉽다)
  if (!persistAsked) { persistAsked = true; store.requestPersist().then(() => renderStorage()); }
  srcMsg(cut ? `자료가 길어서 앞부분 ${MAX_SRC_CHARS.toLocaleString()}자만 저장했습니다.` : '', cut);
  toast(`${typeName(type)} 자료를 추가했습니다.`);
  renderCompany();
  return true;
}

function renderSources() {
  const c = getCompany();
  $('#cCompany').value = cur().company || '';
  $('#cIncludePosting').checked = c?.includePosting ?? true;
  const items = [];
  if ((c?.includePosting ?? true) && cur().postingText.trim()) items.push(`<li class="src virtual">${typeBadge('posting')}<span class="src-title">이 지원서의 채용공고</span><span class="muted small">${cur().postingText.length.toLocaleString()}자 · 자동</span></li>`);
  for (const s of c?.sources || []) {
    items.push(`<li class="src ${s.include === false ? 'off' : ''}" data-src="${s.id}">
      ${typeBadge(s.type)}<span class="src-title" title="${esc(s.url || s.title)}">${esc(s.title)}</span>
      <span class="muted small">${(s.chars ?? srcText(s).length).toLocaleString()}자</span>
      <span class="src-actions">
        <label class="inline small" title="분석에 포함"><input type="checkbox" data-src-inc ${s.include === false ? '' : 'checked'} /> 포함</label>
        <button class="link-btn" data-src-view>보기</button>
        <button class="link-btn danger" data-src-del>삭제</button>
      </span>
      <pre class="src-preview" hidden>${esc(srcText(s).slice(0, 1500))}${srcText(s).length > 1500 ? '\n…' : ''}</pre>
    </li>`);
  }
  $('#sourceList').innerHTML = items.join('') || '<li class="muted small">아직 자료가 없습니다. 아래에서 취업 후기, IR 자료, 홈페이지 인재상 등을 추가하세요.</li>';
  renderStorage();
}

$('#srcType').innerHTML = SOURCE_TYPES.filter((t) => !['esg', 'web'].includes(t.id)).map((t) => `<option value="${t.id}">${t.name}</option>`).join('');
$('#srcType').value = 'review';
$('#cCompany').addEventListener('input', (e) => {
  cur().company = e.target.value; $('#company').value = e.target.value; renderAppSelect(); save();
  clearTimeout(e.target._t); e.target._t = setTimeout(renderCompany, 300);
});
$('#cIncludePosting').addEventListener('change', (e) => { const c = getCompany(true); if (c) { c.includePosting = e.target.checked; save(); renderSources(); } });
document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
  srcMode = b.dataset.mode;
  document.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.seg-pane').forEach((p) => { p.hidden = p.dataset.pane !== srcMode; });
  if (srcMode === 'pdf' && $('#srcType').value === 'review') $('#srcType').value = 'ir';   // PDF 는 대개 IR·사업보고서
  srcMsg('');
}));
$('#sourceList').addEventListener('click', (e) => {
  const li = e.target.closest('[data-src]'); if (!li) return;
  const c = getCompany(); const s = c?.sources.find((x) => x.id === li.dataset.src); if (!s) return;
  if (e.target.matches('[data-src-view]')) { const pre = li.querySelector('.src-preview'); pre.hidden = !pre.hidden; e.target.textContent = pre.hidden ? '보기' : '접기'; }
  if (e.target.matches('[data-src-del]') && confirm(`'${s.title}' 자료를 삭제할까요?`)) {
    c.sources = c.sources.filter((x) => x !== s); save(); renderSources();
    store.deleteText(s.id).then(() => textCache.delete(s.id)).catch(console.error);
  }
});
$('#sourceList').addEventListener('change', (e) => {
  if (!e.target.matches('[data-src-inc]')) return;
  const li = e.target.closest('[data-src]'); const s = getCompany()?.sources.find((x) => x.id === li.dataset.src);
  if (s) { s.include = e.target.checked; li.classList.toggle('off', !s.include); save(); }
});

$('#srcAddText').addEventListener('click', async () => {
  const box = $('#srcText'); const text = box.value;
  if (String(text).trim().length >= 20) box.value = '';   // 누르는 즉시 비운다 (저장 중 다음 자료 입력 가능)
  if (!(await addSource({ type: $('#srcType').value, title: $('#srcTitle').value.trim(), text })) && !box.value) box.value = text;
});
$('#srcPdf').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (f.size > 60 * 1024 * 1024) return srcMsg('PDF는 60MB 이하만 읽을 수 있습니다.');
  const label = $('#srcPdf').parentElement; const old = label.firstChild.textContent;
  label.firstChild.textContent = '📄 PDF 읽는 중…';
  try {
    const from = Number($('#pdfFrom').value) || 1, to = Number($('#pdfTo').value) || Infinity;
    const r = await extractPdfText(f, { from, to, onProgress: (i, n) => { label.firstChild.textContent = `📄 PDF 읽는 중… ${i}/${n}쪽`; } });
    if (r.text.replace(/\s/g, '').length < 50) {
      srcMsg('글자를 거의 찾지 못했습니다. 스캔본(이미지) PDF라면 쪽을 캡처해 "이미지 (AI)"로 올려 주세요.', true);
    } else if (await addSource({ type: $('#srcType').value, title: $('#srcTitle').value.trim() || `${f.name.replace(/\.pdf$/i, '')} (${r.from}–${r.to}쪽 / 전체 ${r.pages}쪽)`, text: r.text })) {
      $('#pdfFrom').value = ''; $('#pdfTo').value = '';
    }
  } catch (err) { console.error(err); srcMsg('PDF를 읽지 못했습니다. 암호가 걸린 파일인지 확인해 주세요.'); }
  finally { label.firstChild.textContent = old; }
});
$('#srcAddUrl').addEventListener('click', async () => {
  const url = $('#srcUrl').value.trim();
  if (!/^https?:\/\//.test(url)) return srcMsg('http:// 또는 https:// 로 시작하는 주소를 입력하세요.');
  if (!ai.hasKey()) return srcMsg('URL 읽기는 "AI 설정"에서 키를 입력해야 쓸 수 있습니다. 키가 없으면 내용을 복사해 "텍스트"로 붙여넣어 주세요.', true);
  const btn = $('#srcAddUrl'); busy(btn, true, 'AI가 페이지를 읽는 중');
  try {
    const d = await ai.fetchPosting(url);
    if (!d.text) throw new Error('본문이 이미지로 되어 있습니다. 캡처해서 "이미지 (AI)"로 올려 주세요.');
    if (await addSource({ type: $('#srcType').value, title: $('#srcTitle').value.trim() || url.replace(/^https?:\/\//, '').slice(0, 50), text: d.text, url }) && $('#srcUrl').value.trim() === url) $('#srcUrl').value = '';
  } catch (err) { srcMsg(ai.errorMessage(err)); }
  finally { busy(btn, false); }
});
$('#srcImg').addEventListener('change', async (e) => {
  const files = [...e.target.files].slice(0, 5); e.target.value = '';
  if (!files.length) return;
  if (!ai.hasKey()) return srcMsg('이미지 글자 읽기는 "AI 설정"에서 키를 입력해야 쓸 수 있습니다.', true);
  const label = $('#srcImg').parentElement; const old = label.firstChild.textContent;
  label.firstChild.textContent = '🖼 AI가 이미지를 읽는 중…';
  try {
    const tiles = (await Promise.all(files.map(fileToTiles))).flat().slice(0, MAX_TILES);
    await addSource({ type: $('#srcType').value, title: $('#srcTitle').value.trim() || files[0].name, text: await ai.ocr(tiles) });
  } catch (err) { srcMsg(ai.errorMessage(err)); }
  finally { label.firstChild.textContent = old; }
});
$('#esgSrcBtn').addEventListener('click', async () => {
  const name = (cur().company || '').trim();
  if (!name) return srcMsg('먼저 기업명을 입력해 주세요.');
  if (getCompany()?.sources.some((s) => s.type === 'esg')) return srcMsg('이미 가져온 사회공헌 자료가 있습니다.', true);
  const btn = $('#esgSrcBtn'); busy(btn, true, '찾는 중');
  try {
    const r = await store.esgPrograms(name, normCompany);
    if (!r) srcMsg(`ESG 커리어 맵의 사회공헌백서 자료에 '${name}'이(가) 없습니다. 공식 기업명(예: 삼성전자, 한국전력공사)으로 입력했는지 확인해 주세요.`, true);
    else await addSource({ type: 'esg', title: `${r.org} 사회공헌 프로그램 ${r.count}건 (사회공헌백서)`, text: r.text });
  } catch (err) { srcMsg(`${err.message} ESG 커리어 맵이 같은 주소(wksgh812-code.github.io)에 배포되어 있어야 합니다.`); }
  finally { busy(btn, false); }
});
$('#webResearchBtn').addEventListener('click', async () => {
  const name = (cur().company || '').trim();
  if (!name) return srcMsg('먼저 기업명을 입력해 주세요.');
  if (!ai.hasKey()) return srcMsg('AI 웹 조사는 "AI 설정"에서 키를 입력해야 쓸 수 있습니다.', true);
  const btn = $('#webResearchBtn'); busy(btn, true, 'AI가 웹을 조사하는 중 (1~3분)');
  try {
    const text = await ai.webResearch({ company: name, position: cur().position });
    await addSource({ type: 'web', title: `AI 웹 조사 (${new Date().toLocaleDateString('ko-KR')})`, text });
  } catch (err) { srcMsg(ai.errorMessage(err)); }
  finally { busy(btn, false); }
});

$('#companyAnalyzeBtn').addEventListener('click', async () => {
  const name = (cur().company || '').trim();
  if (!name) { $('#companyMsg').textContent = '먼저 기업명을 입력해 주세요.'; return $('#cCompany').focus(); }
  const c = getCompany(true);
  const sources = companySources(c);
  if (!sources.length) { $('#companyMsg').textContent = '분석할 자료가 없습니다. 왼쪽에서 자료를 추가해 주세요.'; return; }
  const btn = $('#companyAnalyzeBtn');
  const useAi = ai.hasKey() && !$('#cForceLocal').checked;
  busy(btn, true, useAi ? 'AI가 자료를 읽는 중 (1~2분)' : '분석 중');
  $('#companyMsg').textContent = '';
  try {
    const local = analyzeCompanyLocally({ company: name, sources });
    let aiRes = null, warning = '';
    if (useAi) {
      try { aiRes = await ai.companyAnalyze({ company: name, position: cur().position, sources, typeName, words: local.words }); }
      catch (err) { console.error(err); warning = `AI 분석 실패: ${ai.errorMessage(err)} — 기본 분석 결과만 보여드립니다.`; }
    }
    c.analysis = { at: Date.now(), local, ai: aiRes, warning, sourceIds: sources.map((s) => s.id) };
    save(); renderCompanyResult();
  } finally { busy(btn, false); }
});

function bars(list, max) {
  return list.map((w) => `
    <div class="wbar"><span class="w">${esc(w.word)}</span>
      <span class="track">${Object.entries(w.types).map(([t, n]) => `<span class="seg" style="width:${(w.score / max) * (n / w.count) * 100}%;background:${typeColor(t)}" title="${esc(typeName(t))} ${n}회"></span>`).join('')}</span>
      <span class="n">${w.count}</span></div>`).join('');
}
function renderCompanyResult() {
  const c = getCompany();
  const box = $('#companyResult');
  $('#cTitle').textContent = c ? `${c.name} 심층 분석` : '기업 심층 분석';
  const an = c?.analysis;
  if (!an) { box.innerHTML = '<div class="card empty">자료를 모은 뒤 "분석하기"를 누르세요. 자료 종류가 다양할수록(공고 + 후기 + IR + 홈페이지) 정확해집니다.</div>'; return; }
  const { local, ai: A } = an;
  const words = local.words;
  const max = words.overall[0]?.score || 1;
  const legend = local.sourceSummary.map((s) => `<span class="legend"><i style="background:${typeColor(s.type)}"></i>${esc(typeName(s.type))} ${s.count}개 · ${s.chars.toLocaleString()}자</span>`).join('');
  const ul = (arr, f) => arr?.length ? `<ul>${arr.map(f).join('')}</ul>` : '<p class="muted small">자료에서 찾지 못했습니다.</p>';
  const stale = companySources(c).map((s) => s.id).join() !== (an.sourceIds || []).join();

  const compAi = A ? A.competencies.map((x, i) => `
    <div class="comp ${esc(x.importance)}">
      <div class="comp-head"><strong>${i + 1}. ${esc(x.name)}</strong><span class="imp ${esc(x.importance)}">${IMP_LABEL[x.importance] || ''}</span></div>
      <p class="how">${esc(x.why)}</p>
      ${x.evidence.map((e) => `<div class="evidence"><span class="src-tag">${esc(e.source)}</span> “${esc(e.quote)}”</div>`).join('')}
      <p class="how">💡 ${esc(x.how_to_show)}</p>
    </div>`).join('') : '';
  const types = local.matrix.types;
  const cellMax = Math.max(1, ...local.matrix.rows.flatMap((r) => Object.values(r.byType)));
  const matrix = local.matrix.rows.length ? `
    <div class="table-wrap"><table class="matrix">
      <thead><tr><th>역량</th>${types.map((t) => `<th><span class="dot" style="background:${typeColor(t)}"></span>${esc(typeName(t))}</th>`).join('')}<th>자료 수</th></tr></thead>
      <tbody>${local.matrix.rows.slice(0, 10).map((r) => `<tr><td title="${esc(r.how_to_show)}">${esc(r.name)}</td>${types.map((t) => {
        const n = r.byType[t] || 0;
        return `<td class="cell" style="--a:${n ? 0.12 + 0.6 * (n / cellMax) : 0}">${n || ''}</td>`;
      }).join('')}<td class="num">${r.spread}/${types.length}</td></tr>`).join('')}</tbody>
    </table></div>` : '<p class="muted small">역량 관련 표현을 찾지 못했습니다.</p>';

  const valuesHtml = A?.core_values?.length
    ? ul(A.core_values, (v) => `<li><b>${esc(v.value)}</b> — ${esc(v.meaning)} <span class="src-tag">${esc(v.source)}</span></li>`)
    : ul(local.values, (v) => `<li>${typeBadge(v.type)} ${esc(v.text)}</li>`);

  box.innerHTML = `
    ${an.warning ? `<p class="msg warn">${esc(an.warning)}</p>` : ''}
    ${stale ? '<p class="msg warn">분석 뒤에 자료가 바뀌었습니다. 다시 분석하면 반영됩니다.</p>' : ''}
    <div class="card">
      <div class="summary-head"><div class="legends">${legend}</div><span class="badge ${A ? 'ai' : 'local'}">${A ? 'AI 분석' : '기본 분석'} · ${fmtTime(an.at)}</span></div>
      ${A?.summary ? `<p class="lead">${esc(A.summary)}</p>` : ''}
      ${A?.cut ? '<p class="muted small">자료가 많아 일부(자료당 4만 자, 합계 15만 자까지)만 AI에 보냈습니다.</p>' : ''}
      ${!A ? '<p class="muted small">AI 설정을 하면 역량별 이유·근거 해석, 기업 언어 활용법, 사업 포인트, 면접 경향, 지원동기 소재가 추가됩니다.</p>' : ''}
    </div>

    <h3 class="section-title">기업이 요구하는 역량</h3>
    ${A ? `<div class="comp-grid">${compAi}</div>` : ''}
    <div class="card"><h3>자료별 역량 언급 <span class="muted small">여러 자료에서 공통으로 나올수록 위에 표시</span></h3>${matrix}</div>

    <h3 class="section-title">기업이 자주 쓰는 말</h3>
    <div class="two-col">
      <div class="card"><h3>전체 자료 상위 단어</h3><p class="muted small">자료 종류마다 같은 비중으로 계산해, 긴 자료 하나가 결과를 덮지 않게 했습니다. 숫자는 실제 등장 횟수, 막대 색은 자료 종류입니다.</p><div class="legends small">${legend}</div><div class="wbars">${bars(words.overall.slice(0, 25), max) || '<p class="muted small">단어가 충분하지 않습니다.</p>'}</div></div>
      <div>
        <div class="card"><h3>여러 자료에 공통으로 나온 말</h3><p class="muted small">공고·후기·IR·홈페이지에 고르게 나오는 말은 그 회사의 ‘공식 언어’일 가능성이 높습니다.</p>
          <div class="chips">${words.shared.map((w) => `<span class="chip" title="${Object.entries(w.types).map(([t, n]) => `${typeName(t)} ${n}`).join(', ')}">${esc(w.word)} <small>${Object.keys(w.types).length}종</small></span>`).join('') || '<span class="muted small">자료 종류가 2가지 이상이어야 표시됩니다.</span>'}</div></div>
        <div class="card"><h3>자주 나온 표현</h3><div class="chips">${words.phrases.map((p) => `<span class="chip">${esc(p.phrase)} <small>${p.count}</small></span>`).join('') || '<span class="muted small">반복된 표현이 없습니다.</span>'}</div></div>
        <div class="card"><h3>자료별 상위 단어</h3><div class="per-type">${Object.entries(words.perType).map(([t, list]) => `<div>${typeBadge(t)}<div class="chips">${list.slice(0, 10).map((w) => `<span class="chip">${esc(w.word)} <small>${w.count}</small></span>`).join('')}</div></div>`).join('')}</div></div>
      </div>
    </div>
    ${A?.company_language?.length ? `<div class="card"><h3>기업 언어를 자소서에 쓰는 법</h3><div class="table-wrap"><table class="lang">
      <thead><tr><th>표현</th><th>회사가 쓰는 뜻</th><th>자소서 활용 팁</th></tr></thead>
      <tbody>${A.company_language.map((l) => `<tr><td><b>${esc(l.term)}</b></td><td>${esc(l.meaning)}</td><td>${esc(l.usage_tip)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}

    <div class="two-col">
      <div class="card"><h3>인재상·핵심가치</h3>${valuesHtml}</div>
      ${A ? `<div class="card"><h3>사업 현황·전략 <span class="muted small">지원동기 소재</span></h3>${ul(A.business_points, (b) => `<li>${esc(b.point)} <span class="src-tag">${esc(b.source)}</span></li>`)}</div>` : ''}
    </div>
    ${A ? `<div class="two-col">
      <div class="card"><h3>채용·면접 경향 <span class="muted small">후기 기반</span></h3>${ul(A.hiring_insights, (h) => `<li>${esc(h.insight)} <span class="src-tag">${esc(h.source)}</span></li>`)}</div>
      <div class="card"><h3>지원동기·포부 소재</h3>${ul(A.motivation_hooks, (m) => `<li>${esc(m)}</li>`)}
        ${A.cautions?.length ? `<h4>주의할 점</h4>${ul(A.cautions, (m) => `<li>${esc(m)}</li>`)}` : ''}</div>
    </div>` : ''}
    <div class="actions end"><button class="btn primary" data-goto2="write">이 분석을 보며 자소서 쓰기 →</button></div>`;
}
$('#companyResult').addEventListener('click', (e) => { const g = e.target.closest('[data-goto2]'); if (g) goto(g.dataset.goto2); });

function renderCompany() { renderSources(); renderCompanyResult(); }

/** AI 첨삭·면접 질문에 함께 보낼 기업 분석 요약 */
function companyBrief() {
  const an = getCompany()?.analysis; if (!an) return '';
  const A = an.ai, L = an.local;
  const lines = [];
  if (A) {
    lines.push(`요약: ${A.summary}`);
    lines.push(`핵심가치·인재상: ${A.core_values.map((v) => `${v.value}(${v.meaning})`).join('; ')}`);
    lines.push(`기업이 자주 쓰는 말: ${A.company_language.map((l) => l.term).join(', ')}`);
    lines.push(`요구 역량: ${A.competencies.map((c) => c.name).join(', ')}`);
    if (A.business_points.length) lines.push(`사업 포인트: ${A.business_points.map((b) => b.point).join('; ')}`);
    if (A.hiring_insights.length) lines.push(`면접 경향(후기): ${A.hiring_insights.map((h) => h.insight).join('; ')}`);
  } else {
    lines.push(`자주 쓰는 말: ${(L.words.shared.length ? L.words.shared : L.words.overall).slice(0, 15).map((w) => w.word).join(', ')}`);
    if (L.values.length) lines.push(`인재상·가치 관련 문장: ${L.values.map((v) => v.text).join(' | ')}`);
    lines.push(`자료에서 많이 언급된 역량: ${L.matrix.rows.slice(0, 6).map((r) => r.name).join(', ')}`);
  }
  return lines.join('\n').slice(0, 3000);
}
/** 작성 화면에 보여 줄 '기업이 자주 쓰는 말' */
function companyTerms() {
  const an = getCompany()?.analysis; if (!an) return [];
  if (an.ai?.company_language?.length) return an.ai.company_language.map((l) => ({ term: l.term, tip: `${l.meaning} — ${l.usage_tip}` }));
  const w = an.local.words;
  return (w.shared.length ? w.shared : w.overall).slice(0, 15).map((x) => ({ term: x.word, tip: `${x.count}회 등장` }));
}

// ================= 시작 =================
function renderAll() {
  renderAppSelect(); renderPosting(); renderAnalysis(); renderWriter();
  if ($('#step-interview').classList.contains('active')) renderInterview();
  if ($('#step-bank').classList.contains('active')) renderBank();
  if ($('#step-company').classList.contains('active')) renderCompany();
}

(async function start() {
  renderAiBtn();
  try {
    const r = await store.init();
    state = r.state; textCache = r.texts;
    if (r.migrated) toast('저장 방식을 바꿨습니다: 데이터를 더 넉넉한 브라우저 저장소(IndexedDB)로 옮겼습니다.');
  } catch (e) {
    console.error(e);
    toast('저장된 데이터를 불러오지 못했습니다. 백업 파일이 있다면 "백업·복원"으로 복원해 주세요.');
  }
  ensureApp(); renderAll();
  if (store.backend === 'local') setSaveState('IndexedDB 를 쓸 수 없어 기본 저장소(약 5MB)에 저장합니다');
})();
