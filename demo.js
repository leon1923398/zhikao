/* 静态演示版的"假后端"：所有 api() 调用改走内存，判分在浏览器里现算。
 * 只做读 + 考试作答 + 复核模拟；写操作（上传、批量出题、账号）返回解释性错误。 */
(function () {
  'use strict';
  const D = window.ZHIKAO_DATA || {};
  const RO = '静态演示版没有后端，这一步不生效。想真正上传和出题，跑本机 start.bat。';

  const S = {
    started: {},        // attemptId -> {paperId, startedAt, answers, marked}
    attempts: (D.attempts || []).map((a) => Object.assign({}, a)),
    balance: D.balance || 100,
    nextAttempt: 9000,
  };

  // ---------- 判分（与 engine 同口径，简化实现） ----------
  const norm = (s) => String(s == null ? '' : s)
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。；：、！？"'（）()《》【】,.;:!?]/g, '')
    .toLowerCase();

  function cover(text, points) {
    const t = norm(text);
    if (!t || !points || !points.length) return 0;
    let hit = 0;
    for (const p of points) if (t.includes(norm(p))) hit += 1;
    return hit / points.length;
  }

  function sim(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    const set = new Set(y.split(''));
    let same = 0;
    for (const ch of new Set(x.split(''))) if (set.has(ch)) same += 1;
    return same / Math.max(new Set(x.split('')).size, set.size);
  }

  function gradeOne(q, ans) {
    const full = q.score || 3;
    const got = ans == null ? '' : String(ans).trim();
    if (q.type === 'choice') {
      const mine = parseInt(got, 10);
      const hit = !isNaN(mine) && mine === q.answer_index;
      return { verdict: hit ? 'correct' : 'wrong', score: hit ? full : 0, full,
               feedback: hit ? '答案正确。' : '正确答案是「' + (q.options || [])[q.answer_index] + '」。' };
    }
    if (q.type === 'judge') {
      const hit = got === String(q.answer);
      return { verdict: hit ? 'correct' : 'wrong', score: hit ? full : 0, full,
               feedback: hit ? '判断正确。' : '正确答案是「' + (q.answer === 'T' ? '正确' : '错误') + '」。' };
    }
    if (q.type === 'blank') {
      if (!got) return { verdict: 'wrong', score: 0, full, feedback: '未作答。正确答案是「' + q.answer + '」。' };
      const a = norm(q.answer), m = norm(got);
      let sc = 0;
      if (a === m) sc = full;
      else if (a.includes(m) || m.includes(a)) sc = Math.round(full * 0.9 * 2) / 2;
      else if (sim(a, m) >= 0.75) sc = Math.round(full * 0.6 * 2) / 2;
      else if (sim(a, m) >= 0.5) sc = Math.round(full * 0.3 * 2) / 2;
      return { verdict: sc >= full ? 'correct' : (sc > 0 ? 'partial' : 'wrong'), score: sc, full,
               feedback: sc >= full ? '与标准答案一致。' : '参考答案是「' + q.answer + '」，你这版只拿到部分分。' };
    }
    // 简答
    const kps = q.key_points || [];
    if (!got) return { verdict: 'wrong', score: 0, full, hit: [], miss: kps, feedback: '未作答。参考答案见下方。' };
    if (!kps.length) {
      const s = sim(got, q.answer || '');
      const sc = Math.round(full * s * 2) / 2;
      return { verdict: sc >= full * 0.85 ? 'correct' : (sc > 0 ? 'partial' : 'wrong'), score: sc, full,
               hit: [], miss: [], feedback: '这题没有评分要点，按与参考答案的相似度估算（' + Math.round(s * 100) + '%）。' };
    }
    const hit = kps.filter((p) => norm(got).includes(norm(p)));
    const miss = kps.filter((p) => !hit.includes(p));
    const raw = 0.72 * cover(got, kps) + 0.28 * sim(got, q.answer || '');
    const sc = Math.round(full * raw * 2) / 2;
    return {
      verdict: sc >= full * 0.85 ? 'correct' : (sc > 0 ? 'partial' : 'wrong'), score: sc, full, hit, miss,
      feedback: '命中 ' + hit.length + '/' + kps.length + ' 个要点' + (miss.length ? '，遗漏：' + miss.join('、') : '') + '。',
    };
  }

  function gradePaper(paper, answers) {
    const items = []; let score = 0; let fullAll = 0;
    const byType = {};
    paper.questions.forEach((q, i) => {
      const g = gradeOne(q, answers[q.id]);
      score += g.score; fullAll += g.full;
      const t = q.type;
      byType[t] = byType[t] || { n: 0, score: 0, full: 0 };
      byType[t].n += 1; byType[t].score += g.score; byType[t].full += g.full;
      // 与后端 grade.py 的 item 同构：扁平字段，前端按 it.type / it.mine / it.answer 读
      items.push(Object.assign({}, q, {
        no: i + 1, qid: q.id, type: q.type, stem: q.stem, options: q.options || [],
        answer: q.answer, answer_index: q.answer_index, explain: q.explain || '',
        key_points: q.key_points || [], dimension: q.dimension || '未标注',
        mine: answers[q.id] == null ? '' : answers[q.id],
      }, g));
    });
    const ratio = fullAll ? score / fullAll : 0;
    return {
      score: Math.round(score * 10) / 10, full: fullAll, ratio,
      level: ratio >= 0.85 ? '优秀' : ratio >= 0.7 ? '良好' : ratio >= 0.6 ? '及格' : '待加强',
      comment: ratio >= 0.85 ? '掌握得不错，保持。' : ratio >= 0.6 ? '基本过关，错题再过一遍。' : '建议先回到材料，把定义和分类重新梳理一遍。',
      items, by_type: byType,
      wrong_count: items.filter((x) => x.verdict !== 'correct').length,
    };
  }

  // ---------- 路由 ----------
  function nope(path) {
    const e = new Error(RO);
    e.status = 0; e.data = { ok: false, error: RO };
    throw e;
  }

  const paperOf = (id) => (D.papers || []).find((p) => p.id === Number(id));

  // 与真实后端一致：开考下发的题面不带答案与解析
  function stripAnswer(qs) {
    return (qs || []).map((q) => ({
      id: q.id, type: q.type, stem: q.stem, options: q.options || [],
      score: q.score, kp_id: q.kp_id, kp_name: q.kp_name, dimension: q.dimension,
    }));
  }
  const attemptOf = (id) => S.attempts.find((a) => a.id === Number(id));

  function api(path, opts) {
    const method = (opts && opts.method) || 'GET';
    const body = opts && opts.body ? (typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body) : {};
    const [rawPath, qs] = path.split('?');
    const q = new URLSearchParams(qs || '');

    if (rawPath === '/auth/me') return { ok: true, user: D.user, balance: S.balance,
      ai: { available: false, provider: 'local' },
      caps: { docx: true, pdf: true, pptx: true, xlsx: true, ocr: 'windows' } };
    if (rawPath === '/bootstrap') return {
      ok: true, user: D.user, balance: S.balance, ai: { available: false, provider: 'local' },
      caps: { docx: true, pdf: true, pptx: true, xlsx: true, ocr: 'windows' },
      counts: { materials: (D.materials || []).length, questions: (D.questions || []).length,
                published: (D.questions || []).filter((x) => x.status === 'published').length,
                papers: (D.papers || []).length, attempts: S.attempts.length,
                kps: (D.kps || []).length },
      recent: S.attempts.slice(0, 5).map((a) => {
        const p = (D.papers || []).find((x) => x.id === a.paper_id) || {};
        return Object.assign({}, a, { title: p.title || '演示试卷', total_score: p.total_score,
                                      full_score: a.full_score || p.total_score });
      }),
    };
    if (rawPath === '/auth/logout') return { ok: true };

    if (rawPath === '/materials') return { ok: true, materials: D.materials || [] };
    if (rawPath.startsWith('/materials/')) return { ok: true, material: (D.materials || [])[0] };
    if (rawPath === '/kps') return { ok: true, kps: D.kps || [] };

    if (rawPath === '/questions') {
      const st = q.get('status');
      let list = D.questions || [];
      if (st) list = list.filter((x) => x.status === st);
      return { ok: true, questions: list };
    }
    if (rawPath.startsWith('/questions/')) {
      const id = Number(rawPath.split('/')[2]);
      return { ok: true, question: (D.questions || []).find((x) => x.id === id) };
    }
    if (rawPath === '/questions/generate' || rawPath === '/questions/publish-all' || rawPath === '/questions/dedupe') nope(rawPath);


    // ---- AI 模型中心（只读演示：写操作会提示需要完整版）
    if (rawPath === '/models') {
      return { ok: true,
        providers: [
          { provider_id: 'ark', name: '火山方舟（免费额度）', tier: 'free',
            model: 'doubao-seed-1-6-250615', capabilities: ['text', 'json'],
            configured: false, pool_remaining: 50, breaker_open: false },
          { provider_id: 'deepseek', name: 'DeepSeek', tier: 'paid', model: 'deepseek-chat',
            capabilities: ['text', 'json'], configured: false, pool_remaining: null, breaker_open: false },
          { provider_id: 'openai', name: 'OpenAI', tier: 'paid', model: 'gpt-4o-mini',
            capabilities: ['text', 'json', 'vision'], configured: false, pool_remaining: null, breaker_open: false },
          { provider_id: 'ollama', name: '本地 Ollama', tier: 'local', model: 'qwen2.5:7b',
            capabilities: ['text', 'json'], configured: true, pool_remaining: null, breaker_open: false },
        ],
        budget: { daily: 2, spent_today: 0, left: 2 },
        routes: { question_generate: ['text', 'json'], question_review: ['text', 'json'],
                  grade_subjective: ['text', 'json'], explain: ['text'], ocr_layout: ['vision'] },
        any_available: true,
        mine: [{ id: 1, provider: 'deepseek', label: '我的 DeepSeek',
                 base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
                 masked: 'sk-••••••0xyz', capabilities: ['text', 'json'],
                 tasks: [], daily_cap: 1.5, status: 'active', priority: 10,
                 created_at: S.now, last_used_at: null, last_ok_at: null, last_error: null }],
        byok_spent_today: 0 };
    }
    if (rawPath === '/models/providers') {
      return { ok: true, providers: [
        { provider_id: 'ark', name: '火山方舟（免费额度）', base_url: 'https://ark.cn-beijing.volces.com/api/v3',
          default_model: 'doubao-seed-1-6-250615', tier: 'free', capabilities: ['text', 'json'] },
        { provider_id: 'deepseek', name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1',
          default_model: 'deepseek-chat', tier: 'paid', capabilities: ['text', 'json'] },
        { provider_id: 'openai', name: 'OpenAI', base_url: 'https://api.openai.com/v1',
          default_model: 'gpt-4o-mini', tier: 'paid', capabilities: ['text', 'json', 'vision'] },
        { provider_id: 'ollama', name: '本地 Ollama', base_url: 'http://127.0.0.1:11434/v1',
          default_model: 'qwen2.5:7b', tier: 'local', capabilities: ['text', 'json'] },
      ] };
    }
    if (rawPath === '/papers') return {
      ok: true,
      papers: (D.papers || []).map((p) => Object.assign({}, p, {
        count: (p.questions || []).length,
        total_score: p.total_score,
      })),
    };
    if (rawPath === '/attempts') return {
      ok: true,
      attempts: S.attempts.map((a) => {
        const p = (D.papers || []).find((x) => x.id === a.paper_id) || {};
        return Object.assign({}, a, { title: p.title || '演示试卷', count: (p.questions || []).length });
      }),
    };
    if (rawPath.startsWith('/papers/')) {
      const parts = rawPath.split('/');
      const p = paperOf(parts[2]);
      if (!p) { const e = new Error('试卷不存在'); e.status = 404; e.data = { ok: false, error: '试卷不存在' }; throw e; }
      if (parts[3] === 'start') {
        const id = S.nextAttempt++;
        const now = Date.now();
        const a = { id, paper_id: p.id, status: 'ongoing', score: null, full_score: null,
                    started_at: now, ends_at: now + (p.duration || 30) * 60000,
                    total_score: p.total_score, duration: p.duration,
                    answers: {}, paper: p };
        S.attempts.unshift(a);
        return { ok: true, attempt: a, questions: stripAnswer(p.questions), title: p.title };
      }
      return { ok: true, paper: p };
    }

    if (rawPath.startsWith('/attempts/')) {
      const parts = rawPath.split('/');
      const id = Number(parts[2]);
      let a = attemptOf(id);
      if (parts[3] === 'answers' && method === 'PUT') {
        if (a) a.answers = Object.assign({}, a.answers, body.answers || body || {});
        return { ok: true };
      }
      if (parts[3] === 'submit') {
        const p = paperOf(a.paper_id);
        const answers = Object.assign({}, a.answers, body.answers || {});
        a.answers = answers;
        a.result = gradePaper(p, answers);
        a.score = a.result.score; a.full_score = a.result.full;
        a.status = 'submitted'; a.submitted_at = Date.now();
        return { ok: true, score: a.result.score, full: a.result.full, ratio: a.result.ratio,
                 result: a.result, attempt: a };
      }
      if (parts[3] === 'result') {
        if (!a.result) {
          const p = paperOf(a.paper_id);
          a.result = gradePaper(p, a.answers || {});
        }
        return { ok: true, score: a.result.score, full: a.result.full, ratio: a.result.ratio,
                 result: a.result, attempt: a };
      }
      if (parts[3] === 'review') {
        const it = (a.result.items || []).find((x) => Number(x.qid || x.id) === Number(body.question_id));
        if (!it) { const e = new Error('题目不在这次作答里'); e.status = 400; e.data = { ok: false, error: '题目不在这次作答里' }; throw e; }
        const sc = Math.max(0, Math.min(it.full, Number(body.score) || 0));
        a.result.score = Math.round((a.result.score - it.score + sc) * 10) / 10;
        it.score = sc; it.manual = true;
        a.result.ratio = a.result.full ? a.result.score / a.result.full : 0;
        a.score = a.result.score;
        return { ok: true, result: a.result };
      }
      if (!a) { const e = new Error('考试不存在'); e.status = 404; e.data = { ok: false, error: '考试不存在' }; throw e; }
      const p = paperOf(a.paper_id) || { questions: [], title: '演示试卷' };
      return { ok: true, attempt: a, questions: stripAnswer(p.questions), saved: a.answers || {},
               title: p.title, paper: p, result: a.result || null };
    }

    if (rawPath === '/quota') return {
      ok: true, balance: S.balance, spent: {},
      ledger: (D.ledger || []).map((x) => ({ task_type: x.task_type, delta: x.delta,
                                             balance_after: x.balance_after, note: x.note, created_at: x.created_at })),
      price: D.price || { parse: 3, generate: 5, grade_per_q: 1 },
    };
    if (rawPath === '/usage') return { ok: true, jobs: [], summary: { calls: 0, tokens: 0 } };
    if (rawPath === '/invites') return { ok: true, invites: [] };

    if (rawPath === '/learn/mastery' || rawPath === '/learn/wrong' || rawPath.startsWith('/learn/variants')) {
      const done = S.attempts.filter((a) => a.status === 'submitted' && a.result);
      const dims = {}, wrong = [];
      done.forEach((a) => {
        (a.result.items || []).forEach((it) => {
          const d = (it.question && it.question.dimension) || '未标注';
          dims[d] = dims[d] || { score: 0, full: 0, n: 0 };
          dims[d].score += it.score; dims[d].full += it.full; dims[d].n += 1;
          if (it.verdict !== 'correct') wrong.push({ question: it.question, attempt_id: a.id, score: it.score, full: it.full });
        });
      });
      if (rawPath === '/learn/wrong') return { ok: true, wrong: wrong.slice(0, 30) };
      if (rawPath.startsWith('/learn/variants')) return { ok: true, variants: (D.questions || []).slice(0, 5) };
      return {
        ok: true,
        dimensions: Object.keys(dims).map((k) => ({ name: k, score: dims[k].score, full: dims[k].full,
                                                    n: dims[k].n, ratio: dims[k].full ? dims[k].score / dims[k].full : 0 })),
        attempts: done.length,
      };
    }

    if (rawPath.startsWith('/export/')) {
      return { ok: true, markdown: '# 导出不可用\n\n静态演示版不导出文件。', filename: 'demo.md' };
    }

    if (rawPath.startsWith('/tasks/')) return { ok: true, task: { id: 0, status: 'done', progress: 100 } };
    nope(rawPath);
  }

  window.ZHIKAO_DEMO = { isDemo: true, api, data: D };
})();
