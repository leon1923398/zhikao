/* 智考 · 前端（原生 JS，无构建）
   路由 → 页面函数 → 调 /api/*；所有动态文本走 esc()。 */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const S = {
  user: null, balance: 0, ai: null, caps: null,
  clockSkew: 0,        // 服务端时间 - 本机时间
  timer: null,
  exam: null,          // { attempt, questions, answers, flags, result }
  cache: {},
};

/* ---------------------------------------------------------------- 基础 */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function token() { return localStorage.getItem('zk_token') || ''; }
function setToken(t) { t ? localStorage.setItem('zk_token', t) : localStorage.removeItem('zk_token'); }

async function api(path, opts = {}) {
  // 静态演示版：没有后端，全部请求走 demo.js 的内存实现（含本地判分）
  if (window.ZHIKAO_DEMO && window.ZHIKAO_DEMO.isDemo) return window.ZHIKAO_DEMO.api(path, opts);
  const o = Object.assign({ headers: {} }, opts);
  o.headers = Object.assign({}, o.headers);
  if (token()) o.headers.Authorization = 'Bearer ' + token();
  if (o.body && typeof o.body !== 'string') {
    o.headers['Content-Type'] = 'application/json';
    o.body = JSON.stringify(o.body);
  }
  // 超时保护：Fetch API 本身不带超时，卡住的请求会把界面吊死在"加载中"
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeout || 30000);
  delete o.timeout;
  o.signal = ctl.signal;
  let r;
  try {
    r = await fetch('/api' + path, o);
  } catch (e) {
    clearTimeout(timer);
    const err = new Error(e.name === 'AbortError' ? '请求超时（30 秒未响应）' : '网络请求失败，服务可能没启动');
    err.status = 0; err.data = {};
    throw err;
  }
  clearTimeout(timer);
  let d = null;
  try { d = await r.json(); } catch (e) { d = { ok: false, error: '服务没有返回 JSON（' + r.status + '）' }; }
  if (r.status === 401) { showAuth(); throw new Error(d.error || '请先登录'); }
  if (!r.ok || d.ok === false) {
    // 把服务端错误码和 request_id 拼进消息，用户报错时报这个号就能定位日志
    let msg = d.error || ('HTTP ' + r.status);
    if (d.request_id) msg += '（' + (d.code || r.status) + ' · ' + d.request_id + '）';
    const e = new Error(msg);
    e.data = d; e.status = r.status;
    throw e;
  }
  if (typeof d.server_now === 'number') S.clockSkew = d.server_now - Date.now();
  return d;
}

function confirmBox(title, body, onYes, yesLabel) {
  modal(title, '<p class="sub" style="margin:0 0 4px">' + esc(body || '') + '</p>',
    '<button class="btn" data-close>取消</button>' +
    '<button class="btn danger" id="cf-yes">' + esc(yesLabel || '确认删除') + '</button>');
  $('#cf-yes').onclick = () => { closeModal(); onYes(); };
}

function toast(msg, ms = 2400) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

function modal(title, bodyHtml, footHtml) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHtml;
  $('#modal-foot').innerHTML = footHtml || '<button class="btn" data-close>知道了</button>';
  $('#modal').hidden = false;
  $$('#modal [data-close]').forEach((b) => b.onclick = closeModal);
}
function closeModal() { $('#modal').hidden = true; }
$('#modal-x').onclick = closeModal;
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

function fmtTime(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes());
}
function fmtDur(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return m + ' 分 ' + (s % 60) + ' 秒';
}
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
function fmtLeft(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const p = (n) => String(n).padStart(2, '0');
  return p(Math.floor(s / 60)) + ':' + p(s % 60);
}

const TYPE_CN = { choice: '单选题', blank: '填空题', judge: '判断题', short: '简答题' };
const STATUS_CN = { draft: '草稿', review: '待审', published: '已发布', rejected: '被拦下' };

/* ---------------------------------------------------------------- 认证界面 */
function showAuth() {
  setToken('');
  S.user = null;
  $('#app').hidden = true;
  $('#auth').hidden = false;
  if (S.timer) { clearInterval(S.timer); S.timer = null; }
}

let authMode = 'login';
$('#tab-login').onclick = () => setAuthMode('login');
$('#tab-reg').onclick = () => setAuthMode('reg');
function setAuthMode(m) {
  authMode = m;
  $('#tab-login').classList.toggle('on', m === 'login');
  $('#tab-reg').classList.toggle('on', m === 'reg');
  $('#row-name').hidden = m === 'login';
  $('#row-invite').hidden = m === 'login';
  $('#a-submit').textContent = m === 'login' ? '登录' : '注册并进入';
  $('#a-msg').hidden = true;
}

$('#a-submit').onclick = async () => {
  const email = $('#a-email').value.trim();
  const pass = $('#a-pass').value;
  const name = $('#a-name').value.trim();
  const invite = $('#a-invite').value.trim();
  const msg = $('#a-msg');
  msg.hidden = true;
  try {
    const d = await api(authMode === 'login' ? '/auth/login' : '/auth/register',
      { method: 'POST', body: { email, password: pass, name, invite } });
    setToken(d.token);
    await boot();
    if (d.vip && d.vip.is_vip) showVipWelcome(d.vip);
  } catch (e) {
    msg.textContent = e.message;
    msg.hidden = false;
  }
};

$('#btn-logout').onclick = async () => {
  try { await api('/auth/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  showAuth();
};

/* ---------------------------------------------------------------- 启动 */
async function boot() {
  try {
    const me = await api('/auth/me');
    if (!me.user) { showAuth(); return; }
    S.user = me.user; S.balance = me.balance; S.ai = me.ai; S.caps = me.caps;
    $('#auth').hidden = true;
    $('#app').hidden = false;
    $('#foot-user').innerHTML = esc(S.user.name) + ' · ' +
      ({ user: '学习者', teacher: '教师', admin: '管理员' }[S.user.role] || esc(S.user.role)) +
      (S.user.is_vip ? ' <span class="vip-badge">' + CROWN + '终身 VIP</span>' : '');
    $('#foot-bal').textContent = S.user && S.user.is_vip
      ? '额度 不设限（终身 VIP）' : '额度 ' + S.balance + ' 点';
    $('#ai-badge').textContent = S.ai && S.ai.enabled ? 'AI 已接入' : '本地规则 · 未接模型';
    $('#ai-badge').className = 'chip ' + (S.ai && S.ai.enabled ? 'ok' : 'info');
    if (!location.hash) location.hash = '#/overview';
    route();
  } catch (e) {
    showAuth();
  }
}

/* ---------------------------------------------------------------- 路由 */
const ROUTES = [
  [/^#\/overview$/, 'pageOverview', '工作台'],
  [/^#\/materials$/, 'pageMaterials', '资料中心'],
  [/^#\/kps$/, 'pageKps', '知识库'],
  [/^#\/questions$/, 'pageQuestions', '题库'],
  [/^#\/compose$/, 'pageCompose', '智能组卷'],
  [/^#\/exams$/, 'pageExams', '考试中心'],
  [/^#\/exam\/(\d+)$/, 'pageExam', '作答中'],
  [/^#\/result\/(\d+)$/, 'pageResult', '成绩报告'],
  [/^#\/learn$/, 'pageLearn', '学习分析'],
  [/^#\/vocab$/, 'pageVocab', '词汇训练'],
  [/^#\/programming$/, 'pageProgramming', '编程训练'],
  [/^#\/models$/, 'pageModels', 'AI 模型'],
  [/^#\/account$/, 'pageAccount', '账户与额度'],
];

function route() {
  const hash = location.hash || '#/overview';
  $$('#nav a').forEach((a) => a.classList.toggle('on', hash.startsWith(a.getAttribute('href'))));
  for (const [re, fn, name] of ROUTES) {
    const m = hash.match(re);
    if (m) {
      $('#crumb').textContent = name;
      if (S.timer) { clearInterval(S.timer); S.timer = null; }
      const f = window[fn];
      if (typeof f !== 'function') {
        $('#view').innerHTML = '<div class="notice bad">页面函数 ' + esc(fn) + ' 没加载</div>';
        return;
      }
      try {
        const r = f(...m.slice(1));
        if (r && r.catch) r.catch(showErr);
      } catch (e) { showErr(e); }
      return;
    }
  }
  $('#view').innerHTML = '<div class="notice warn">没有这个页面</div>';
}

function showErr(e) {
  $('#view').innerHTML = '<div class="notice bad"><b>加载失败</b><br>' + esc(e.message || e) +
    '<br><button class="btn sm" onclick="location.reload()">刷新</button></div>';
}

window.addEventListener('hashchange', route);

function head(title, desc, acts) {
  return '<div class="page-head"><div><h2>' + esc(title) + '</h2><p>' + desc + '</p></div>' +
    (acts ? '<div class="acts">' + acts + '</div>' : '') + '</div>';
}

/* ---------------------------------------------------------------- 工作台 */
async function pageOverview() {
  $('#view').innerHTML = '<div class="notice">正在加载…</div>';
  const d = await api('/bootstrap');
  S.bootstrap = d;                      // 组卷/模型页要用里面的路由与能力
  S.balance = d.balance;
  $('#foot-bal').textContent = (S.user && S.user.is_vip)
    ? '额度 不设限（终身 VIP）' : '额度 ' + S.balance + ' 点';
  const c = d.counts;
  const recent = d.recent || [];
  const aiProviders = (d.ai && d.ai.providers) || [];
  const aiReady = aiProviders.filter((p) => p.configured);
  const aiLine = aiReady.length
    ? '已配置 ' + aiReady.length + ' 条模型通道（' + esc(aiReady.map((p) => p.name).join('、')) + '）'
    : '未配置模型通道，出题与评分全部走本地规则算法';
  const caps = d.caps || {};
  const capList = ['docx', 'pdf', 'pptx', 'xlsx'].filter((k) => caps[k]).map((k) => k.toUpperCase());
  if (caps.ocr) capList.push('图片 OCR');

  $('#view').innerHTML = head('工作台', '把课程资料变成可练习、可考试、可分析的学习内容。',
    '<a class="btn" href="#/materials">上传资料</a><a class="btn primary" href="#/compose">开始组卷</a>') +
    '<div class="grid4" style="margin-bottom:14px">' +
      stat('资料', c.materials, '张解析完成的材料') +
      stat('知识点', c.kps, '从材料自动抽取') +
      stat('题库', c.questions, '其中 ' + c.published + ' 道已发布') +
      stat('试卷 / 考试', c.papers + ' / ' + c.attempts, '已完成作答 ' + c.attempts + ' 次') +
    '</div>' +
    '<div class="grid2">' +
      '<div class="card"><div class="card-h"><h3>最近考试</h3><span class="r"><a class="btn sm ghost" href="#/exams">全部</a></span></div>' +
      (recent.length ? '<table class="tb"><thead><tr><th>试卷</th><th>状态</th><th class="num">得分</th><th>交卷时间</th><th></th></tr></thead><tbody>' +
        recent.map((r) => '<tr><td>' + esc(r.title) + '</td><td>' + stChip(r.status) + '</td>' +
          '<td class="num">' + (r.score == null ? '—' : r.score + ' / ' + r.full_score) + '</td>' +
          '<td class="small muted">' + fmtTime(r.submitted_at) + '</td>' +
          '<td><a class="btn sm" href="#/result/' + r.id + '">查看</a></td></tr>').join('') +
        '</tbody></table>'
        : '<div class="empty"><b>还没有考试记录</b>去「智能组卷」生成一份，或者先上传资料出题。</div>') +
      '</div>' +
      '<div class="card"><div class="card-h"><h3>运行环境</h3></div><div class="card-b">' +
        '<div class="kv"><span class="k">模型</span><span>' + aiLine + '</span></div>' +
        '<div class="kv"><span class="k">解析器</span><span>' + (capList.length ? capList.join(' / ') : '仅纯文本') + '</span></div>' +
        '<div class="kv"><span class="k">额度</span><span>' + (S.user && S.user.is_vip
          ? '不设限 · 终身 VIP' : S.balance + ' 点（解析 3 / 出题 5 / 批改 1 每道）') + '</span></div>' +
        '<div class="kv"><span class="k">数据</span><span>全部存在这台机器的 SQLite，不外发</span></div>' +
        '<div class="notice" style="margin:12px 0 0">' +
          (d.ai && d.ai.enabled ? '出题会先尝试模型，失败自动回落到本地规则并在 AI 用量里记一次失败。'
            : '当前没有配置模型 Key：出题、判分、解析都由本机规则完成，不需要联网，也不产生调用费用。') +
        '</div>' +
      '</div></div>' +
    '</div>';
}

function stat(k, v, d) {
  return '<div class="stat"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div>' +
    '<div class="d">' + esc(d) + '</div></div>';
}
function stChip(s) {
  const map = { submitted: ['已交卷', 'ok'], ongoing: ['进行中', 'info'], expired: ['超时交卷', 'warn'] };
  const [t, c] = map[s] || [s, ''];
  return '<span class="chip ' + c + '">' + esc(t) + '</span>';
}

/* ---------------------------------------------------------------- 资料中心 */
async function pageMaterials() {
  $('#view').innerHTML = head('资料中心', '上传讲义、课件或现成试卷，系统抽取文本、切块并识别题目结构。',
    '<button class="btn" id="b-paste">粘贴文本</button>') +
    '<div class="grid2" style="align-items:start">' +
      '<div class="card"><div class="card-h"><h3>上传</h3><span class="sub">单文件 ≤ 32 MB</span></div><div class="card-b">' +
        '<label class="drop" id="drop"><input type="file" id="file" hidden>' +
        '<svg width="26" height="26"><use href="#i-up"/></svg>' +
        '<b>点击选择文件，或把文件拖到这</b>' +
        '<span>支持 txt / md / docx / pdf / pptx / xlsx' + (S.caps && S.caps.ocr ? ' / png / jpg' : '') + '</span></label>' +
        '<div class="notice" style="margin-top:12px">解析在本机完成。消耗 3 点额度/份。</div>' +
      '</div></div>' +
      '<div class="card"><div class="card-h"><h3>解析流水线</h3></div><div class="card-b">' +
        '<div class="kv"><span class="k">① 判类型</span><span>按扩展名分流，图片走 OCR</span></div>' +
        '<div class="kv"><span class="k">② 抽文本</span><span>docx / pdf / pptx / xlsx 分别处理</span></div>' +
        '<div class="kv"><span class="k">③ 切块</span><span>按空行切段，记块数</span></div>' +
        '<div class="kv"><span class="k">④ 建知识点</span><span>抽术语进知识库</span></div>' +
        '<div class="kv"><span class="k">⑤ 出题</span><span>去题库页按材料生成</span></div>' +
      '</div></div>' +
    '</div>' +
    '<div class="card" style="margin-top:14px"><div class="card-h"><h3>我的资料</h3>' +
      '<span class="r"><button class="btn sm ghost" id="b-refresh">刷新</button></span></div>' +
      '<div id="mat-list"><div class="empty">加载中…</div></div></div>';

  $('#drop').onclick = () => $('#file').click();
  $('#file').onchange = (e) => uploadFile(e.target.files[0]);
  ['dragover', 'dragenter'].forEach((ev) => $('#drop').addEventListener(ev, (e) => {
    e.preventDefault(); $('#drop').classList.add('over');
  }));
  ['dragleave', 'drop'].forEach((ev) => $('#drop').addEventListener(ev, (e) => {
    e.preventDefault(); $('#drop').classList.remove('over');
  }));
  $('#drop').addEventListener('drop', (e) => {
    const f = e.dataTransfer.files[0];
    if (f) uploadFile(f);
  });
  $('#b-refresh').onclick = loadMaterials;
  $('#b-paste').onclick = pasteModal;
  loadMaterials();
}

async function uploadFile(f) {
  if (!f) return;
  const fd = new FormData();
  fd.append('file', f);
  toast('正在上传 ' + f.name);
  try {
    const d = await api('/materials', { method: 'POST', body: fd });
    toast('已上传，正在解析');
    S.balance = d.balance;
    $('#foot-bal').textContent = S.user && S.user.is_vip
      ? '额度 不设限（终身 VIP）' : '额度 ' + S.balance + ' 点';
    await loadMaterials();
    pollTask(d.task_id, loadMaterials);
  } catch (e) {
    if (e.status === 402) { toast(e.message, 4000); return; }
    toast('上传失败：' + e.message, 4000);
  }
}

function pasteModal() {
  modal('粘贴文本', '<div class="field"><label>标题</label><input id="p-name" placeholder="比如：计算机网络第三章"></div>' +
    '<div class="field"><label>正文</label><textarea id="p-text" style="min-height:200px" placeholder="把课件、笔记、题库粘到这里"></textarea></div>',
    '<button class="btn" data-close>取消</button><button class="btn primary" id="p-go">导入并解析</button>');
  $('#p-go').onclick = async () => {
    const text = $('#p-text').value.trim();
    const name = $('#p-name').value.trim() || '粘贴的文本';
    if (text.length < 20) { toast('内容太短，至少 20 字'); return; }
    try {
      const d = await api('/materials', { method: 'POST', body: { text, name } });
      closeModal();
      toast('已导入，正在解析');
      S.balance = d.balance;
      await loadMaterials();
      pollTask(d.task_id, loadMaterials);
    } catch (e) { toast(e.message, 4000); }
  };
}

async function pollTask(tid, done) {
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 900));
    try {
      const d = await api('/tasks/' + tid);
      if (d.task.status === 'done') { toast('解析完成'); done && done(); return; }
      if (d.task.status === 'failed') { toast('解析失败：' + (d.task.error || '').slice(0, 120), 6000); done && done(); return; }
    } catch (e) { return; }
  }
}

async function loadMaterials() {
  try {
    const d = await api('/materials');
    const ms = d.materials || [];
    $('#mat-list').innerHTML = ms.length
      ? '<table class="tb"><thead><tr><th>名称</th><th>类型</th><th class="num">大小</th><th class="num">字数</th><th>状态</th><th>上传时间</th><th></th></tr></thead><tbody>' +
        ms.map((m) => '<tr><td><b>' + esc(m.name) + '</b></td><td><span class="chip">' + esc((m.kind || '').toUpperCase()) + '</span></td>' +
          '<td class="num">' + fmtBytes(m.bytes || 0) + '</td><td class="num">' + (m.chars || 0) + '</td>' +
          '<td>' + matChip(m) + '</td><td class="small muted">' + fmtTime(m.created_at) + '</td>' +
          '<td style="white-space:nowrap"><button class="btn sm" data-q="' + m.id + '">出题</button> ' +
          '<button class="btn sm danger" data-del="' + m.id + '">删</button></td></tr>').join('') +
        '</tbody></table>'
      : '<div class="empty"><b>还没有资料</b>上传一份讲义或粘贴一段文字开始。</div>';
    $$('#mat-list [data-q]').forEach((b) => b.onclick = () => {
      S.cache.materialForGen = b.getAttribute('data-q');
      location.hash = '#/questions';
    });
    $$('#mat-list [data-del]').forEach((b) => b.onclick = () => {
      // 不用原生 confirm：它会阻塞渲染主线程（自动化验证时整个 CDP 会话都会卡住）
      confirmBox('删除这份资料？', '已生成的题目不会一起删，只是不再出现在列表里。', async () => {
        try {
          await api('/materials/' + b.getAttribute('data-del'), { method: 'DELETE' });
          toast('已移到回收箱');
          loadMaterials();
        } catch (e) { toast(e.message); }
      });
    });
  } catch (e) {
    $('#mat-list').innerHTML = '<div class="notice bad">' + esc(e.message) + '</div>';
  }
}

function matChip(m) {
  if (m.status === 'parsed') return '<span class="chip ok">已解析</span>';
  if (m.status === 'failed') return '<span class="chip bad" title="' + esc(m.fail_reason || '') + '">失败</span>';
  return '<span class="chip warn">解析中</span>';
}

/* ---------------------------------------------------------------- 知识库 */
async function pageKps() {
  const d = await api('/kps');
  const kps = d.kps || [];
  $('#view').innerHTML = head('知识库', '从资料里自动抽出的术语与知识点，题目会挂到这些点上用于学习分析。') +
    (kps.length
      ? '<div class="card"><table class="tb"><thead><tr><th>知识点</th><th>来源</th><th class="num">题目数</th><th class="num">已发布</th><th></th></tr></thead><tbody>' +
        kps.map((k) => '<tr><td><b>' + esc(k.name) + '</b></td><td class="small muted">' + esc(k.source_hint || '—') + '</td>' +
          '<td class="num">' + k.questions + '</td><td class="num">' + k.published + '</td>' +
          '<td><button class="btn sm" data-v="' + k.id + '">做变式题</button></td></tr>').join('') +
        '</tbody></table></div>'
      : '<div class="card"><div class="empty"><b>还没有知识点</b>先上传并解析一份资料。</div></div>');
  $$('#view [data-v]').forEach((b) => b.onclick = () => variantsModal(b.getAttribute('data-v')));
}

async function variantsModal(kpId) {
  try {
    const d = await api('/learn/variants?kp_id=' + kpId);
    const vs = d.variants || [];
    modal('变式题', vs.length
      ? vs.map((q, i) => '<div class="q"><div class="q-head"><span class="no">' + (i + 1) + '</span>' +
        '<span class="chip">' + (TYPE_CN[q.type] || q.type) + '</span><span>' + q.score + ' 分</span></div>' +
        '<div class="q-stem">' + esc(q.stem) + '</div>' +
        (q.options || []).map((o, j) => '<div class="opt' + (j === q.answer_index ? ' right' : '') + '">' +
          '<span class="k">' + 'ABCD'[j] + '</span><span>' + esc(o) + '</span></div>').join('') +
        '<div class="kv" style="margin-top:8px"><span class="k">答案</span><span>' + esc(q.answer || '—') + '</span></div>' +
        '</div>').join('')
      : '<div class="empty"><b>这个知识点还没有其他题</b>去题库按它出几道。</div>');
  } catch (e) { toast(e.message); }
}

/* ---------------------------------------------------------------- 题库 */
async function pageQuestions() {
  const pre = S.cache.materialForGen;
  const mats = (await api('/materials')).materials || [];
  const parsed = mats.filter((m) => m.status === 'parsed');
  $('#view').innerHTML = head('题库', '题目由材料生成，先过质量检查再发布；没过的会进「被拦下」。',
    '<a class="btn" href="#/compose">去组卷</a>') +
    '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>生成新题</h3>' +
      '<span class="r"><span class="sub">消耗 5 点</span></span></div><div class="card-b">' +
      (parsed.length ? '<div class="grid4">' +
        '<div class="field"><label>材料</label><select id="g-mat">' +
          parsed.map((m) => '<option value="' + m.id + '"' + (String(pre) === String(m.id) ? ' selected' : '') + '>' +
            esc(m.name.slice(0, 28)) + '</option>').join('') + '</select></div>' +
        '<div class="field"><label>单选</label><input id="g-c" type="number" min="0" max="20" value="5"></div>' +
        '<div class="field"><label>填空</label><input id="g-b" type="number" min="0" max="20" value="3"></div>' +
        '<div class="field"><label>简答</label><input id="g-s" type="number" min="0" max="10" value="2"></div>' +
      '</div><div class="grid3"><div class="field"><label>难度</label><select id="g-d">' +
        '<option value="easy">简单</option><option value="medium" selected>中等</option><option value="hard">困难</option>' +
      '</select></div><div class="field" style="display:flex;align-items:flex-end"><button class="btn primary" id="g-go">生成题目</button></div></div>'
        : '<div class="notice warn">还没有解析完成的资料，先去<a href="#/materials">资料中心</a>上传。</div>') +
    '</div></div>' +
    '<div class="card"><div class="card-h"><h3>题目列表</h3><span class="r">' +
      '<select id="f-status" class="btn sm"><option value="">全部状态</option><option value="draft">草稿</option>' +
      '<option value="published">已发布</option><option value="rejected">被拦下</option></select> ' +
      '<select id="f-type" class="btn sm"><option value="">全部题型</option><option value="choice">单选</option>' +
      '<option value="blank">填空</option><option value="judge">判断</option><option value="short">简答</option></select> ' +
      '<button class="btn sm" id="b-dedupe">查重</button> ' +
      '<button class="btn sm" id="b-rv-all">批量过审</button> ' +
      '<button class="btn sm primary" id="b-pub-all">批量发布</button></span></div>' +
      '<div id="q-list"><div class="empty">加载中…</div></div></div>';

  if (parsed.length) {
    $('#g-go').onclick = async () => {
      const mid = Number($('#g-mat').value);
      const body = {
        material_id: mid,
        n_choice: Number($('#g-c').value || 0),
        n_blank: Number($('#g-b').value || 0),
        n_short: Number($('#g-s').value || 0),
        difficulty: $('#g-d').value,
      };
      $('#g-go').disabled = true;
      try {
        const d = await api('/questions/generate', { method: 'POST', body });
        toast('生成 ' + d.created + ' 道' + (d.rejected ? '，拦下 ' + d.rejected + ' 道' : ''), 4000);
        S.balance = d.balance;
        $('#foot-bal').textContent = S.user && S.user.is_vip
      ? '额度 不设限（终身 VIP）' : '额度 ' + S.balance + ' 点';
        loadQuestions();
      } catch (e) {
        toast(e.message, 5000);
        if (e.data && e.data.quality) console.warn(e.data.quality);
      } finally { $('#g-go').disabled = false; }
    };
  }
  $('#f-status').onchange = loadQuestions;
  $('#f-type').onchange = loadQuestions;
  // 先 dry-run 看清哪些会被跳过，再让人决定要不要执行 —— 批量操作不该一键梭哈
  $('#b-rv-all').onclick = async () => {
    const lic = await pickLicense();
    if (!lic) return;
    try {
      const r = await api('/questions/bulk-review', { method: 'POST',
        body: { license_type: lic, note: '题库页批量过审' } });
      const skip = (r.skipped || []).length;
      toast('过审 ' + r.passed + ' 道' + (skip ? '，跳过 ' + skip + ' 道（许可类型为 unknown）' : ''), 5000);
      render();
    } catch (e) { toast(e.message, 5000); }
  };
  $('#b-pub-all').onclick = async () => {
    let dry;
    try {
      dry = await api('/questions/bulk-publish', { method: 'POST', body: { dry_run: true } });
    } catch (e) { toast(e.message); return; }
    const sum = dry.summary || {};
    const rows = (dry.items || []).slice(0, 30).map((it) => {
      const cls = it.verdict === 'ok' ? 'ok' : it.verdict === 'already' ? '' : 'warn';
      return '<div class="kv"><span class="k">#' + it.id + '</span><span>' + esc((it.stem || '').slice(0, 36)) +
        '</span><span class="chip ' + cls + '">' + (VERDICT_CN[it.verdict] || it.verdict) + '</span>' +
        (it.reason ? '<span class="small muted">' + esc(it.reason) + '</span>' : '') + '</div>';
    }).join('');
    modal('批量发布预览（dry-run）',
      '<div class="notice">这次什么都不会写入。候选 ' + dry.total + ' 道，可发布 <b>' + (dry.would_publish || 0) + '</b> 道。</div>' +
      '<div class="kvlist">' + (rows || '<div class="empty">没有待处理的题</div>') + '</div>' +
      (sum.review_skipped || sum.license_skipped
        ? '<div class="notice warn">' + (sum.review_skipped ? sum.review_skipped + ' 道审核未走完；' : '') +
          (sum.license_skipped ? sum.license_skipped + ' 道来源授权未核验；' : '') + '这些不会被发布。</div>'
        : ''),
      '<button class="btn" data-close>取消</button>' +
      (dry.would_publish ? '<button class="btn primary" id="b-do-pub">确认发布 ' + dry.would_publish + ' 道</button>'
                         : '<button class="btn" disabled>没有可发布的题</button>'));
    const go = document.getElementById('b-do-pub');
    if (go) go.onclick = async () => {
      try {
        const r = await api('/questions/bulk-publish', { method: 'POST', body: { dry_run: false } });
        toast('已发布 ' + r.published + ' 道');
        closeModal();
        render();
      } catch (e) { toast(e.message); }
    };
  };
  $('#b-dedupe').onclick = async () => {
    try {
      const d = await api('/questions/dedupe', { method: 'POST' });
      modal('查重结果', d.duplicates.length
        ? '<div class="notice warn">发现 ' + d.duplicates.length + ' 组疑似重复，只提示不自动删。</div>' +
          d.duplicates.map((x) => '<div class="kv"><span class="k">#' + x.id + '</span><span>' + esc(x.stem) +
            '（与 #' + x.duplicate_of + ' 重复）</span></div>').join('')
        : '<div class="empty"><b>没有发现重复</b>题干前 60 字去空白后全部唯一。</div>');
    } catch (e) { toast(e.message); }
  };
  loadQuestions();
}

async function loadQuestions() {
  const st = $('#f-status') ? $('#f-status').value : '';
  const tp = $('#f-type') ? $('#f-type').value : '';
  const qs = [];
  if (st) qs.push('status=' + st);
  if (tp) qs.push('type=' + tp);
  try {
    const d = await api('/questions' + (qs.length ? '?' + qs.join('&') : ''));
    const list = d.questions || [];
    const counts = d.counts || {};
    $('#q-list').innerHTML = (Object.keys(counts).length
      ? '<div style="padding:10px 16px" class="small muted">' +
        Object.keys(counts).map((k) => (STATUS_CN[k] || k) + ' ' + counts[k]).join(' · ') + '</div>' : '') +
      (list.length ? '<table class="tb"><thead><tr><th>题目</th><th>类型</th><th class="num">分值</th><th>知识点</th><th>状态</th><th></th></tr></thead><tbody>' +
        list.map((q) => '<tr><td style="max-width:420px"><div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
          esc(q.stem) + '</div>' + (q.quality && q.quality.issues && q.quality.issues.length
            ? '<div class="small" style="color:#9a6a12">' + q.quality.issues.map((i) => esc(i.msg)).join('；') + '</div>' : '') +
          '</td><td><span class="chip">' + (TYPE_CN[q.type] || q.type) + '</span></td>' +
          '<td class="num">' + q.score + '</td><td class="small muted">' + esc(q.kp || '—') + '</td>' +
          '<td>' + qStatusChip(q) + '</td>' +
          '<td style="white-space:nowrap"><button class="btn sm" data-edit="' + q.id + '">改</button> ' +
          (q.review_state !== 'passed' ? '<button class="btn sm primary" data-rv="' + q.id + '">过审</button>'
            : q.status === 'published'
              ? '<button class="btn sm" data-unpub="' + q.id + '">下架</button>'
              : '<button class="btn sm primary" data-pub="' + q.id + '">发布</button>') + '</td></tr>').join('') +
        '</tbody></table>'
        : '<div class="empty"><b>这个筛选下没有题目</b>换个状态看看，或者先生成一批。</div>');
    S.cache.qs = {};
    list.forEach((q) => { S.cache.qs[q.id] = q; });
    $$('#q-list [data-edit]').forEach((b) => b.onclick = () => editQuestion(Number(b.getAttribute('data-edit'))));
    $$('#q-list [data-pub]').forEach((b) => b.onclick = () => setQStatus(Number(b.getAttribute('data-pub')), 'published'));
    $$('#q-list [data-unpub]').forEach((b) => b.onclick = () => setQStatus(Number(b.getAttribute('data-unpub')), 'draft'));
    $$('#q-list [data-rv]').forEach((b) => b.onclick = () => passReview(Number(b.getAttribute('data-rv'))));
  } catch (e) {
    $('#q-list').innerHTML = '<div class="notice bad">' + esc(e.message) + '</div>';
  }
}



/** 一道题在列表里只显示一个主状态，优先级：驳回 > 已发布 > 待审 > 草稿。 */
const HEALTH_CN = {
  active: '可访问', redirected: '已跳转', login_required: '需要登录',
  rate_limited: '限流', not_found: '不存在', blocked: '连不上', unknown: '未检测',
};

const VERDICT_CN = {
  ok: '可发布', already: '已发布', review_skipped: '审核未走完',
  license_skipped: '授权未核验', quality_failed: '质量不过关', deleted: '已删除',
};

const RV_CN = {
  published: '三段审核已通过', pending_source: '待来源与授权审核',
  pending_content: '待内容质量审核', pending_publish: '待发布审核',
  rejected: '已驳回', pending: '待来源与授权审核',
};

/**
 * 一道题在列表里只出一个主状态。
 * legacy_compat（迁移兼容放行）必须单独标出来 —— 它不是人审过的题，
 * 显示成「已发布」会让审核看起来形同虚设。
 */
function qStatusChip(q) {
  const rv = q.review_state || 'pending_source';
  if (rv === 'rejected') return '<span class="chip bad">已驳回</span>';
  if (q.legacy_compat && q.status === 'published') {
    return '<span class="chip warn" title="迁移时放行的存量题，没有人工审核记录">历史兼容放行·待复核</span>';
  }
  if (q.status === 'published' && rv === 'published') return '<span class="chip ok">已发布</span>';
  if (q.status === 'published') return '<span class="chip warn">已发布·未过审</span>';
  if (q.status === 'rejected') return '<span class="chip bad">质量不过关</span>';
  if (rv === 'published') return '<span class="chip info">已过审·未发布</span>';
  return '<span class="chip">' + (RV_CN[rv] || '草稿') + '</span>';
}

function rvChip(st) {
  const cls = st === 'published' ? 'ok' : st === 'rejected' ? 'bad' : st && st.indexOf('pending') === 0 ? 'warn' : '';
  return '<span class="chip ' + cls + '">' + (RV_CN[st] || st || '未审') + '</span>';
}

async function passReview(qid) {
  // 三段顺序推进：来源授权 → 内容质量 → 发布。单人快速通道，真实复核要拆成不同人。
  const steps = ['source', 'content', 'publish'];
  try {
    let last = null;
    for (const st of steps) {
      last = await api('/questions/' + qid + '/review',
        { method: 'POST', body: { stage: st, decision: 'passed', comment: '人工核对' } });
    }
    toast('三段审核已通过（' + (RV_CN[last.review_state] || last.review_state) + '），现在可以发布');
    loadQuestions();
  } catch (e) { toast(e.message); }
}

async function setQStatus(qid, status) {
  try {
    await api('/questions/' + qid + '/status', { method: 'POST', body: { status } });
    toast(status === 'published' ? '已发布' : '已下架');
    loadQuestions();
  } catch (e) { toast(e.message, 5000); }
}

function editQuestion(qid) {
  const q = (S.cache.qs || {})[qid];
  if (!q) return;
  const opts = (q.options || []).slice();
  while (opts.length < 4 && q.type === 'choice') opts.push('');
  modal('编辑题目 #' + qid,
    '<div class="field"><label>题干</label><textarea id="e-stem" style="min-height:70px">' + esc(q.stem) + '</textarea></div>' +
    (q.type === 'choice' ? '<div class="field"><label>选项（每行一个，第 1 行是 A）</label>' +
      '<textarea id="e-opts" style="min-height:100px">' + esc(opts.join('\n')) + '</textarea></div>' +
      '<div class="field"><label>正确答案（A/B/C/D）</label><input id="e-idx" value="' + 'ABCD'[q.answer_index] + '"></div>'
      : '<div class="field"><label>答案</label><input id="e-ans" value="' + esc(q.answer || '') + '"></div>') +
    '<div class="field"><label>解析（可选）</label><input id="e-exp" value="' + esc(q.explain || '') + '"></div>' +
    (q.type === 'short' ? '<div class="field"><label>评分要点（用「；」分隔）</label>' +
      '<input id="e-kp" value="' + esc((q.key_points || []).join('；')) + '"></div>' : '') +
    '<div class="field"><label>分值</label><input id="e-score" type="number" step="0.5" value="' + q.score + '"></div>',
    '<button class="btn" data-close>取消</button><button class="btn primary" id="e-save">保存</button>');
  $('#e-save').onclick = async () => {
    const body = { stem: $('#e-stem').value.trim(), score: Number($('#e-score').value),
      explain: $('#e-exp').value.trim() };
    if (q.type === 'choice') {
      const os = $('#e-opts').value.split('\n').map((s) => s.trim()).filter(Boolean);
      const idx = 'ABCD'.indexOf(($('#e-idx').value || 'A').toUpperCase());
      body.options = os;
      body.answer_index = idx < 0 ? 0 : idx;
      body.answer = os[body.answer_index] || '';
    } else {
      body.answer = $('#e-ans').value.trim();
    }
    if (q.type === 'short') body.key_points = $('#e-kp').value.split(/[；;]/).map((s) => s.trim()).filter(Boolean);
    try {
      const d = await api('/questions/' + qid, { method: 'PUT', body });
      closeModal();
      toast(d.quality.passed ? '已保存' : '已保存，但质量检查还有问题');
      loadQuestions();
    } catch (e) { toast(e.message); }
  };
}

/* ---------------------------------------------------------------- 组卷 */
async function pageCompose() {
  const d = await api('/questions?status=published');
  const pub = d.questions || [];
  const by = { choice: [], blank: [], judge: [], short: [] };
  pub.forEach((q) => (by[q.type] || []).push(q));
  const kps = Array.from(new Set(pub.map((q) => q.kp).filter(Boolean)));
  $('#view').innerHTML = head('智能组卷', '只从已发布的题目里抽；条件不够会明确告诉你差几道，不会静默少出。') +
    '<div class="grid2" style="align-items:start">' +
      '<div class="card"><div class="card-h"><h3>组卷条件</h3><span class="r sub">已发布题池 ' + pub.length + ' 道</span></div><div class="card-b">' +
        '<div class="field"><label>试卷名称</label><input id="c-title" value="材料自测卷"></div>' +
        '<div class="grid4">' +
          fieldNum('c-choice', '单选', Math.min(5, by.choice.length), by.choice.length) +
          fieldNum('c-blank', '填空', Math.min(3, by.blank.length), by.blank.length) +
          fieldNum('c-judge', '判断', Math.min(0, by.judge.length), by.judge.length) +
          fieldNum('c-short', '简答', Math.min(2, by.short.length), by.short.length) +
        '</div>' +
        '<div class="field"><label>用途</label><select id="c-mode">' +
          '<option value="exam">正式考试（只抽通过三段审核的题）</option>' +
          '<option value="practice">自己练习（允许未过审的题）</option></select></div>' +
        '<div class="grid3">' +
          '<div class="field"><label>难度</label><select id="c-diff"><option value="">不限</option>' +
            '<option value="easy">简单</option><option value="medium">中等</option><option value="hard">困难</option></select></div>' +
          '<div class="field"><label>时长（分钟）</label><input id="c-dur" type="number" value="30" min="5" max="180"></div>' +
          '<div class="field"><label>及格线（%）</label><input id="c-pass" type="number" value="60" min="0" max="100"></div>' +
        '</div>' +
        '<div class="field"><label>只抽某个知识点（可留空）</label><select id="c-kp"><option value="">不限</option>' +
          kps.map((k) => '<option value="' + esc(k) + '">' + esc(k) + '</option>').join('') + '</select></div>' +
        '<button class="btn primary" id="c-go">生成试卷</button>' +
        (pub.length ? '' : '<div class="notice warn" style="margin-top:12px">还没有已发布的题目。去<a href="#/questions">题库</a>生成并发布。</div>') +
      '</div></div>' +
      '<div class="card"><div class="card-h"><h3>题目分布</h3></div><div class="card-b">' +
        ['choice', 'blank', 'judge', 'short'].map((t) => {
          const n = by[t].length;
          const total = Math.max(1, pub.length);
          return '<div style="margin-bottom:10px"><div class="kv"><span class="k">' + TYPE_CN[t] + '</span>' +
            '<span style="margin-left:auto">' + n + ' 道</span></div>' +
            '<div class="bar"><i style="width:' + Math.round((n / total) * 100) + '%"></i></div></div>';
        }).join('') +
        '<div class="notice">组卷会把题目连同答案一起冻结成快照，之后改题库不影响已经生成的试卷。</div>' +
      '</div></div>' +
    '</div>';

  $('#c-go').onclick = async () => {
    const paperMode = $('#c-mode').value || 'exam';
    const cfg = {
      n_choice: Number($('#c-choice').value || 0),
      n_blank: Number($('#c-blank').value || 0),
      n_judge: Number($('#c-judge').value || 0),
      n_short: Number($('#c-short').value || 0),
      difficulty: $('#c-diff').value || undefined,
      duration: Number($('#c-dur').value || 30),
      pass_line: Number($('#c-pass').value || 60),
    };
    if (cfg.n_choice + cfg.n_blank + cfg.n_judge + cfg.n_short === 0) { toast('至少选一种题型'); return; }
    if ($('#c-kp').value) {
      const kpName = $('#c-kp').value;
      const hit = pub.find((q) => q.kp === kpName);
      cfg.kp_id = hit ? hit.kp_id : undefined;
    }
    $('#c-go').disabled = true;
    try {
      const r = await api('/papers', { method: 'POST', body: { title: $('#c-title').value.trim() || '未命名试卷', config: cfg, mode: paperMode } });
      let msg = '已生成 ' + r.count + ' 道题、共 ' + r.total + ' 分';
      if (r.shortage && r.shortage.length) {
        msg += '；缺：' + r.shortage.map((s) => TYPE_CN[s.type] + '差 ' + (s.need - s.got) + ' 道').join('、');
      }
      toast(msg, 5000);
      location.hash = '#/exams';
    } catch (e) {
      modal('组卷失败', '<div class="notice bad">' + esc(e.message) + '</div>' +
        (e.data && e.data.shortage ? '<div class="small muted">' + e.data.shortage.map((s) => TYPE_CN[s.type] + '需要 ' + s.need + '，可选 ' + s.got).join('<br>') + '</div>' : ''));
    } finally { $('#c-go').disabled = false; }
  };
}

function fieldNum(id, label, val, max) {
  return '<div class="field"><label>' + label + '（≤' + max + '）</label>' +
    '<input id="' + id + '" type="number" min="0" max="' + max + '" value="' + val + '"></div>';
}

/* ---------------------------------------------------------------- 考试中心 */
async function pageExams() {
  const [ps, as] = await Promise.all([api('/papers'), api('/attempts')]);
  const papers = ps.papers || [];
  const atts = as.attempts || [];
  $('#view').innerHTML = head('考试中心', '开考后计时由服务端掌握，刷新页面不会重置；交卷幂等，重复提交只算一次。',
    '<a class="btn primary" href="#/compose">新建试卷</a>') +
    '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>我的试卷</h3><span class="r sub">' + papers.length + ' 份</span></div>' +
      (papers.length ? '<table class="tb"><thead><tr><th>试卷</th><th class="num">题量</th><th class="num">总分</th><th>时长</th><th>状态</th><th>创建</th><th></th></tr></thead><tbody>' +
        papers.map((p) => '<tr><td><b>' + esc(p.title) + '</b></td><td class="num">' + p.count + '</td>' +
          '<td class="num">' + p.total_score + '</td><td>' + p.duration + ' 分</td>' +
          '<td>' + (p.status === 'published' ? '<span class="chip ok">已发布</span>' : '<span class="chip">草稿</span>') + '</td>' +
          '<td class="small muted">' + fmtTime(p.created_at) + '</td>' +
          '<td style="white-space:nowrap">' + (p.status === 'published' ? '' :
            '<button class="btn sm primary" data-pub="' + p.id + '">发布</button> ') +
          '<button class="btn sm" data-start="' + p.id + '">开始作答</button> ' +
          '<button class="btn sm ghost" data-md="' + p.id + '">导出</button></td></tr>').join('') +
        '</tbody></table>'
        : '<div class="empty"><b>还没有试卷</b>先去组卷。</div>') +
    '</div>' +
    '<div class="card"><div class="card-h"><h3>作答记录</h3></div>' +
      (atts.length ? '<table class="tb"><thead><tr><th>试卷</th><th>状态</th><th class="num">得分</th><th class="num">用时</th><th>交卷</th><th></th></tr></thead><tbody>' +
        atts.map((a) => '<tr><td>' + esc(a.title) + '</td><td>' + stChip(a.status) + '</td>' +
          '<td class="num">' + (a.score == null ? '—' : a.score + ' / ' + a.full_score) + '</td>' +
          '<td class="num">' + (a.spent_ms ? fmtDur(a.spent_ms) : '—') + '</td>' +
          '<td class="small muted">' + fmtTime(a.submitted_at) + '</td>' +
          '<td>' + (a.status === 'ongoing'
            ? '<a class="btn sm" href="#/exam/' + a.id + '">继续</a>'
            : '<a class="btn sm" href="#/result/' + a.id + '">报告</a>') + '</td></tr>').join('') +
        '</tbody></table>'
        : '<div class="empty"><b>还没有作答记录</b>选一份试卷开始。</div>') +
    '</div>';

  $$('#view [data-pub]').forEach((b) => b.onclick = async () => {
    try {
      await api('/papers/' + b.getAttribute('data-pub') + '/publish', { method: 'POST' });
      toast('已发布');
      pageExams();
    } catch (e) { toast(e.message); }
  });
  $$('#view [data-start]').forEach((b) => b.onclick = async () => {
    try {
      const d = await api('/papers/' + b.getAttribute('data-start') + '/start', { method: 'POST' });
      toast('已开考，计时开始');
      location.hash = '#/exam/' + d.attempt.id;
    } catch (e) { toast(e.message, 4000); }
  });
  $$('#view [data-md]').forEach((b) => b.onclick = async () => {
    try {
      const d = await api('/export/paper/' + b.getAttribute('data-md'));
      modal('导出 Markdown', '<div class="notice">复制下面内容，粘到 Obsidian 或任何 Markdown 编辑器都能用。</div>' +
        '<textarea style="width:100%;min-height:300px;font-family:ui-monospace,monospace;font-size:12px">' + esc(d.markdown) + '</textarea>',
        '<button class="btn" data-close>关闭</button><button class="btn primary" id="cp">复制</button>');
      $('#cp').onclick = () => {
        const ta = $('#modal textarea');
        ta.select(); document.execCommand('copy'); toast('已复制');
      };
    } catch (e) { toast(e.message); }
  });
}

/* ---------------------------------------------------------------- 作答 */
async function pageExam(aid) {
  const d = await api('/attempts/' + aid);
  if (d.attempt.status !== 'ongoing') { location.hash = '#/result/' + aid; return; }
  const qs = d.questions || [];
  S.exam = {
    id: Number(aid),
    questions: qs,
    answers: d.saved || {},
    flags: {},
    endsAt: d.attempt.ends_at,
  };
  $('#view').innerHTML =
    '<div class="exam-bar"><b>' + esc(d.title) + '</b>' +
      '<span class="chip">' + qs.length + ' 题 · ' + (d.attempt.total_score != null ? d.attempt.total_score : d.attempt.full_score) + ' 分</span>' +
      '<span class="t" id="clock">--:--</span>' +
      '<span class="small muted" id="saved">已自动保存</span>' +
      '<span style="margin-left:auto" class="qnav" id="qnav">' +
        qs.map((q, i) => '<button data-jump="' + i + '">' + (i + 1) + '</button>').join('') +
      '</span>' +
      '<button class="btn primary" id="b-submit">交卷</button></div>' +
    qs.map((q, i) => qHtml(q, i)).join('');

  qs.forEach((q, i) => {
    const box = $('#q-' + i);
    if (!box) return;
    if (q.type === 'choice' || q.type === 'judge') {
      $$('.opt', box).forEach((o, j) => o.onclick = () => {
        $$('.opt', box).forEach((x) => x.classList.remove('sel'));
        o.classList.add('sel');
        S.exam.answers[q.id] = q.type === 'judge' ? (j === 0 ? 'T' : 'F') : j;
        markNav(i);
        saveAnswer(q.id);
      });
    } else {
      const inp = $('.blank-in', box);
      inp.oninput = () => {
        S.exam.answers[q.id] = inp.value;
        markNav(i);
        clearTimeout(inp._t);
        inp._t = setTimeout(() => saveAnswer(q.id), 600);
      };
    }
    const fl = $('.flag', box);
    if (fl) fl.onclick = () => {
      S.exam.flags[q.id] = !S.exam.flags[q.id];
      fl.classList.toggle('on', !!S.exam.flags[q.id]);
    };
  });
  // 回填已保存
  qs.forEach((q, i) => {
    const v = S.exam.answers[q.id];
    if (v == null) return;
    const box = $('#q-' + i);
    if (!box) return;
    if (q.type === 'choice') {
      const opts = $$('.opt', box);
      if (opts[v]) opts[v].classList.add('sel');
    } else if (q.type === 'judge') {
      const opts = $$('.opt', box);
      if (opts[v === 'T' ? 0 : 1]) opts[v === 'T' ? 0 : 1].classList.add('sel');
    } else {
      $('.blank-in', box).value = v;
    }
  });
  qs.forEach((q, i) => markNav(i));

  $$('#qnav button').forEach((b) => b.onclick = () => {
    const el = $('#q-' + b.getAttribute('data-jump'));
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $('#b-submit').onclick = confirmSubmit;

  if (S.timer) clearInterval(S.timer);
  S.timer = setInterval(tick, 1000);
  tick();
}

function qHtml(q, i) {
  const head = '<div class="q-head"><span class="no">' + (i + 1) + '</span>' +
    '<span class="chip">' + (TYPE_CN[q.type] || q.type) + '</span>' +
    '<span>' + q.score + ' 分</span>' +
    '<span style="margin-left:auto"><button class="btn sm ghost flag">标记</button></span></div>';
  let body = '<div class="q-stem">' + esc(q.stem) + '</div>';
  if (q.type === 'choice') {
    body += (q.options || []).map((o, j) => '<div class="opt"><span class="k">' + 'ABCD'[j] + '</span><span>' + esc(o) + '</span></div>').join('');
  } else if (q.type === 'judge') {
    body += '<div class="opt"><span class="k">√</span><span>正确</span></div><div class="opt"><span class="k">×</span><span>错误</span></div>';
  } else if (q.type === 'blank') {
    body += '<input class="blank-in" placeholder="在横线处填答案">';
  } else {
    body += '<textarea class="blank-in" placeholder="按要点作答，判分会看关键点覆盖"></textarea>';
  }
  return '<div class="q" id="q-' + i + '">' + head + body + '</div>';
}

function markNav(i) {
  const q = S.exam.questions[i];
  const b = $$('#qnav button')[i];
  if (!b || !q) return;
  const v = S.exam.answers[q.id];
  const answered = q.type === 'blank' || q.type === 'short'
    ? !!(v && String(v).trim()) : v != null && v !== '';
  b.classList.toggle('done', answered);
  b.classList.toggle('flag', !!S.exam.flags[q.id]);
}

async function saveAnswer(qid) {
  const el = $('#saved');
  if (el) el.textContent = '保存中…';
  try {
    const payload = S.exam.answers[qid];
    const body = { answers: [{ question_id: qid, payload: payload == null ? '' : payload }] };
    await api('/attempts/' + S.exam.id + '/answers', { method: 'PUT', body });
    if (el) el.textContent = '已自动保存 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
  } catch (e) {
    if (el) el.textContent = '保存失败，稍后重试';
    if (e.status === 409) { toast('考试已结束', 4000); location.hash = '#/result/' + S.exam.id; }
  }
}

function tick() {
  if (!S.exam) return;
  const left = S.exam.endsAt + S.clockSkew - Date.now();
  const el = $('#clock');
  if (el) {
    el.textContent = fmtLeft(left);
    el.classList.toggle('low', left < 120000);
  }
  if (left <= 0) {
    clearInterval(S.timer); S.timer = null;
    toast('时间到，自动交卷', 4000);
    doSubmit(true);
  }
}

function confirmSubmit() {
  const qs = S.exam.questions;
  const un = qs.filter((q) => {
    const v = S.exam.answers[q.id];
    return q.type === 'blank' || q.type === 'short' ? !(v && String(v).trim()) : (v == null || v === '');
  });
  const left = S.exam.endsAt + S.clockSkew - Date.now();
  modal('确认交卷',
    '<div class="notice' + (un.length ? ' warn' : '') + '">' +
      (un.length ? '还有 <b>' + un.length + '</b> 道没作答，交卷后不能再改，未答按 0 分计。' : '全部题目都有作答。') +
      '</div><div class="small muted">剩余时间 ' + fmtLeft(left) + '；交卷后客观题立即出分，主观题按要点覆盖给分并可复核。</div>',
    '<button class="btn" data-close>再看看</button><button class="btn primary" id="m-ok">确认交卷</button>');
  $('#m-ok').onclick = () => { closeModal(); doSubmit(false); };
}

async function doSubmit(auto) {
  if (S.timer) { clearInterval(S.timer); S.timer = null; }
  const key = 'sub-' + S.exam.id + '-' + Date.now();
  try {
    const d = await api('/attempts/' + S.exam.id + '/submit',
      { method: 'POST', body: { idempotency_key: key, auto: !!auto } });
    S.balance = d.balance != null ? d.balance : S.balance;
    toast('已交卷，得分 ' + d.score + ' / ' + d.full, 4000);
    location.hash = '#/result/' + S.exam.id;
  } catch (e) {
    toast('交卷失败：' + e.message, 5000);
  }
}

/* ---------------------------------------------------------------- 终身 VIP */
const CROWN = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.1" ' +
  'stroke-linejoin="round" stroke-linecap="round"><path d="M7 36h34l-2.6-17-8.4 6.2L24 12l-6 13.2L9.6 19z"/>' +
  '<path d="M9 41h30"/></svg>';

/* 加冕页顶部那只大皇冠：三尖 + 宝石 + 月桂，纯 SVG，无图片资源 */
const BIG_CROWN = `
<svg viewBox="0 0 230 150" aria-hidden="true">
  <defs>
    <linearGradient id="vg1" x1="0" y1="0" x2="0.2" y2="1">
      <stop offset="0" stop-color="#fffbe6"/><stop offset=".34" stop-color="#ffe08f"/>
      <stop offset=".62" stop-color="#e0ac45"/><stop offset="1" stop-color="#8e5f12"/>
    </linearGradient>
    <linearGradient id="vg2" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#bfe4ff"/><stop offset="1" stop-color="#2b62c4"/>
    </linearGradient>
    <linearGradient id="vg3" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff6d2"/><stop offset="1" stop-color="#c9932d"/>
    </linearGradient>
  </defs>
  <!-- 底层细光环 -->
  <ellipse cx="115" cy="126" rx="112" ry="17" fill="none"
           stroke="url(#vg3)" stroke-width="1.6" opacity=".45"/>
  <!-- 两侧月桂 -->
  <g stroke="url(#vg1)" stroke-width="2.2" fill="none" opacity=".9">
    <path d="M30 118c-12-9-18-22-19-36"/>
    <path d="M30 118c-14 1-25-6-31-18"/>
    <path d="M200 118c12-9 18-22 19-36"/>
    <path d="M200 118c14 1 25-6 31-18"/>
  </g>
  <!-- 皇冠主体 -->
  <path d="M56 112 L44 54 L84 80 L115 26 L146 80 L186 54 L174 112 Z"
        fill="url(#vg1)" stroke="#8a5c12" stroke-width="2.2" stroke-linejoin="round"/>
  <!-- 尖顶宝石 -->
  <circle cx="115" cy="26" r="4.4" fill="url(#vg2)" stroke="#f3e3b6" stroke-width="1.4"/>
  <circle cx="44" cy="54" r="3.4" fill="url(#vg2)" stroke="#f3e3b6" stroke-width="1.2"/>
  <circle cx="186" cy="54" r="3.4" fill="url(#vg2)" stroke="#f3e3b6" stroke-width="1.2"/>
  <!-- 中央蓝宝石 -->
  <path d="M115 74l11 11-11 13-11-13z" fill="url(#vg2)" stroke="#e8f3ff" stroke-width="1.5"/>
  <!-- 冠带 -->
  <rect x="52" y="112" width="126" height="15" rx="7.5"
        fill="url(#vg1)" stroke="#8a5c12" stroke-width="2.2"/>
  <circle cx="80" cy="119.5" r="3" fill="url(#vg2)"/>
  <circle cx="115" cy="119.5" r="3.4" fill="url(#vg2)"/>
  <circle cx="150" cy="119.5" r="3" fill="url(#vg2)"/>
  <!-- 高光 -->
  <path d="M70 100l12-24" stroke="rgba(255,255,255,.55)" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M160 100l-12-24" stroke="rgba(255,255,255,.4)" stroke-width="2.2" stroke-linecap="round"/>
</svg>`;

const MINI_CROWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
  'stroke-linejoin="round"><path d="M3 18h18l-1.4-9-4.6 3.4L12 5 9 12.4 4.4 9z"/></svg>';

/** 用了终身 VIP 邀请码注册，给一个像样的加冕页。 */
function showVipWelcome(info) {
  const stage = document.createElement('div');
  stage.className = 'vip-stage';
  const sparks = [[8, 18, 0], [16, 62, .9], [11, 78, 1.7], [88, 22, .4], [92, 66, 1.3],
                  [84, 84, 2.1], [46, 12, 1.1], [58, 90, .6], [72, 14, 1.9], [26, 40, 2.4]]
    .map(([x, y, d]) => '<i class="vip-spark" style="left:' + x + '%;top:' + y +
      '%;animation-delay:' + d + 's"></i>').join('');
  stage.innerHTML =
    '<i class="vip-ribbon l"></i><i class="vip-ribbon r"></i>' + sparks +
    '<div class="vip-panel">' +
      '<div class="vip-crown-wrap">' + BIG_CROWN + '<i class="vip-halo"></i></div>' +
      '<button class="vip-x" id="vip-x" aria-label="关闭">×</button>' +
      '<div class="vip-kicker">Lifetime Membership</div>' +
      '<h1 class="vip-h1">终身 VIP</h1>' +
      '<div class="vip-pill"><i></i>' + esc(info.headline || '你已成功成为终身 VIP') + '</div>' +
      '<p class="vip-welcome">' + MINI_CROWN +
        '<span>' + esc(info.greeting || '欢迎加入，尊贵的欣欣学姐') + '</span>' + MINI_CROWN + '</p>' +
      '<p class="vip-sub2">解锁更强大的学习体验，开启智慧之旅</p>' +
      '<button class="vip-cta" id="vip-go">开始使用 ›</button>' +
      '<div class="vip-foot">' + esc(info.note || '额度不设限 · 永久有效') + '</div>' +
    '</div>';
  document.body.appendChild(stage);
  document.body.style.overflow = 'hidden';
  const close = () => {
    document.body.style.overflow = '';
    stage.style.transition = 'opacity .24s';
    stage.style.opacity = '0';
    setTimeout(() => stage.remove(), 240);
  };
  stage.querySelector('#vip-go').onclick = close;
  stage.querySelector('#vip-x').onclick = close;
  stage.onclick = (e) => { if (e.target === stage) close(); };
  document.addEventListener('keydown', function esc2(ev) {
    if (ev.key === 'Escape') { close(); document.removeEventListener('keydown', esc2); }
  });
}

/* ---------------------------------------------------------------- 结果 */
async function pageResult(aid) {
  const d = await api('/attempts/' + aid);
  const r = d.result || {};
  if (!r.items) {
    $('#view').innerHTML = head('成绩报告', esc(d.title)) +
      '<div class="notice warn">这场考试还没交卷。<a href="#/exam/' + aid + '">去作答</a></div>';
    return;
  }
  const pct = Math.round((r.ratio || 0) * 100);
  const level = pct >= 85 ? ['掌握较好', 'ok'] : pct >= 60 ? ['基本掌握', 'info'] : ['待加强', 'bad'];
  const dims = {};
  r.items.forEach((it) => {
    const k = it.dimension || it.kp || '未标注';
    const o = dims[k] || (dims[k] = { got: 0, full: 0 });
    o.got += Number(it.score || 0); o.full += Number(it.full || 0);
  });
  const canReview = S.user && (S.user.role === 'teacher' || S.user.role === 'admin');

  $('#view').innerHTML = head('成绩报告', esc(d.title) + ' · ' + fmtTime(d.attempt.submitted_at),
    '<button class="btn" id="b-md">导出报告</button><a class="btn" href="#/learn">学习分析</a>') +
    '<div class="card" style="margin-bottom:14px"><div class="card-b" style="display:flex;gap:24px;align-items:center;flex-wrap:wrap">' +
      ring(pct) +
      '<div style="flex:1;min-width:220px">' +
        '<div><span class="score-big">' + r.score + '</span><span class="muted"> / ' + r.full + '</span></div>' +
        '<div style="margin:6px 0"><span class="chip ' + level[1] + '">' + level[0] + '</span> 得分率 ' + pct + '%</div>' +
        '<div class="small muted">用时 ' + fmtDur(d.attempt.submitted_at ? (d.attempt.submitted_at - d.attempt.started_at) : 0) +
        ' · ' + (d.attempt.status === 'expired' ? '超时自动交卷' : '正常交卷') + '</div>' +
        '<div class="notice" style="margin-top:10px">' + esc(r.comment || '') +
          (r.pending ? '（其中 ' + r.pending + ' 道原卷没给答案，不计分）' : '') + '</div>' +
      '</div>' +
    '</div></div>' +
    (Object.keys(dims).length ? '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>考查维度</h3></div><div class="card-b">' +
      Object.keys(dims).map((k) => {
        const o = dims[k];
        const ratio = o.full ? Math.round((o.got / o.full) * 100) : 0;
        return '<div style="margin-bottom:10px"><div class="kv"><span class="k">' + esc(k) + '</span>' +
          '<span style="margin-left:auto">' + round1(o.got) + ' / ' + round1(o.full) + ' · ' + ratio + '%</span></div>' +
          '<div class="bar"><i style="width:' + ratio + '%;background:' + (ratio < 60 ? 'var(--bad)' : ratio < 85 ? 'var(--warn)' : 'var(--ok)') + '"></i></div></div>';
      }).join('') + '</div></div>' : '') +
    '<div class="card"><div class="card-h"><h3>逐题</h3><span class="r sub">' +
      (r.by_type ? Object.keys(r.by_type).map((k) => (TYPE_CN[k] || k) + ' ' + round1(r.by_type[k].score != null ? r.by_type[k].score : r.by_type[k].got) + '/' + r.by_type[k].full).join(' · ') : '') +
      '</span></div><div class="card-b">' + r.items.map((it, i) => itemHtml(it, canReview, aid, i + 1)).join('') + '</div></div>';

  $('#b-md').onclick = async () => {
    try {
      const e = await api('/export/attempt/' + aid);
      modal('导出报告', '<textarea style="width:100%;min-height:320px;font-family:ui-monospace,monospace;font-size:12px">' +
        esc(e.markdown) + '</textarea>', '<button class="btn" data-close>关闭</button><button class="btn primary" id="cp2">复制</button>');
      $('#cp2').onclick = () => { const ta = $('#modal textarea'); ta.select(); document.execCommand('copy'); toast('已复制'); };
    } catch (e) { toast(e.message); }
  };

  $$('#view [data-rev]').forEach((b) => b.onclick = async () => {
    const qid = Number(b.getAttribute('data-rev'));
    const inp = $('#rev-' + qid);
    const reason = $('#rsn-' + qid);
    try {
      const r2 = await api('/attempts/' + aid + '/review',
        { method: 'POST', body: { question_id: qid, score: Number(inp.value), reason: reason ? reason.value : '' } });
      toast('已改分，总分 ' + r2.score + ' / ' + r2.full);
      pageResult(aid);
    } catch (e) { toast(e.message); }
  });
}

function ring(pct) {
  const R = 44, C = 2 * Math.PI * R;
  const dash = (Math.min(100, Math.max(0, pct)) / 100) * C;
  const color = pct >= 85 ? 'var(--ok)' : pct >= 60 ? 'var(--brand)' : 'var(--bad)';
  return '<svg class="ring" viewBox="0 0 110 110"><circle cx="55" cy="55" r="' + R + '" fill="none" stroke="#eef1f6" stroke-width="10"/>' +
    '<circle cx="55" cy="55" r="' + R + '" fill="none" stroke="' + color + '" stroke-width="10" stroke-linecap="round" ' +
    'stroke-dasharray="' + dash + ' ' + C + '" transform="rotate(-90 55 55)"/>' +
    '</svg>';
}

function itemHtml(it, canReview, aid, no) {
  const verdict = it.score >= it.full ? 'ok' : (it.score > 0 ? 'part' : 'bad');
  const mark = verdict === 'ok' ? '✓' : verdict === 'part' ? '△' : '✗';
  // 后端 grade.py 的字段名是 correct_answer / your_answer；快照里的 answer_index 可能存成字符串
  const mine = it.your_answer != null ? it.your_answer : it.yours;
  const correct = it.correct_answer != null ? it.correct_answer : it.answer;
  const ai = it.answer_index == null ? -1 : Number(it.answer_index);
  let ans = '';
  if (it.type === 'choice') {
    const opts = it.options || [];
    ans = opts.map((o, j) => {
      const isA = j === ai;
      const isMine = String(mine) === String(j);
      const cls = isA ? ' right' : (isMine ? ' wrong' : '');
      return '<div class="opt' + cls + '"><span class="k">' + 'ABCD'[j] + '</span><span>' + esc(o) + '</span>' +
        (isA ? '<span class="chip ok" style="margin-left:auto">标准答案</span>' : '') + '</div>';
    }).join('');
  } else if (it.type === 'judge') {
    ans = '<div class="kv"><span class="k">你的作答</span><span>' + esc(mine === 'T' ? '正确' : mine === 'F' ? '错误' : '（未作答）') +
      '</span></div><div class="kv"><span class="k">正确答案</span><span>' + esc(correct === 'T' ? '正确' : correct === 'F' ? '错误' : '—') + '</span></div>';
  } else {
    ans = '<div class="kv"><span class="k">你的作答</span><span>' + esc(mine || '（未作答）') + '</span></div>' +
      '<div class="kv"><span class="k">参考答案</span><span>' + esc(correct || '（原卷未给）') + '</span></div>';
  }
  const kps = (it.hit_points && it.hit_points.length) || (it.miss_points && it.miss_points.length)
    ? '<div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px">' +
      (it.hit_points || []).map((p) => '<span class="chip ok">✓ ' + esc(p) + '</span>').join('') +
      (it.miss_points || []).map((p) => '<span class="chip bad">✗ ' + esc(p) + '</span>').join('') + '</div>' : '';
  const review = (it.type === 'short' && canReview)
    ? '<div style="margin-top:10px;display:flex;gap:8px;align-items:center">' +
      '<input id="rev-' + it.id + '" type="number" step="0.5" min="0" max="' + it.full + '" value="' + it.score +
      '" style="width:80px;border:1px solid var(--line);border-radius:6px;padding:5px 8px">' +
      '<input id="rsn-' + it.id + '" placeholder="改分理由（会记入审计）" style="flex:1;border:1px solid var(--line);border-radius:6px;padding:5px 8px">' +
      '<button class="btn sm primary" data-rev="' + it.id + '">改分</button></div>' : '';
  return '<div class="q"><div class="q-head"><span class="no">' + (no || it.id) + '</span>' +
    '<span class="chip">' + (TYPE_CN[it.type] || it.type) + '</span>' +
    '<span class="mark ' + verdict + '">' + mark + ' ' + it.score + ' / ' + it.full + '</span>' +
    (it.reviewed ? '<span class="chip info">已人工复核</span>' : '') + '</div>' +
    '<div class="q-stem">' + esc(it.stem) + '</div>' + ans +
    (it.feedback ? '<div class="notice" style="margin:10px 0 0">' + esc(it.feedback) + '</div>' : '') + kps + review + '</div>';
}

function round1(n) { return Math.round(Number(n) * 10) / 10; }

/* ---------------------------------------------------------------- 学习分析 */
async function pageLearn() {
  const [m, w] = await Promise.all([api('/learn/mastery'), api('/learn/wrong')]);
  const ms = m.mastery || [];
  const ws = w.wrong || [];
  $('#view').innerHTML = head('学习分析', '掌握度按多次作答累计，样本少于 3 次不判稳定性；错题可直接重练。') +
    '<div class="grid2" style="align-items:start">' +
      '<div class="card"><div class="card-h"><h3>掌握度</h3><span class="r sub">' + ms.length + ' 个维度</span></div><div class="card-b">' +
        (ms.length ? ms.map((x) => {
          const pct = Math.round(x.ratio * 100);
          return '<div style="margin-bottom:12px"><div class="kv"><span class="k">' + esc(x.kp) + '</span>' +
            '<span class="chip ' + (x.level === '薄弱' ? 'bad' : x.level === '熟练' ? 'ok' : 'warn') + '">' + x.level + '</span>' +
            '<span style="margin-left:auto">' + x.got + ' / ' + x.full + ' · ' + pct + '% · ' + x.n + ' 题' +
            (x.reliable ? '' : '（样本少）') + '</span></div>' +
            '<div class="bar"><i style="width:' + pct + '%;background:' + (pct < 60 ? 'var(--bad)' : pct < 85 ? 'var(--warn)' : 'var(--ok)') + '"></i></div></div>';
        }).join('') : '<div class="empty"><b>还没有足够数据</b>做完一次考试就会出现在这里。</div>') +
      '</div></div>' +
      '<div class="card"><div class="card-h"><h3>错题</h3><span class="r sub">' + ws.length + ' 道</span></div><div class="card-b">' +
        (ws.length ? ws.slice(0, 20).map((x) => '<div style="padding:8px 0;border-bottom:1px solid #eef1f6">' +
          '<div class="kv"><span class="chip">' + (TYPE_CN[x.type] || x.type) + '</span>' +
          '<span class="mark ' + (x.score > 0 ? 'part' : 'bad') + '">' + x.score + '/' + x.full + '</span>' +
          '<span class="small muted" style="margin-left:auto">' + esc(x.paper || '') + '</span></div>' +
          '<div style="margin-top:4px">' + esc(x.stem) + '</div>' +
          (x.feedback ? '<div class="small muted" style="margin-top:3px">' + esc(x.feedback) + '</div>' : '') + '</div>').join('')
          : '<div class="empty"><b>没有错题</b>要么全对，要么还没考试。</div>') +
      '</div></div>' +
    '</div>';
}

/* ---------------------------------------------------------------- 账户 */
async function pageAccount() {
  const [q, u] = await Promise.all([api('/quota'), api('/usage')]);
  S.balance = q.balance;
  $('#foot-bal').textContent = (S.user && S.user.is_vip)
    ? '额度 不设限（终身 VIP）' : '额度 ' + S.balance + ' 点';
  const isTeacher = S.user && (S.user.role === 'teacher' || S.user.role === 'admin');
  let invBlock = '';
  if (isTeacher) {
    const inv = await api('/invites');
    invBlock = '<div class="card" style="margin-top:14px"><div class="card-h"><h3>邀请码</h3>' +
      '<span class="r"><button class="btn sm primary" id="b-inv">生成一个</button></span></div>' +
      '<div id="inv-list">' + ((inv.invites || []).length
        ? '<table class="tb"><thead><tr><th>#</th><th>角色</th><th class="num">已用/上限</th><th class="num">附赠额度</th><th>状态</th><th></th></tr></thead><tbody>' +
          inv.invites.map((i) => '<tr><td>' + i.id + '</td><td>' + esc(i.role) + '</td>' +
            '<td class="num">' + i.used_count + ' / ' + i.max_uses + '</td><td class="num">' + i.credits + '</td>' +
            '<td>' + (i.revoked_at ? '<span class="chip bad">已撤销</span>' : '<span class="chip ok">可用</span>') + '</td>' +
            '<td>' + (i.revoked_at ? '' : '<button class="btn sm danger" data-rev-inv="' + i.id + '">撤销</button>') + '</td></tr>').join('') +
          '</tbody></table>'
        : '<div class="empty">还没有邀请码。生成后明文只显示一次，请立刻复制。</div>') + '</div></div>';
  }
  $('#view').innerHTML = head('账户与额度', '所有额度变动都走账本，能看到每一笔扣在哪。') +
    '<div class="grid3" style="margin-bottom:14px">' +
      stat('当前额度', q.balance, '点') +
      stat('解析消耗', (q.spent.parse || 0), '点，' + (q.price.parse) + ' 点/份') +
      stat('出题消耗', (q.spent.generate || 0), '点，' + (q.price.generate) + ' 点/次') +
    '</div>' +
    '<div class="grid2" style="align-items:start">' +
      '<div class="card"><div class="card-h"><h3>额度流水</h3></div>' +
        ((q.ledger || []).length ? '<table class="tb"><thead><tr><th>类型</th><th class="num">变动</th><th class="num">余额</th><th>说明</th><th>时间</th></tr></thead><tbody>' +
          q.ledger.map((r) => '<tr><td>' + esc(r.task_type) + '</td>' +
            '<td class="num" style="color:' + (r.delta < 0 ? 'var(--bad)' : 'var(--ok)') + '">' + (r.delta > 0 ? '+' : '') + r.delta + '</td>' +
            '<td class="num">' + r.balance_after + '</td><td class="small muted">' + esc(r.note || '') + '</td>' +
            '<td class="small muted">' + fmtTime(r.created_at) + '</td></tr>').join('') +
          '</tbody></table>' : '<div class="empty">还没有流水</div>') +
      '</div>' +
      '<div class="card"><div class="card-h"><h3>AI 用量</h3></div><div class="card-b">' +
        '<div class="notice' + (u.ai && u.ai.enabled ? '' : ' warn') + '">' + esc(u.ai && u.ai.enabled
          ? '已配置模型：' + u.ai.provider + ' / ' + u.ai.model
          : (u.ai && u.ai.reason) || '未配置模型') + '</div>' +
        ((u.jobs || []).length
          ? '<table class="tb"><thead><tr><th>任务</th><th>状态</th><th class="num">次数</th><th class="num">输入</th><th class="num">输出</th></tr></thead><tbody>' +
            u.jobs.map((j) => '<tr><td>' + esc(j.task_type) + '</td><td>' + esc(j.status) + '</td>' +
              '<td class="num">' + j.n + '</td><td class="num">' + (j.tin || 0) + '</td><td class="num">' + (j.tout || 0) + '</td></tr>').join('') +
            '</tbody></table>'
          : '<div class="empty">还没有模型调用记录</div>') +
        '<div class="small muted" style="margin-top:10px">' + esc(u.note || '') + '</div>' +
      '</div></div>' +
    '</div>' + invBlock;

  if (isTeacher) {
    $('#b-inv').onclick = async () => {
      try {
        const d = await api('/invites', { method: 'POST', body: { max_uses: 1, credits: 50, days: 30 } });
        modal('邀请码已生成', '<div class="notice">这条明文只显示一次，关掉就再也看不到（服务端只存哈希）。</div>' +
          '<div class="mono" style="font-size:18px;letter-spacing:2px;padding:12px;background:#f4f7fb;border-radius:8px;text-align:center">' +
          esc(d.code) + '</div>',
          '<button class="btn primary" data-close>记下了</button>');
        pageAccount();
      } catch (e) { toast(e.message); }
    };
    $$('#view [data-rev-inv]').forEach((b) => b.onclick = async () => {
      try { await api('/invites/' + b.getAttribute('data-rev-inv') + '/revoke', { method: 'POST' }); pageAccount(); }
      catch (e) { toast(e.message); }
    });
  }
}

/* ---------------------------------------------------------------- 启动 */
(async function () {
  // 静态演示版没有登录态，直接进工作台
  if (window.ZHIKAO_DEMO && window.ZHIKAO_DEMO.isDemo) { await boot(); return; }
  const t = token();
  if (t) { await boot(); }
  else { showAuth(); }
})();


/** 过审前问一句来源许可——这是评审要求「来源不清不得发布」的落点。 */
function pickLicense() {
  return new Promise((resolve) => {
    modal('确认这些题的来源',
      '<div class="field"><label>这些题目来自哪里</label>' +
      '<select id="lic-type" class="btn" style="width:100%">' +
      '<option value="own">我自己写的 / 自己的讲义（own）</option>' +
      '<option value="authorized">有授权的材料（authorized）</option>' +
      '<option value="public">公开可用的题库（public）</option>' +
      '<option value="unknown">来源不明（unknown，不能发布）</option></select></div>' +
      '<div class="notice" style="margin-top:10px">选 unknown 的题会被跳过，不会进入正式考试。</div>',
      '<button class="btn" data-close id="lic-cancel">取消</button>' +
      '<button class="btn primary" id="lic-ok">确认过审</button>');
    $('#lic-ok').onclick = () => { const v = $('#lic-type').value; closeModal(); resolve(v); };
    $('#lic-cancel').onclick = () => { closeModal(); resolve(null); };
  });
}

/* ---------------------------------------------------------------- 编程训练 */
async function pageProgramming() {
  let d;
  try {
    d = await api('/programming');
  } catch (e) {
    $('#view').innerHTML = head('编程训练', '外部题库索引') + errBox(e);
    return;
  }
  const stats = d.stats || [];
  const total = stats.reduce((a, x) => a + (x.n || 0), 0);
  const health = stats.map((x) => x.platform + '：' + (HEALTH_CN[x.health] || x.health)).join('　') || '尚未同步';
  const last = stats.map((x) => x.checked).filter(Boolean).sort().pop();

  const byTags = {};
  (d.problems || []).forEach((p) => (p.tags || []).forEach((t) => { byTags[t] = (byTags[t] || 0) + 1; }));
  const topTags = Object.keys(byTags).sort((a, b) => byTags[b] - byTags[a]).slice(0, 8);

  const rows = (d.problems || []).map((p) => {
    const diff = p.difficulty == null ? '—' : p.difficulty;
    const cls = p.difficulty == null ? '' : p.difficulty <= 1000 ? 'ok' : p.difficulty <= 1600 ? 'info' : 'warn';
    return '<tr><td style="width:34px"><svg width="16" height="16"><use href="#i-code"/></svg></td>' +
      '<td><a href="' + esc(p.url) + '" target="_blank" rel="noopener"><b>' + esc(p.title) + '</b></a>' +
      '<div class="small muted">' + esc(p.platform) + ' · ' + esc(p.external_id) + '</div></td>' +
      '<td><span class="chip ' + cls + '">' + diff + '</span></td>' +
      '<td class="small muted">' + (p.solved_count ? p.solved_count.toLocaleString() + ' 人通过' : '—') + '</td>' +
      '<td class="small muted">' + (p.tags || []).slice(0, 3).join(' / ') + '</td>' +
      '<td class="small" style="white-space:nowrap">' + ((p.links || []).slice(0, 3).map((l) =>
        '<a href="' + esc(l.url) + '" target="_blank" rel="noopener" title="去' + esc(l.name) +
        '搜「' + esc(l.q) + '」" style="margin-right:8px;color:var(--brand)">' + esc(l.name) + '</a>').join('') || '—') +
      '</td></tr>';
  }).join('');

  const road = (d.roadmap || []).map((r, i) =>
    '<div class="kv"><span class="k">' + String(i + 1).padStart(2, '0') + ' ' + esc(r[0]) + '</span>' +
    '<span>' + esc(r[1]) + '</span><span class="small muted">' + (r[2] || []).length + ' 道索引题</span></div>').join('');

  $('#view').innerHTML = head('编程训练',
    '只做题目索引与跳转，不复制第三方题面，也不自建判题',
    '<button class="btn" id="b-sync-cf">同步 Codeforces</button> <button class="btn" id="b-sync-at">同步 AtCoder</button>') +
    '<div class="grid4" style="margin-bottom:14px">' +
      stat(total, '索引题目', '来自 ' + (stats.length || 0) + ' 个平台') +
      stat(topTags.length, '标签主题', topTags.slice(0, 3).join(' / ') || '—') +
      stat((d.roadmap || []).length, '训练专题', '按难度递进') +
      stat(last ? fmtTime(last) : '—', '最近同步', health) +
    '</div>' +
    '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>平台直达</h3>' +
      '<span class="r sub">这些站没有公开题库 API，点进去是它们的题库或搜索结果，题面在原站</span></div>' +
      '<div class="card-b"><div class="grid3">' +
      (d.platforms || []).map((p) =>
        '<div style="border:1px solid var(--line);border-radius:10px;padding:12px 14px">' +
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">' +
        '<b style="font-size:13.5px">' + esc(p.name) + '</b>' +
        '<span class="chip sm">' + esc(p.lang === "zh" ? "中文" : "EN") + '</span>' +
        (p.indexed ? '<span class="chip ok sm">已索引</span>' : '') + '</div>' +
        '<div class="small muted" style="margin-bottom:8px;line-height:1.5">' + esc(p.note) + '</div>' +
        '<a class="btn sm" href="' + esc(p.home) + '" target="_blank" rel="noopener">题库入口</a> ' +
        '<a class="btn sm ghost" href="' + esc((p.search || "").replace("{q}", "动态规划")) +
        '" target="_blank" rel="noopener">试搜一个</a></div>').join('') +
      '</div></div></div>' +
    '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>训练路线</h3>' +
      '<span class="r sub">按专题推进，点题目去代码平台刷</span></div><div class="card-b">' + road + '</div></div>' +
    '<div class="card"><div class="card-h"><h3>题目索引</h3>' +
      '<span class="r sub">按难度升序；外链打不开会标 blocked，不代表题目不存在</span></div>' +
      (rows ? '<table class="tb"><thead><tr><th></th><th>题目</th><th>难度</th><th>通过数</th><th>标签</th><th>同类题</th></tr></thead><tbody>' +
        rows + '</tbody></table>'
        : '<div class="empty"><b>还没有索引</b>点上面的「同步 Codeforces」拉一批回来。</div>') + '</div>';

  const sync = async (platform) => {
    try {
      const r = await api('/programming/sync', { method: 'POST', body: { platform } });
      toast('同步完成：新增 ' + r.added + ' 条，更新 ' + r.updated + ' 条（' + (HEALTH_CN[r.health] || r.health) + '）');
      render();
    } catch (e) { toast(e.message, 5000); }
  };
  $('#b-sync-cf').onclick = () => sync('codeforces');
  $('#b-sync-at').onclick = () => sync('atcoder');
}

/* ---------------------------------------------------------------- AI 模型中心 */
async function pageModels() {
  const [st, pv] = await Promise.all([api('/models'), api('/models/providers')]);
  const budget = st.budget || {};
  const used = Math.min(100, Math.round(((budget.spent_today || 0) / Math.max(0.01, budget.daily || 1)) * 100));

  const provRows = (st.providers || []).map((p) => {
    const state = p.breaker_open ? '<span class="chip bad">熔断中</span>'
      : p.tier === 'local' ? '<span class="chip ok">本机可用</span>'
      : p.configured ? '<span class="chip ok">已配置</span>' : '<span class="chip">未配置</span>';
    const pool = p.pool_remaining == null ? '—' : p.pool_remaining + ' 次';
    const tierTxt = p.tier === 'free' ? '平台免费额度' : p.tier === 'paid' ? '平台付费' : '本机';
    return '<tr><td><b>' + esc(p.name) + '</b><div class="small muted">' + esc(p.model) +
      ' · ' + esc(p.capabilities.join('/')) + '</div></td>' +
      '<td class="small">' + tierTxt + '</td><td class="num">' + esc(pool) + '</td>' +
      '<td>' + state + '</td></tr>';
  }).join('');

  const mineRows = (st.mine || []).map((r) => {
    const st2 = r.status === 'active' ? '<span class="chip ok">启用</span>' : '<span class="chip">已停用</span>';
    const ok = r.last_ok_at ? fmtTime(r.last_ok_at) : '—';
    const err = r.last_error ? '<div class="small" style="color:var(--bad)">' + esc(r.last_error.slice(0, 60)) + '</div>' : '';
    return '<tr><td><b>' + esc(r.label) + '</b><div class="small muted">' + esc(r.model) +
      ' · ' + esc(r.base_url) + '</div>' + err + '</td>' +
      '<td class="small">' + esc(r.masked) + '</td><td>' + st2 + '</td>' +
      '<td class="num small">' + (r.daily_cap ? '¥' + r.daily_cap : '不限') + '</td>' +
      '<td class="small muted">' + ok + '</td>' +
      '<td style="white-space:nowrap">' +
        '<button class="btn sm" data-test="' + r.id + '">测试</button> ' +
        '<button class="btn sm ghost" data-toggle="' + r.id + '">' + (r.status === 'active' ? '停用' : '启用') + '</button> ' +
        '<button class="btn sm Ghost" data-del="' + r.id + '">删除</button>' +
      '</td></tr>';
  }).join('');

  $('#view').innerHTML = head('AI 模型',
    '平台通道、我的 Key、本地模型三条路。Key 只在提交时发给后端，加密入库，页面只回显掩码。',
    '<button class="btn" id="b-add-cred">添加我的 Key</button>') +

    '<div class="grid2" style="align-items:start;margin-bottom:14px">' +
      '<div class="card"><div class="card-h"><h3>平台通道</h3><span class="r sub">费用由平台额度承担</span></div>' +
        '<table class="tb"><thead><tr><th>通道</th><th>类型</th><th class="num">剩余</th><th>状态</th></tr></thead>' +
        '<tbody>' + provRows + '</tbody></table>' +
        '<div class="notice" style="margin:12px 0 0">免费额度是供应商给的试用量，用完即停、不会自动转成付费；' +
        '付费通道必须显式配置 Key 且有日预算上限。</div>' +
      '</div>' +
      '<div class="card"><div class="card-h"><h3>今日费用</h3><span class="r sub">平台侧硬预算</span></div>' +
        '<div class="card-b">' +
          '<div style="display:flex;justify-content:space-between;align-items:baseline">' +
            '<b style="font-size:22px">¥' + (budget.spent_today || 0).toFixed(2) + '</b>' +
            '<span class="small muted">上限 ¥' + (budget.daily || 0).toFixed(2) + ' · 剩余 ¥' + (budget.left || 0).toFixed(2) + '</span>' +
          '</div>' +
          '<div class="bar" style="margin-top:8px"><i style="width:' + used + '%"></i></div>' +
          '<p class="small muted" style="margin-top:10px">超预算只影响付费通道，免费与本机通道照常；' +
          '所有调用都记在用量明细里，可按 request_id 追。</p>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<div class="card"><div class="card-h"><h3>我的模型（BYOK）</h3>' +
      '<span class="r sub">' + (st.mine || []).length + ' 个</span></div>' +
      ((st.mine || []).length ? '<table class="tb"><thead><tr><th>名称</th><th>密钥</th><th>状态</th>' +
        '<th class="num">日预算</th><th>最近成功</th><th></th></tr></thead><tbody>' + mineRows + '</tbody></table>'
        : '<div class="empty"><strong>还没有添加自己的 Key</strong>用你自己的模型账号跑出题与批改，费用记在你那边，平台不代付。</div>') +
    '</div>' +

    '<div class="card" style="margin-top:14px"><div class="card-h"><h3>任务路由</h3>' +
      '<span class="r sub">按任务选能力</span></div><div class="card-b">' +
      Object.keys(st.routes || {}).map((k) => '<div class="kv"><span class="k">' + esc(k) +
        '</span><span>需要 ' + esc((st.routes[k] || []).join(' + ')) + '</span></div>').join('') +
      '<p class="small muted" style="margin-top:10px">能力不匹配不路由：文本模型不接图片；不支持 JSON 的模型不接强结构化任务。' +
      '失败按 429 / 5xx 退避重试，连续三次失败熔断 2 分钟。</p></div></div>';

  $('#b-add-cred').onclick = () => credForm(pv.providers || []);

  $$('[data-test]').forEach((b) => b.onclick = async () => {
    b.disabled = true;
    b.textContent = '测试中…';
    try {
      const r = await api('/models/credentials/' + b.dataset.test + '/test', { method: 'POST', timeout: 40000 });
      toast('连接成功：' + (r.sample || 'ok').slice(0, 40));
    } catch (e) {
      toast(e.message, 7000);
    }
    render();
  });
  $$('[data-toggle]').forEach((b) => b.onclick = async () => {
    const cur = (st.mine || []).find((x) => String(x.id) === b.dataset.toggle);
    await api('/models/credentials/' + b.dataset.toggle,
      { method: 'PATCH', body: { status: cur && cur.status === 'active' ? 'disabled' : 'active' } });
    toast(cur && cur.status === 'active' ? '已停用' : '已启用');
    render();
  });
  $$('[data-del]').forEach((b) => b.onclick = () => {
    confirmBox('删除这个 Key？', '删除后无法恢复。已经用它跑过的记录会保留，但不会再被调用。', async () => {
      await api('/models/credentials/' + b.dataset.del, { method: 'DELETE' });
      toast('已删除');
      render();
    });
  });
}

function credForm(providers) {
  const opts = providers.map((p) => '<option value="' + p.provider_id + '" data-url="' + p.base_url +
    '" data-model="' + p.default_model + '">' + esc(p.name) + '</option>').join('') +
    '<option value="custom" data-url="" data-model="">自定义（OpenAI 兼容）</option>';
  const tasks = Object.keys((S.bootstrap && S.bootstrap.ai && S.bootstrap.ai.routes) || {});
  modal('添加我的模型',
    '<div class="field"><label>通道</label><select id="c-provider">' + opts + '</select></div>' +
    '<div class="field"><label>Base URL</label><input id="c-url" placeholder="https://…/v1"></div>' +
    '<div class="field"><label>模型名</label><input id="c-model" placeholder="deepseek-chat"></div>' +
    '<div class="field"><label>API Key</label><input id="c-secret" type="password" placeholder="只在提交时发给后端，加密入库"></div>' +
    '<div class="field"><label>日预算（元，0 = 不限）</label><input id="c-cap" type="number" step="0.1" value="0"></div>' +
    '<div class="field"><label>用途（不选 = 全部任务）</label><div id="c-tasks" style="display:flex;gap:12px;flex-wrap:wrap">' +
      tasks.map((t) => '<label class="small"><input type="checkbox" value="' + esc(t) + '"> ' + esc(t) + '</label>').join('') +
    '</div></div>' +
    '<div class="notice" style="margin-top:4px">远程地址必须 https；本地模型填 http://127.0.0.1:11434/v1。' +
    '内网 IP 与云元数据地址会被拒绝。</div>',
    '<button class="btn" data-close>取消</button><button class="btn primary" id="c-save">保存</button>');

  const sel = $('#c-provider');
  const sync = () => {
    const o = sel.options[sel.selectedIndex];
    $('#c-url').value = o.dataset.url || '';
    $('#c-model').value = o.dataset.model || '';
  };
  sel.onchange = sync;
  sync();
  $('#c-save').onclick = async () => {
    const body = {
      provider: sel.value,
      base_url: $('#c-url').value.trim(),
      model: $('#c-model').value.trim(),
      secret: $('#c-secret').value.trim(),
      daily_cap: Number($('#c-cap').value || 0),
      tasks: $$('#c-tasks input:checked').map((x) => x.value),
      label: ($('#c-model').value.trim() || '我的模型').slice(0, 24),
    };
    try {
      await api('/models/credentials', { method: 'POST', body });
      closeModal();
      toast('已保存，建议点一次「测试」确认能连通');
      render();
    } catch (e) {
      toast('保存失败：' + e.message, 6000);
    }
  };
}

/* ---------------------------------------------------------------- 词汇训练 */
let VQ = { cards: [], idx: 0, busy: false, stat: null, mode: 'due' };

async function pageVocab() {
  const [st, wd] = await Promise.all([api('/vocab/stats'), api('/vocab/words')]);
  VQ.stat = st;
  const plan = st.plan || {};
  const pct = (n) => Math.round((n / Math.max(1, st.learned)) * 100);
  const week = st.week || [];
  const maxN = Math.max(1, ...week.map((w) => w.n));

  $('#view').innerHTML = head('词汇训练',
    '双向背词：看英文答中文、看中文答英文。判定在服务端，答对答错都按间隔重复排下一次复习。',
    '<span class="qnav" style="display:inline-flex;gap:6px;margin-right:8px">' +
      // 内联样式兜底：这三个按钮曾因外层 flex 压缩被裁字，直接钉死
      '<button class="btn sm" data-vm="due" style="flex:none;min-width:58px;padding:0 12px">到期</button>' +
      '<button class="btn sm" data-vm="new" style="flex:none;min-width:58px;padding:0 12px">新词</button>' +
      '<button class="btn sm" data-vm="weak" style="flex:none;min-width:58px;padding:0 12px">薄弱</button></span>' +
    '<button class="btn" id="b-vocab-add">加入一批词</button><button class="btn primary" id="b-vocab-start">开始今日练习</button>') +

    '<div class="grid4" style="margin-bottom:14px">' +
      '<div class="card"><div class="card-b"><div class="small muted">词库</div>' +
        '<div style="font-size:24px;font-weight:600">' + st.pool + '</div>' +
        '<div class="small muted">个义项可用</div></div></div>' +
      '<div class="card"><div class="card-b"><div class="small muted">我的卡片</div>' +
        '<div style="font-size:24px;font-weight:600">' + st.learned + '</div>' +
        '<div class="small muted">双向计入</div></div></div>' +
      '<div class="card"><div class="card-b"><div class="small muted">今日待复习</div>' +
        '<div style="font-size:24px;font-weight:600">' + (plan.due || 0) + '</div>' +
        '<div class="small muted">新词 ' + (plan.new || 0) + ' · 薄弱 ' + (plan.weak || 0) + '</div></div></div>' +
      '<div class="card"><div class="card-b"><div class="small muted">已掌握</div>' +
        '<div style="font-size:24px;font-weight:600;color:var(--ok)">' + st.mastered + '</div>' +
        '<div class="small muted">掌握度 ≥ 0.8</div></div></div>' +
    '</div>' +

    '<div class="grid2" style="align-items:start">' +
      '<div class="card"><div class="card-h"><h3>练习</h3><span class="r sub" id="vq-pos">—</span></div>' +
        '<div class="card-b" id="vq-box"><div class="empty">点「开始今日练习」抽一批到期卡片。</div></div></div>' +
      '<div class="card"><div class="card-h"><h3>近七天</h3><span class="r sub">作答次数</span></div>' +
        '<div class="card-b">' +
          (week.length ? week.map((w) => '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">' +
            '<span class="small muted" style="width:76px">' + esc(w.d.slice(5)) + '</span>' +
            '<div class="bar" style="flex:1"><i style="width:' + Math.round((w.n / maxN) * 100) + '%"></i></div>' +
            '<span class="small" style="width:56px;text-align:right">' + w.n + ' 次 · 对 ' + (w.ok || 0) + '</span></div>').join('')
            : '<div class="empty">还没有练习记录。</div>') +
          '<p class="small muted" style="margin-top:10px">掌握度 = 间隔长度 + 连续正确 − 遗忘次数，' +
          '用于展示与抽题权重，不是「精准记忆预测」。</p>' +
        '</div></div>' +
    '</div>' +

    '<div class="card" style="margin-top:14px"><div class="card-h"><h3>词库</h3>' +
      '<span class="r"><input id="v-search" placeholder="搜单词或释义" style="width:180px"></span></div>' +
      '<div id="v-words" style="max-height:360px;overflow:auto">' +
        (wd.words || []).slice(0, 60).map((w) => {
          const syn = (w.links || []).filter((l) => l.relation === 'synonym').slice(0, 3)
            .map((l) => l.related);
          const fam = (w.links || []).filter((l) => l.relation === 'family').slice(0, 2)
            .map((l) => l.related);
          // 内联 onclick：这段列表会在多处被重新渲染，委托绑定容易丢
          return '<div class="kv" style="cursor:pointer" data-word="' + esc(w.word) + '"' +
            ' onclick="showVocabWord(this.dataset.word).catch(function(e){toast(e.message)})">' +
            '<span class="k">' + esc(w.word) + ' <span class="small muted">' + esc(w.pos || '') + '</span></span>' +
            '<span>' + esc(w.meaning) +
            (syn.length ? '<span class="small muted" style="display:block;margin-top:2px">近义 ' +
              esc(syn.join(' / ')) + '</span>' : '') +
            (fam.length ? '<span class="small muted" style="display:block;font-size:11px">词族 ' +
              esc(fam.join(' / ')) + '</span>' : '') +
            '</span></div>';
        }).join('') +
      '</div></div>';

  $$('#v-words [data-word]').forEach((el) => el.onclick = () => {
    showVocabWord(el.getAttribute('data-word')).catch((e) => toast(e.message));
  });
  $('#b-vocab-start').onclick = () => startVocab('due');
  $$('[data-vm]').forEach((b) => b.onclick = () => startVocab(b.getAttribute('data-vm')));
  $('#b-vocab-add').onclick = async () => {
    const r = await api('/vocab/cards', { method: 'POST', body: { exam_profile: 'cet4' } });
    toast('加入 ' + r.added + ' 张卡');
    render();
  };
  $('#v-search').oninput = async (e) => {
    const kw = e.target.value.trim();
    const d = await api('/vocab/words?q=' + encodeURIComponent(kw));
    $('#v-words').innerHTML = (d.words || []).slice(0, 80).map((w) =>
      '<div class="kv"><span class="k">' + esc(w.word) + ' <span class="small muted">' + esc(w.pos || '') +
      '</span></span><span>' + esc(w.meaning) + '</span></div>').join('');
  };
}

async function startVocab(mode) {
  VQ.mode = mode || 'due';
  const d = await api('/vocab/session?limit=20&mode=' + VQ.mode);
  if (!d.cards || !d.cards.length) {
    $('#vq-box').innerHTML = '<div class="empty"><strong>' + esc(d.empty || '现在没有到期的卡') +
      '</strong>换一批新词，或者明天再来。</div>';
    return;
  }
  VQ.cards = d.cards;
  VQ.idx = 0;
  renderVocabCard();
}

function renderVocabCard() {
  const c = VQ.cards[VQ.idx];
  if (!c) {
    $('#vq-box').innerHTML = '<div class="empty"><strong>这一批练完了</strong>去「词汇」页看今日统计，或再抽一批。</div>';
    $('#vq-pos').textContent = '完成';
    return;
  }
  $('#vq-pos').textContent = (VQ.idx + 1) + ' / ' + VQ.cards.length;
  const dirTxt = c.direction === 'cn2en' ? '看中文，写英文' : '看英文，写中文';
  const why = VQ.mode === 'new' ? '未练过' : VQ.mode === 'weak' ? '掌握度偏低' : '已到复习时间';
  const dueTxt = c.state && c.state.due_at ? ' · 到期 ' + fmtTime(c.state.due_at) : '';
  $('#vq-box').innerHTML =
    '<div class="small muted" style="margin-bottom:6px">' + dirTxt + ' · ' + esc(c.hint || '') +
      ' · <span class="chip">' + why + dueTxt + '</span></div>' +
    '<div style="font-size:20px;font-weight:600;margin:10px 0 14px">' + esc(c.prompt) + '</div>' +
    '<input id="vq-in" placeholder="在这里作答，回车提交" autocomplete="off" autofocus>' +
    '<div id="vq-fb" class="notice" style="margin-top:12px;display:none"></div>' +
    '<div style="margin-top:12px"><button class="btn primary" id="vq-go">提交</button></div>';
  const inp = $('#vq-in');
  inp.focus();
  inp.onkeydown = (e) => { if (e.key === 'Enter') submitVocab(); };
  $('#vq-go').onclick = submitVocab;
}


/** 一个词的画像：释义 + 同义/词族/形近 + 我这张卡到哪一步。 */
async function showVocabWord(word) {
  const d = await api('/vocab/word/' + encodeURIComponent(word));
  const block = (title, arr, hint) => {
    if (!arr || !arr.length) return '';
    return '<div style="margin-top:12px"><div class="small muted" style="margin-bottom:6px">' +
      esc(title) + (hint ? ' · ' + esc(hint) : '') + '</div><div>' +
      arr.slice(0, 18).map((x) => '<span class="chip" style="margin:0 6px 6px 0">' +
        esc(x.related) + (x.pos ? ' <span class="small muted">' + esc(x.pos) + '</span>' : '') +
        '</span>').join('') + '</div></div>';
  };
  const meanings = (d.senses || []).map((x) =>
    '<div class="kv"><span class="k">' + esc(x.pos || '') + '</span><span>' + esc(x.meaning) +
    (x.example ? '<span class="small muted" style="display:block">' + esc(x.example) + '</span>' : '') +
    '</span></div>').join('');
  modal('「' + word + '」· ' + esc(d.stage_cn || '陌生'),
    '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">' +
      '<span class="chip">' + esc(d.stage_cn) + '</span>' +
      '<span class="chip">记忆强度 ' + d.memory_strength + ' / 10</span>' +
      '<span class="chip">间隔 ' + d.stability + ' 天</span>' +
      '<span class="chip">' + d.card_count + ' 张卡</span></div>' +
    meanings + block('同义（来自 WordLink 词图）', d.links.synonym) +
    block('词族', d.links.family) + block('形近词', d.links.lookalike, '容易看混'),
    '<button class="btn" data-close>关闭</button>');
}

async function submitVocab() {
  if (VQ.busy) return;
  const c = VQ.cards[VQ.idx];
  const inp = $('#vq-in');
  if (!c || !inp) return;
  VQ.busy = true;
  try {
    const r = await api('/vocab/answer', { method: 'POST', body: { card_id: c.card_id, input: inp.value } });
    const fb = $('#vq-fb');
    fb.style.display = '';
    fb.className = 'notice ' + (r.correct ? '' : 'bad');
    fb.innerHTML = (r.correct ? '<b>答对了</b>' : '<b>没答对</b>') +
      (r.correct && r.matched && r.matched !== r.expected ? '（也可写作：' + esc(r.matched) + '）' : '') +
      '<div class="small" style="margin-top:4px">' +
      (r.correct ? '' : esc(r.hint) + ' · ') +
      (r.promoted ? '升到「' + esc(r.stage_cn) + '」 · ' : '阶段「' + esc(r.stage_cn) + '」 · ') +
      (r.correct ? '下次复习 +' + Math.max(1, Math.round(r.interval)) + ' 天'
                 : (r.interval < 1 ? '10 分钟后重现' : '明天再来')) +
      ' · 掌握度 ' + r.mastery + '</div>';
    VQ.idx += 1;
    setTimeout(renderVocabCard, r.correct ? 650 : 1700);
  } catch (e) {
    toast(e.message);
  }
  VQ.busy = false;
}
