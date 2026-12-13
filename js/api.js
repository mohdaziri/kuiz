/* =====================================================================
 * KuizLive MITI — API pelanggan (menggantikan Apps Script / Google Sheet)
 * Data disimpan dalam Firebase Realtime Database (struktur JSON).
 * Fail ini tidak bergantung pada pelayar; ia menerima "adapter" Firebase.
 * ===================================================================== */
(function (global) {
  'use strict';

  var SAFE_PIN_CHARS = 'ACDEFHJKMNPRTUVWXY3479';
  var ANSWER_GRACE_MS = 1500;
  var REVEAL_SEC = 8;
  var EXAM_GRACE_MS = 60000;
  var DEFAULT_LIKERT = ['Tidak Setuju', 'Kurang Setuju', 'Sederhana Setuju', 'Setuju', 'Amat Setuju'];
  var DEFAULT_CFG = { phase: 'PRA', timeLimitMin: 0, postSet: 'A', shuffleQ: true, shuffleOpt: true, showAnswers: false, likert: DEFAULT_LIKERT };
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function createKuizApi(fb, appCfg, role) {
    var DOMAIN = (appCfg && appCfg.allowedDomain) || '@miti.gov.my';
    var LICENSE_DAYS = (appCfg && appCfg.defaultLicenseDays) || 365;
    var MAX_CONCURRENT = (appCfg && appCfg.maxConcurrentSessions) || 15;
    var isAdminPage = (role === 'admin');

    // ------------------------------------------------------------------
    // Utiliti
    // ------------------------------------------------------------------
    function normPin(v) { return (v === null || v === undefined ? '' : String(v)).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
    function emailKey(e) { return String(e || '').toLowerCase().trim().replace(/[.#$\[\]\/]/g, ','); }
    function str(v, n) { return (v === null || v === undefined ? '' : String(v)).trim().slice(0, n || 200); }
    function now() { return fb.now(); }
    function uid() { var u = fb.user(); return u ? u.uid : ''; }
    function newId(prefix) { return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
    function fmtDate(ms) {
      var d = new Date(ms || 0);
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }
    function fmtDateTime(ms) {
      var d = new Date(ms || 0);
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    function shuffle(a) {
      for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
      return a;
    }
    function parseCfg(c) {
      var o = {};
      Object.keys(DEFAULT_CFG).forEach(function (k) { o[k] = DEFAULT_CFG[k]; });
      Object.keys(c || {}).forEach(function (k) { o[k] = c[k]; });
      o.phase = o.phase === 'PASCA' ? 'PASCA' : 'PRA';
      o.postSet = o.postSet === 'B' ? 'B' : 'A';
      o.timeLimitMin = Math.max(0, Math.min(600, parseInt(o.timeLimitMin, 10) || 0));
      o.shuffleQ = o.shuffleQ !== false;
      o.shuffleOpt = o.shuffleOpt !== false;
      o.showAnswers = o.showAnswers === true;
      if (!Array.isArray(o.likert) || o.likert.length !== 5) o.likert = DEFAULT_LIKERT.slice();
      o.likert = o.likert.map(function (l, i) { return str(l, 40) || DEFAULT_LIKERT[i]; });
      return o;
    }
    function sortedQuestions(qObj) {
      return Object.keys(qObj || {}).map(function (id) {
        var q = qObj[id] || {};
        return { id: id, order: q.order || 0, text: q.text || '', A: q.A || '', B: q.B || '', C: q.C || '', D: q.D || '', time: parseInt(q.time, 10) || 20, set: q.set === 'B' ? 'B' : 'A' };
      }).sort(function (a, b) { return (a.order - b.order) || (a.id < b.id ? -1 : 1); });
    }
    function scorePoints(answer, correct, remainingMs, totalMs) {
      if (!answer || answer !== correct) return 0;
      var ratio = Math.max(0, Math.min(1, remainingMs / Math.max(1, totalMs)));
      return 500 + Math.round(ratio * 500);
    }
    // Firebase boleh memulangkan tatasusunan sebagai objek {0:..,1:..}
    function toArr(v) {
      if (Array.isArray(v)) return v.filter(function (x) { return x !== undefined && x !== null; });
      if (!v || typeof v !== 'object') return [];
      return Object.keys(v).sort(function (a, b) { return a - b; }).map(function (k) { return v[k]; });
    }
    function normRec(rec) {
      if (!rec) return rec;
      rec.order = toArr(rec.order);
      var perms = {};
      Object.keys(rec.perms || {}).forEach(function (k) { perms[k] = toArr(rec.perms[k]); });
      rec.perms = perms;
      return rec;
    }
    function isPermissionError(e) { return /permission|PERMISSION_DENIED/i.test(String(e && (e.code || e.message || e))); }
    function fail(msg) { return { success: false, message: msg }; }

    // ------------------------------------------------------------------
    // Cache masa nyata (pendengar Firebase) bagi setiap sesi
    // ------------------------------------------------------------------
    var watches = {};
    function watch(pin) {
      if (watches[pin]) return watches[pin].ready;
      var w = { data: { meta: undefined, state: undefined, questions: undefined, players: undefined, reveal: undefined, indPts: undefined, counters: undefined }, unsub: [] };
      watches[pin] = w;
      var keys = ['meta', 'state', 'questions', 'players', 'reveal', 'indPts', 'counters'];
      var pending = keys.length;
      w.ready = new Promise(function (resolve) {
        keys.forEach(function (k) {
          var done = false;
          var finish = function () { if (!done) { done = true; pending--; if (pending === 0) resolve(); } };
          try {
            w.unsub.push(fb.on('sessions/' + pin + '/' + k, function (val) { w.data[k] = val; finish(); }, function () { w.data[k] = null; finish(); }));
          } catch (e) { w.data[k] = null; finish(); }
        });
      });
      return w.ready;
    }
    async function cacheOf(pin) {
      await watch(pin);
      return watches[pin].data;
    }
    // Ambil semula terus dari pangkalan data (selepas tindakan pentadbir)
    async function refreshCache(pin, parts) {
      await watch(pin);
      var d = watches[pin].data;
      await Promise.all((parts || ['meta', 'state', 'questions', 'players']).map(function (k) {
        return fb.get('sessions/' + pin + '/' + k).then(function (v) { d[k] = v; }).catch(function () {});
      }));
      return d;
    }

    function buildState(pin, d) {
      var m = d.meta;
      if (!m) return null;
      var st = d.state || {};
      var cfg = parseCfg(m.config);
      var qs = sortedQuestions(d.questions);
      var isAssessment = m.moduleType !== 'KUIZ_LIVE';
      var isInd = m.controlMode === 'INDIVIDU';
      var round = st.round || '';

      var quiz = {
        pin: pin, title: m.title || '', moduleType: m.moduleType || 'KUIZ_LIVE', status: st.status || 'LOBI',
        currentQIndex: st.qIndex || 1, controlMode: m.controlMode || 'MANUAL', bufferSec: parseInt(m.bufferSec, 10) || 5,
        maxPlayers: parseInt(m.maxPlayers, 10) || 60, qStartTime: st.qStartAt || 0, pausedRemMs: st.pausedRemMs || 0, config: cfg
      };

      var lb = [];
      if (!isAssessment) {
        var pts = (isInd && d.indPts && d.indPts[round]) ? d.indPts[round] : {};
        Object.keys(d.players || {}).forEach(function (id) {
          var p = d.players[id] || {};
          var score = parseInt(p.score, 10) || 0;
          var answered = parseInt(p.answered, 10) || 0;
          if (isInd) {
            var mine = pts[id] || {};
            score = 0; answered = 0;
            Object.keys(mine).forEach(function (q) { score += (parseInt(mine[q], 10) || 0); answered++; });
          }
          lb.push({ id: id, name: p.name || '', avatar: p.avatar || '🦊', division: p.division || '-', position: p.position || '-', hasDetails: !!p.hasDetails, score: score, answered: answered, joinedAt: p.joinedAt || 0 });
        });
        lb.sort(function (a, b) { return (b.score - a.score) || (a.joinedAt - b.joinedAt); });
      }

      var question = null;
      if (!isAssessment && !isInd) {
        var cur = qs[quiz.currentQIndex - 1];
        if (cur) {
          var rv = (d.reveal && d.reveal[round] && d.reveal[round][cur.id]) || null;
          question = { index: quiz.currentQIndex, id: cur.id, text: cur.text, options: { A: cur.A, B: cur.B, C: cur.C, D: cur.D }, time: cur.time,
            correct: rv ? rv.correct : '', dist: rv ? rv.dist : null };
        }
      }

      var state = { quiz: quiz, serverNow: now(), totalQuestions: qs.length, question: question, leaderboard: lb };
      if (isAssessment) {
        var c = d.counters || {};
        state.assessment = m.moduleType === 'PENILAIAN_PENGETAHUAN'
          ? { phase: cfg.phase, started: c['start_' + cfg.phase] || 0, submitted: c['sub_' + cfg.phase] || 0 }
          : { submitted: c.survey || 0 };
      }
      return state;
    }

    async function getSessionState(pin) {
      pin = normPin(pin);
      if (pin.length !== 6) return null;
      var d = await cacheOf(pin);
      if (!d.meta) return null;
      if (isAdminPage && d.meta.ownerUid === uid()) {
        try { await hostTick(pin); } catch (e) { if (global.console) console.warn('hostTick', e); }
      }
      return buildState(pin, watches[pin].data);
    }

    async function checkPinCategory(pin) {
      pin = normPin(pin);
      if (pin.length !== 6) return { found: false };
      var st = await getSessionState(pin);
      if (!st) return { found: false, message: 'PIN Sesi tidak dijumpai.' };
      return { found: true, pin: pin, title: st.quiz.title, moduleType: st.quiz.moduleType, controlMode: st.quiz.controlMode,
        status: st.quiz.status, totalQuestions: st.totalQuestions, phase: st.quiz.config.phase, timeLimitMin: st.quiz.config.timeLimitMin, corrected: false };
    }

    // ==================================================================
    // PESERTA — KUIZ LIVE
    // ==================================================================
    async function joinAgencySession(pin, displayName, division, position, avatar, guestEmail) {
      pin = normPin(pin);
      var me = uid();
      if (!me) return fail('Sambungan belum sedia. Sila muat semula halaman.');
      var d = await cacheOf(pin);
      if (!d.meta) return fail('PIN Sesi "' + pin + '" tidak dijumpai. Sila semak semula 6 aksara PIN.');
      if (d.meta.moduleType !== 'KUIZ_LIVE') return fail('Sesi ini ialah borang penilaian. Sila muat semula halaman dan masukkan PIN sekali lagi.');
      var st = d.state || {};
      var isInd = d.meta.controlMode === 'INDIVIDU';
      if (isInd && st.status === 'TAMAT') return fail('Sesi "' + d.meta.title + '" telah ditutup oleh pentadbir.');

      var name = str(displayName, 40);
      if (!name) return fail('Sila masukkan nama anda.');
      avatar = str(avatar, 8).replace(/[<>"'&]/g, '') || '🦊';
      var players = d.players || {};
      var existing = players[me];
      var taken = Object.keys(players).some(function (id) { return id !== me && String((players[id] || {}).name || '').toLowerCase() === name.toLowerCase(); });
      if (taken) return fail('Nama "' + name + '" telah digunakan oleh peserta lain dalam sesi ini. Sila tambah sesuatu untuk membezakan (contoh: "' + name + ' BTM").');
      var maxP = parseInt(d.meta.maxPlayers, 10) || 60;
      if (!existing && Object.keys(players).length >= maxP) return fail('Kapasiti peserta bagi sesi ini telah penuh (' + maxP + ' peserta).');

      try {
        if (existing) {
          await fb.update(objPrefix('sessions/' + pin + '/players/' + me, { name: name, avatar: avatar }));
        } else {
          await fb.set('sessions/' + pin + '/players/' + me, { name: name, avatar: avatar, division: str(division, 80) || '-', position: str(position, 80) || '-', joinedAt: fb.TS, score: 0, answered: 0 });
        }
        var em = str(guestEmail, 100).toLowerCase();
        if (em && EMAIL_RE.test(em)) await fb.update(objPrefix('sessions/' + pin + '/playerInfo/' + me, { email: em }));
      } catch (e) {
        return fail('Pendaftaran tidak berjaya: ' + (e.message || e));
      }
      var info = existing || {};
      return {
        success: true, playerId: me, email: (str(guestEmail, 100) || '-'), name: name, quizTitle: d.meta.title, moduleType: d.meta.moduleType,
        controlMode: d.meta.controlMode || 'MANUAL', status: st.status || 'LOBI', quizPin: pin,
        answeredCount: isInd ? countIndAnswered(d, me) : (parseInt(info.answered, 10) || 0),
        totalQuestions: Object.keys(d.questions || {}).length, hasDetails: !!info.hasDetails
      };
    }
    function countIndAnswered(d, me) {
      var r = (d.state || {}).round;
      return Object.keys(((d.indPts || {})[r] || {})[me] || {}).length;
    }
    function objPrefix(base, obj) {
      var o = {};
      Object.keys(obj).forEach(function (k) { o[base + '/' + k] = obj[k]; });
      return o;
    }

    // Mod Kumpulan: hantar jawapan (tulis-sekali, masa pelayan). Tiada markah didedahkan di sini.
    async function submitParticipantResponse(pin, playerId, qIndex, answer) {
      pin = normPin(pin);
      qIndex = parseInt(qIndex, 10);
      answer = str(answer, 1).toUpperCase();
      var d = await cacheOf(pin);
      if (!d.meta) return fail('Sesi tidak dijumpai.');
      if (d.meta.controlMode === 'INDIVIDU') return fail('Sesi ini dalam Mod Individu. Sila muat semula halaman.');
      var st = d.state || {};
      var q = sortedQuestions(d.questions)[qIndex - 1];
      if (!q) return fail('Soalan tidak dijumpai.');
      if (st.status !== 'AKTIF' || st.qid !== q.id) return { success: true, received: false, late: true };
      var path = 'sessions/' + pin + '/answers/' + st.round + '/' + q.id + '/' + uid();
      try {
        await fb.set(path, { a: answer, at: fb.TS });
        return { success: true, received: true, late: false };
      } catch (e) {
        if (!isPermissionError(e)) throw e;
        var mine = await fb.get(path).catch(function () { return null; });
        if (mine) return { success: true, received: true, duplicate: true };
        return { success: true, received: false, late: true };
      }
    }

    async function getMyResult(pin, playerId, qIndex) {
      pin = normPin(pin);
      qIndex = parseInt(qIndex, 10);
      var d = await cacheOf(pin);
      var st = d.state || {};
      var q = sortedQuestions(d.questions)[qIndex - 1];
      if (!q) return fail('Soalan tidak dijumpai.');
      var rv = d.reveal && d.reveal[st.round] && d.reveal[st.round][q.id];
      if (!rv) return { success: true, pending: true, waitMs: 900 };
      var me = (rv.results || {})[uid()] || null;
      var answered = !!(me && me.a);
      return {
        success: true, qIndex: qIndex, answered: answered, late: false, answer: answered ? me.a : '',
        isCorrect: answered && me.a === rv.correct, points: me ? (me.p || 0) : 0, totalScore: me ? (me.t || 0) : ((d.players && d.players[uid()] && d.players[uid()].score) || 0),
        correctAnswer: rv.correct, correctText: rv.correctText || '', rank: me ? (me.r || 0) : 0, totalPlayers: rv.n || 0
      };
    }

    async function updatePlayerDetails(pin, playerId, details) {
      pin = normPin(pin);
      details = details || {};
      var name = str(details.name, 80), email = str(details.email, 100).toLowerCase();
      if (!name) return fail('Sila isi Nama Penuh.');
      if (!EMAIL_RE.test(email)) return fail('Sila isi alamat e-mel yang sah.');
      var me = uid();
      var up = {};
      up['sessions/' + pin + '/playerInfo/' + me] = { fullName: name, email: email, division: str(details.division, 80) || '-', position: str(details.position, 80) || '-', at: fb.TS };
      up['sessions/' + pin + '/players/' + me + '/hasDetails'] = true;
      await fb.update(up);
      return { success: true };
    }

    // ==================================================================
    // PESERTA — KUIZ LIVE MOD INDIVIDU (markah disahkan oleh peraturan keselamatan)
    // ==================================================================
    async function individuGetQuestion(pin) {
      pin = normPin(pin);
      var d = await cacheOf(pin);
      if (!d.meta) return fail('Sesi tidak dijumpai.');
      if (d.meta.controlMode !== 'INDIVIDU') return fail('Sesi ini bukan Mod Individu. Sila muat semula halaman.');
      var st = d.state || {};
      if (st.status !== 'AKTIF') return { success: true, closed: true, status: st.status };
      var qs = sortedQuestions(d.questions);
      var me = uid();
      var base = 'sessions/' + pin + '/ind/' + st.round + '/' + me;
      var mineAns = (await fb.get(base + '/ans').catch(function () { return null; })) || {};
      var idx = -1;
      for (var i = 0; i < qs.length; i++) { if (!mineAns[qs[i].id]) { idx = i; break; } }
      if (idx === -1) return { success: true, done: true, answeredCount: qs.length, total: qs.length };
      var q = qs[idx];
      var start = await fb.get(base + '/starts/' + q.id).catch(function () { return null; });
      if (!start) {
        try { await fb.set(base + '/starts/' + q.id, fb.TS); } catch (e) { /* mungkin sudah wujud */ }
        start = await fb.get(base + '/starts/' + q.id);
      }
      var totalMs = q.time * 1000;
      return {
        success: true, qIndex: idx + 1, total: qs.length, moduleType: d.meta.moduleType,
        remainingMs: Math.max(0, totalMs - (now() - start)),
        question: { index: idx + 1, text: q.text, options: { A: q.A, B: q.B, C: q.C, D: q.D }, time: q.time }
      };
    }

    async function submitIndividuAnswer(pin, playerId, qIndex, answer) {
      pin = normPin(pin);
      qIndex = parseInt(qIndex, 10);
      answer = str(answer, 1).toUpperCase();
      var d = await cacheOf(pin);
      var st = d.state || {};
      if (st.status !== 'AKTIF') return { success: false, closed: true, message: 'Sesi telah ditutup oleh pentadbir.' };
      var qs = sortedQuestions(d.questions);
      var q = qs[qIndex - 1];
      if (!q) return fail('Soalan tidak dijumpai.');
      var me = uid();
      var base = 'sessions/' + pin + '/ind/' + st.round + '/' + me;
      var existing = await fb.get(base + '/ans/' + q.id).catch(function () { return null; });
      var dup = !!existing;
      if (!dup) {
        try {
          await fb.set(base + '/ans/' + q.id, { a: answer || '-', at: fb.TS });
        } catch (e) {
          if (!isPermissionError(e)) throw e;
          dup = true;
        }
      }
      var rec = await fb.get(base + '/ans/' + q.id);
      var start = await fb.get(base + '/starts/' + q.id);
      var key = await fb.get('sessions/' + pin + '/keys/' + q.id).catch(function () { return ''; });
      var T = q.time * 1000;
      var elapsed = (rec && rec.at ? rec.at : now()) - (start || now());
      var timedOut = !rec || rec.a === '-' || elapsed > T + ANSWER_GRACE_MS;
      var isCorrect = !timedOut && rec.a === key;
      var p = 0;
      if (isCorrect) {
        p = scorePoints(rec.a, key, T - elapsed, T);
        p = Math.max(0, Math.min(p, 1000, Math.floor(1001 - 500 * elapsed / T)));
      }
      var ptsPath = 'sessions/' + pin + '/indPts/' + st.round + '/' + me + '/' + q.id;
      var stored = await fb.get(ptsPath).catch(function () { return null; });
      if (stored === null || stored === undefined) {
        try { await fb.set(ptsPath, p); stored = p; } catch (e) { stored = await fb.get(ptsPath).catch(function () { return 0; }); }
      }
      // Kedudukan semasa
      var all = Object.assign({}, ((d.indPts || {})[st.round]) || {});
      var mine = Object.assign({}, all[me] || {});
      mine[q.id] = stored || 0;
      all[me] = mine;
      var totals = Object.keys(d.players || {}).map(function (id) {
        var s = 0; Object.keys(all[id] || {}).forEach(function (k) { s += parseInt(all[id][k], 10) || 0; });
        return { id: id, s: s };
      }).sort(function (a, b) { return b.s - a.s; });
      var rank = 0, myTotal = 0;
      totals.forEach(function (x, i) { if (x.id === me) { rank = i + 1; myTotal = x.s; } });
      var answeredCount = Object.keys(mine).length;
      return {
        success: true, duplicate: !!existing, moduleType: d.meta.moduleType, timedOut: timedOut, isCorrect: isCorrect,
        correctAnswer: key || '', pointsEarned: stored || 0, totalScore: myTotal, answeredCount: answeredCount,
        total: qs.length, done: answeredCount >= qs.length, rank: rank, totalPlayers: totals.length
      };
    }

    // ==================================================================
    // PESERTA — PENILAIAN PENGETAHUAN (UJIAN PRA / PASCA)
    // ==================================================================
    function examView(pin, d, rec, phase, ek) {
      var qMap = {};
      sortedQuestions(d.questions).forEach(function (q) { qMap[q.id] = q; });
      var questions = [];
      (rec.order || []).forEach(function (id, i) {
        var q = qMap[id];
        if (!q) return;
        questions.push({ id: id, no: i + 1, text: q.text, options: ((rec.perms || {})[id] || []).map(function (k) { return { key: k, text: q[k] }; }) });
      });
      var rem = rec.limitMs ? rec.limitMs - (now() - rec.startAt) : null;
      return { attemptId: phase + '|' + ek, phase: phase, title: d.meta.title, name: rec.name, email: rec.email,
        timeLimitMs: rec.limitMs || 0, remainingMs: rem === null ? null : Math.max(0, rem), questions: questions, answers: rec.answers || {} };
    }

    async function examFinish(pin, d, phase, ek, rec, answers) {
      var base = 'sessions/' + pin + '/exam/' + phase + '/' + ek;
      var clean = sanitizeExam(rec, answers);
      try {
        await fb.update(objPrefix(base, { answers: clean, status: 'DIHANTAR', submittedAt: fb.TS }));
      } catch (e) {
        if (!isPermissionError(e)) throw e;
        // Masa tamat: jawapan terakhir tidak boleh diubah, hantar status sahaja
        await fb.update(objPrefix(base, { status: 'DIHANTAR', submittedAt: fb.TS }));
        clean = rec.answers || {};
      }
      try { await fb.set('sessions/' + pin + '/examDone/' + phase + '/' + uid(), { ek: ek }); } catch (e) { /* sudah wujud */ }
      bumpCounter(pin, 'sub_' + phase);
      return examResult(pin, d, phase, ek, Object.assign({}, rec, { answers: clean, status: 'DIHANTAR' }), true);
    }

    function sanitizeExam(rec, answers) {
      var out = {};
      Object.keys(rec.answers || {}).forEach(function (k) { out[k] = rec.answers[k]; });
      Object.keys(answers || {}).forEach(function (k) {
        var v = str(answers[k], 1).toUpperCase();
        var perm = (rec.perms || {})[k];
        if (perm && perm.indexOf(v) !== -1) out[k] = v;
        else if (perm && !v) delete out[k];
      });
      return out;
    }

    async function examResult(pin, d, phase, ek, rec, storeScore) {
      var qMap = {};
      sortedQuestions(d.questions).forEach(function (q) { qMap[q.id] = q; });
      var ids = (rec.order || []).filter(function (id) { return qMap[id]; });
      var keys = {};
      await Promise.all(ids.map(function (id) {
        return fb.get('sessions/' + pin + '/keys/' + id).then(function (k) { keys[id] = k; }).catch(function () { keys[id] = null; });
      }));
      var score = 0;
      ids.forEach(function (id) { if (rec.answers && rec.answers[id] && rec.answers[id] === keys[id]) score++; });
      var total = ids.length;
      var pct = total ? Math.round(score / total * 1000) / 10 : 0;
      var scorePath = 'sessions/' + pin + '/examScore/';
      if (storeScore) { try { await fb.set(scorePath + phase + '/' + ek, { score: score, total: total, percent: pct }); } catch (e) {} }
      var compare = { PRA: null, PASCA: null };
      compare[phase] = pct;
      var other = phase === 'PRA' ? 'PASCA' : 'PRA';
      try { var o = await fb.get(scorePath + other + '/' + ek); if (o) compare[other] = o.percent; } catch (e) {}
      var res = { phase: phase, title: d.meta.title, name: rec.name, score: score, total: total, percent: pct, compare: compare };
      if (parseCfg(d.meta.config).showAnswers) {
        res.review = ids.map(function (id, i) {
          var q = qMap[id], ch = (rec.answers || {})[id] || '';
          return { no: i + 1, text: q.text, chosen: ch ? q[ch] : '', correct: keys[id] ? q[keys[id]] : '', isCorrect: !!ch && ch === keys[id] };
        });
      }
      return res;
    }

    function bumpCounter(pin, name) {
      return fb.txn('sessions/' + pin + '/counters/' + name, function (v) { return (v || 0) + 1; }).catch(function () {});
    }

    async function examStart(pin, details) {
      pin = normPin(pin);
      details = details || {};
      var email = str(details.email, 100).toLowerCase(), name = str(details.name, 80);
      if (!name) return fail('Sila isi Nama Penuh.');
      if (!EMAIL_RE.test(email)) return fail('Sila isi alamat e-mel yang sah. E-mel digunakan untuk memadankan keputusan Pra & Pasca anda.');
      var d = await cacheOf(pin);
      if (!d.meta) return fail('PIN Sesi tidak dijumpai.');
      if (d.meta.moduleType !== 'PENILAIAN_PENGETAHUAN') return fail('Sesi ini bukan Penilaian Pengetahuan.');
      var cfg = parseCfg(d.meta.config), phase = cfg.phase, ek = emailKey(email);
      var base = 'sessions/' + pin + '/exam/' + phase + '/' + ek;
      var rec;
      try {
        rec = normRec(await fb.get(base));
      } catch (e) {
        if (isPermissionError(e)) return fail('E-mel ini telah digunakan untuk memulakan ujian ' + phase + ' di peranti lain. Sila guna peranti yang sama, atau hubungi pentadbir.');
        throw e;
      }
      if (rec) {
        if (rec.status === 'DIHANTAR') {
          try { await fb.set('sessions/' + pin + '/examDone/' + phase + '/' + uid(), { ek: ek }); } catch (e) {}
          return { success: true, submitted: true, result: await examResult(pin, d, phase, ek, rec, false) };
        }
        if (rec.limitMs && now() - rec.startAt >= rec.limitMs) {
          return { success: true, submitted: true, autoSubmitted: true, result: await examFinish(pin, d, phase, ek, rec, {}) };
        }
        return { success: true, attempt: examView(pin, d, rec, phase, ek) };
      }
      if ((d.state || {}).status !== 'AKTIF') return fail('Ujian ' + phase + ' bagi sesi ini belum dibuka atau telah ditutup oleh pentadbir.');
      var set = (phase === 'PASCA' && cfg.postSet === 'B') ? 'B' : 'A';
      var qs = sortedQuestions(d.questions).filter(function (q) { return q.set === set; });
      if (!qs.length) return fail('Tiada soalan dalam set ini. Sila hubungi pentadbir.');
      var started = ((d.counters || {})['start_' + phase]) || 0;
      if (started >= (parseInt(d.meta.maxPlayers, 10) || 60)) return fail('Had peserta bagi sesi ini telah penuh.');
      var order = qs.map(function (q) { return q.id; });
      if (cfg.shuffleQ) shuffle(order);
      var perms = {};
      qs.forEach(function (q) {
        var ks = ['A', 'B', 'C', 'D'].filter(function (k) { return String(q[k] || '').trim() !== ''; });
        perms[q.id] = cfg.shuffleOpt ? shuffle(ks) : ks;
      });
      var newRec = { ownerUid: uid(), email: email, name: name, division: str(details.division, 80) || '-', position: str(details.position, 80) || '-',
        startAt: fb.TS, limitMs: cfg.timeLimitMin * 60000, status: 'SEDANG', set: set, order: order, perms: perms };
      try {
        await fb.set(base, newRec);
      } catch (e) {
        if (isPermissionError(e)) return fail('Ujian tidak dapat dimulakan (mungkin telah ditutup atau e-mel ini sudah digunakan di peranti lain).');
        throw e;
      }
      bumpCounter(pin, 'start_' + phase);
      rec = normRec(await fb.get(base));
      return { success: true, attempt: examView(pin, d, rec, phase, ek) };
    }

    async function examLoad(pin, attemptId) {
      pin = normPin(pin);
      var parts = String(attemptId || '').split('|');
      var d = await cacheOf(pin);
      var rec = normRec(await fb.get('sessions/' + pin + '/exam/' + parts[0] + '/' + parts[1]));
      return { d: d, phase: parts[0], ek: parts[1], rec: rec };
    }

    async function examSaveProgress(pin, attemptId, answers) {
      var x = await examLoad(pin, attemptId);
      if (!x.rec) return fail('Rekod percubaan tidak dijumpai. Sila mula semula.');
      if (x.rec.status === 'DIHANTAR') return { success: true, submitted: true, result: await examResult(normPin(pin), x.d, x.phase, x.ek, x.rec, false) };
      var rem = x.rec.limitMs ? x.rec.limitMs - (now() - x.rec.startAt) : null;
      if (rem !== null && rem <= 0) return { success: true, submitted: true, autoSubmitted: true, result: await examFinish(normPin(pin), x.d, x.phase, x.ek, x.rec, answers) };
      try {
        await fb.set('sessions/' + normPin(pin) + '/exam/' + x.phase + '/' + x.ek + '/answers', sanitizeExam(x.rec, answers));
      } catch (e) {
        if (isPermissionError(e)) return { success: true, submitted: true, autoSubmitted: true, result: await examFinish(normPin(pin), x.d, x.phase, x.ek, x.rec, {}) };
        throw e;
      }
      return { success: true, saved: Object.keys(answers || {}).length, remainingMs: rem === null ? null : Math.max(0, rem) };
    }

    async function examSubmit(pin, attemptId, answers) {
      var x = await examLoad(pin, attemptId);
      if (!x.rec) return fail('Rekod percubaan tidak dijumpai. Sila mula semula.');
      if (x.rec.status === 'DIHANTAR') return { success: true, submitted: true, result: await examResult(normPin(pin), x.d, x.phase, x.ek, x.rec, false) };
      return { success: true, submitted: true, result: await examFinish(normPin(pin), x.d, x.phase, x.ek, x.rec, answers) };
    }

    // ==================================================================
    // PESERTA — PENILAIAN KURSUS (SKALA 1–5)
    // ==================================================================
    async function surveyGetForm(pin) {
      pin = normPin(pin);
      var d = await cacheOf(pin);
      if (!d.meta || d.meta.moduleType !== 'PENILAIAN_KURSUS') return fail('Sesi ini bukan Penilaian Kursus.');
      if ((d.state || {}).status !== 'AKTIF') return fail('Borang penilaian ini belum dibuka atau telah ditutup oleh pentadbir.');
      var items = sortedQuestions(d.questions).map(function (q, i) { return { id: q.id, no: i + 1, text: q.text }; });
      if (!items.length) return fail('Borang ini belum mempunyai pernyataan.');
      return { success: true, pin: pin, title: d.meta.title, labels: parseCfg(d.meta.config).likert, items: items };
    }

    async function surveySubmit(pin, details, ratings, comment) {
      pin = normPin(pin);
      details = details || {};
      var email = str(details.email, 100).toLowerCase();
      if (email && !EMAIL_RE.test(email)) return fail('Format e-mel tidak sah (atau biarkan kosong).');
      var d = await cacheOf(pin);
      if (!d.meta || d.meta.moduleType !== 'PENILAIAN_KURSUS') return fail('Sesi ini bukan Penilaian Kursus.');
      if ((d.state || {}).status !== 'AKTIF') return fail('Borang penilaian telah ditutup oleh pentadbir.');
      var items = sortedQuestions(d.questions);
      var clean = {}, missing = [];
      items.forEach(function (q, i) {
        var v = parseInt((ratings || {})[q.id], 10);
        if (v >= 1 && v <= 5) clean[q.id] = v; else missing.push(i + 1);
      });
      if (missing.length) return { success: false, missing: missing, message: 'Sila berikan skala untuk semua pernyataan (belum dijawab: ' + missing.join(', ') + ').' };
      var rid = email ? ('e_' + emailKey(email)) : ('u_' + uid());
      var flagKey = 'kl_survey_' + pin + '_' + rid;
      var updated = false;
      try { updated = !!global.localStorage && global.localStorage.getItem(flagKey) === '1'; } catch (e) {}
      try {
        await fb.set('sessions/' + pin + '/survey/' + rid, { ownerUid: uid(), ratings: clean, comment: str(comment, 1000), name: str(details.name, 80) || '(Tanpa Nama)',
          email: email || '-', division: str(details.division, 80) || '-', position: str(details.position, 80) || '-', at: fb.TS });
      } catch (e) {
        if (isPermissionError(e)) return fail('Respons dengan e-mel ini telah dihantar dari peranti lain.');
        throw e;
      }
      if (!updated) bumpCounter(pin, 'survey');
      try { global.localStorage && global.localStorage.setItem(flagKey, '1'); } catch (e) {}
      return { success: true, updated: updated };
    }

    // ==================================================================
    // PENTADBIR (myKuiz) — LOG MASUK GOOGLE & PROFIL
    // ==================================================================
    var ctxCache = null;
    async function isSuper() {
      var u = fb.user();
      if (!u || !u.email) return false;
      try { return (await fb.get('superAdmins/' + String(u.email).toLowerCase().replace(/\./g, ','))) === true; } catch (e) { return false; }
    }
    function adminView(id, a, sup) {
      a = a || {};
      return { row: id, email: a.email || '', name: a.name || '', role: sup ? 'SUPER_ADMIN' : (a.role || 'ADMIN'), status: a.status || 'AKTIF',
        validUntil: fmtDate(a.validUntil), isExpired: (a.validUntil || 0) < now(), spreadsheetId: '', sheetUrl: '',
        division: a.division || '', position: a.position || '', grade: a.grade || '', phone: a.phone || '' };
    }

    async function getCurrentUserContext() {
      var u = fb.user();
      if (!u || u.isAnonymous || !u.email) return { authorized: true, isMitiUser: false, email: '', needSignIn: true, isAdmin: false, admin: null };
      var email = String(u.email).toLowerCase();
      var isMiti = email.endsWith(DOMAIN) && u.emailVerified !== false;
      var base = { authorized: true, isMitiUser: isMiti, email: email, defaultName: email.split('@')[0].replace(/\./g, ' ').toUpperCase(), isAdmin: false, admin: null };
      if (!isMiti) return base;
      var sup = await isSuper();
      var rec = await fb.get('admins/' + u.uid).catch(function () { return null; });
      if (!rec) {
        var settings = await fb.get('settings').catch(function () { return null; }) || {};
        var days = Math.min(400, parseInt(settings.defaultLicenseDays, 10) || LICENSE_DAYS);
        rec = { email: email, name: base.defaultName, role: 'ADMIN', status: 'AKTIF', validUntil: now() + days * 864e5 - 60000, createdAt: now() };
        try { await fb.set('admins/' + u.uid, rec); }
        catch (e) { base.message = 'Rekod myKuiz tidak dapat dijana: ' + (e.message || e); return base; }
      }
      base.isAdmin = true;
      base.admin = adminView(u.uid, rec, sup);
      ctxCache = base;
      return base;
    }

    async function updateAdminProfile(_e, p) {
      p = p || {};
      var me = uid();
      var up = {};
      if (str(p.name, 120)) up['admins/' + me + '/name'] = str(p.name, 120);
      up['admins/' + me + '/division'] = str(p.division, 120);
      up['admins/' + me + '/position'] = str(p.position, 120);
      up['admins/' + me + '/grade'] = str(p.grade, 40);
      up['admins/' + me + '/phone'] = str(p.phone, 40);
      await fb.update(up);
      var rec = await fb.get('admins/' + me);
      return { success: true, admin: adminView(me, rec, await isSuper()) };
    }

    async function getMasterDashboardData() {
      if (!(await isSuper())) return fail('Akses terhad kepada Pentadbir Induk (Master) sahaja.');
      var admins = await fb.get('admins') || {};
      var dir = await fb.get('directory') || {};
      var list = Object.keys(admins).map(function (id) {
        var a = admins[id];
        return { row: id, email: a.email, name: a.name, role: a.role, status: a.status, validUntil: fmtDate(a.validUntil), isExpired: (a.validUntil || 0) < now(), sheetUrl: '' };
      });
      var sessions = Object.keys(dir).map(function (pin) {
        var s = dir[pin] || {};
        return { pin: pin, title: s.title, moduleType: s.moduleType || 'KUIZ_LIVE', ownerEmail: s.ownerEmail, status: s.status || 'LOBI', createdAt: s.createdAt ? fmtDateTime(s.createdAt) : '-', _t: s.createdAt || 0 };
      }).sort(function (a, b) { return b._t - a._t; });
      return { success: true, admins: list, sessions: sessions };
    }

    async function updateAdminLicenseByMaster(_e, targetUid, newStatus, dateStr) {
      if (!(await isSuper())) return fail('Tidak dibenarkan.');
      var up = {};
      if (newStatus === 'AKTIF' || newStatus === 'DIGANTUNG') up['admins/' + targetUid + '/status'] = newStatus;
      if (dateStr) {
        var p = String(dateStr).split('-');
        up['admins/' + targetUid + '/validUntil'] = new Date(+p[0], +p[1] - 1, +p[2], 23, 59, 59).getTime();
      }
      await fb.update(up);
      return getMasterDashboardData();
    }

    // ==================================================================
    // PENTADBIR — SESI & SOALAN
    // ==================================================================
    async function getAdminOwnSessions() {
      var me = uid();
      var pins = Object.keys((await fb.get('userSessions/' + me)) || {});
      var list = await Promise.all(pins.map(async function (pin) {
        var m = await fb.get('sessions/' + pin + '/meta').catch(function () { return null; });
        if (!m) return null;
        var st = await fb.get('sessions/' + pin + '/state').catch(function () { return null; }) || {};
        return { pin: pin, title: m.title, moduleType: m.moduleType || 'KUIZ_LIVE', status: st.status || 'LOBI', _t: m.createdAt || 0 };
      }));
      return list.filter(Boolean).sort(function (a, b) { return a._t - b._t; });
    }

    async function createNewSession(_e, title, moduleType) {
      var u = fb.user();
      title = str(title, 150);
      if (!title) return fail('Sila isi tajuk sesi.');
      if (['KUIZ_LIVE', 'PENILAIAN_PENGETAHUAN', 'PENILAIAN_KURSUS'].indexOf(moduleType) === -1) moduleType = 'KUIZ_LIVE';
      var meta = { title: title, moduleType: moduleType, ownerUid: u.uid, ownerEmail: String(u.email || '').toLowerCase(), createdAt: now(),
        controlMode: 'MANUAL', bufferSec: 5, maxPlayers: 60, config: DEFAULT_CFG };
      var pin = '';
      for (var attempt = 0; attempt < 15 && !pin; attempt++) {
        var cand = '';
        for (var i = 0; i < 6; i++) cand += SAFE_PIN_CHARS.charAt(Math.floor(Math.random() * SAFE_PIN_CHARS.length));
        var r = await fb.txn('sessions/' + cand + '/meta', function (cur) { return cur ? undefined : meta; }).catch(function (e) {
          if (isPermissionError(e)) throw new Error('Akaun anda tidak dibenarkan mencipta sesi (lesen tidak aktif?).');
          throw e;
        });
        if (r && r.committed) pin = cand;
      }
      if (!pin) return fail('Gagal menjana PIN unik. Sila cuba lagi.');
      await fb.set('sessions/' + pin + '/state', { status: 'LOBI', qIndex: 1, round: 'r' + now().toString(36) });
      var up = {};
      up['userSessions/' + u.uid + '/' + pin] = true;
      up['directory/' + pin] = { title: title, moduleType: moduleType, ownerEmail: meta.ownerEmail, createdAt: meta.createdAt, status: 'LOBI' };
      await fb.update(up);
      return { success: true, newPin: pin, sessions: await getAdminOwnSessions() };
    }

    async function getAdminSessionDetails(pin) {
      pin = normPin(pin);
      var d = await refreshCache(pin, ['meta', 'state', 'questions']);
      if (!d.meta) return fail('Sesi tidak dijumpai.');
      var keys = await fb.get('sessions/' + pin + '/keys').catch(function () { return {}; }) || {};
      var questions = sortedQuestions(d.questions).map(function (q) {
        return { sheetRow: q.id, text: q.text, A: q.A, B: q.B, C: q.C, D: q.D, correct: keys[q.id] || 'A', time: q.time, set: q.set };
      });
      return { success: true, sheetUrl: '', state: buildState(pin, d), questions: questions };
    }

    async function assertEditable(pin) {
      var st = await fb.get('sessions/' + pin + '/state') || {};
      var m = await fb.get('sessions/' + pin + '/meta') || {};
      if (m.moduleType !== 'KUIZ_LIVE' && st.status === 'AKTIF') {
        throw new Error('Borang/ujian sedang dibuka kepada peserta. Tutup dahulu sebelum mengubah soalan supaya jawapan peserta tidak tersalah padan.');
      }
    }

    function questionRecord(q, order) {
      var ans = str(q.correct || 'A', 1).toUpperCase();
      if (['A', 'B', 'C', 'D'].indexOf(ans) === -1) ans = 'A';
      return { rec: { order: order, text: str(q.text, 1000), A: str(q.A, 300), B: str(q.B, 300), C: str(q.C, 300), D: str(q.D, 300),
        time: Math.max(5, Math.min(300, parseInt(q.time, 10) || 20)), set: str(q.set, 1).toUpperCase() === 'B' ? 'B' : 'A' }, key: ans };
    }

    async function saveSingleQuestion(pin, qObj) {
      pin = normPin(pin);
      await assertEditable(pin);
      var qs = await fb.get('sessions/' + pin + '/questions') || {};
      var id = qObj.sheetRow && qs[qObj.sheetRow] ? qObj.sheetRow : newId('q');
      var order = qs[id] ? qs[id].order : (Object.keys(qs).reduce(function (m, k) { return Math.max(m, qs[k].order || 0); }, 0) + 1);
      var r = questionRecord(qObj, order);
      if (!r.rec.text) throw new Error('Sila isi teks soalan.');
      var up = {};
      up['sessions/' + pin + '/questions/' + id] = r.rec;
      up['sessions/' + pin + '/keys/' + id] = r.key;
      await fb.update(up);
      return getAdminSessionDetails(pin);
    }

    async function deleteQuestion(pin, qid) {
      pin = normPin(pin);
      await assertEditable(pin);
      var up = {};
      up['sessions/' + pin + '/questions/' + qid] = null;
      up['sessions/' + pin + '/keys/' + qid] = null;
      await fb.update(up);
      return getAdminSessionDetails(pin);
    }

    async function importBulkQuestions(pin, arr) {
      pin = normPin(pin);
      await assertEditable(pin);
      var qs = await fb.get('sessions/' + pin + '/questions') || {};
      var order = Object.keys(qs).reduce(function (m, k) { return Math.max(m, qs[k].order || 0); }, 0);
      var up = {}, count = 0;
      (arr || []).forEach(function (q) {
        if (!q || !str(q.text, 1000)) return;
        var id = newId('q') + count;
        var r = questionRecord(q, ++order);
        up['sessions/' + pin + '/questions/' + id] = r.rec;
        up['sessions/' + pin + '/keys/' + id] = r.key;
        count++;
      });
      if (!count) return fail('Tiada baris soalan yang sah untuk diimport.');
      await fb.update(up);
      var det = await getAdminSessionDetails(pin);
      return { success: true, count: count, questions: det.questions, state: det.state };
    }

    async function updateSessionConfig(pin, title, controlMode, bufferSec, maxPlayers, extraCfg) {
      pin = normPin(pin);
      var d = await refreshCache(pin, ['meta', 'state']);
      if (!d.meta) return { error: true, message: 'Sesi tidak dijumpai.' };
      if (['MANUAL', 'AUTO', 'INDIVIDU'].indexOf(controlMode) === -1) controlMode = 'MANUAL';
      var st = d.state || {};
      var curMode = d.meta.controlMode || 'MANUAL';
      if ((st.status === 'AKTIF' || st.status === 'JEDA') && curMode !== controlMode) {
        return { error: true, message: 'Mod permainan tidak boleh ditukar semasa sesi sedang berjalan. Tamatkan sesi atau klik "Sesi Baharu" dahulu.' };
      }
      var cfg = parseCfg(d.meta.config);
      if (extraCfg && typeof extraCfg === 'object') {
        if (st.status === 'AKTIF' && extraCfg.postSet !== undefined && (extraCfg.postSet === 'B' ? 'B' : 'A') !== cfg.postSet) {
          return { error: true, message: 'Set soalan Pasca tidak boleh ditukar semasa ujian dibuka. Tutup ujian dahulu.' };
        }
        ['timeLimitMin', 'postSet', 'shuffleQ', 'shuffleOpt', 'showAnswers', 'likert'].forEach(function (k) { if (extraCfg[k] !== undefined) cfg[k] = extraCfg[k]; });
        cfg = parseCfg(cfg);
      }
      var base = 'sessions/' + pin + '/meta/';
      var up = {};
      if (str(title, 150)) { up[base + 'title'] = str(title, 150); up['directory/' + pin + '/title'] = str(title, 150); }
      up[base + 'controlMode'] = controlMode;
      up[base + 'bufferSec'] = Math.max(3, Math.min(30, parseInt(bufferSec, 10) || 5));
      up[base + 'maxPlayers'] = Math.max(1, Math.min(500, parseInt(maxPlayers, 10) || 60));
      up[base + 'config'] = cfg;
      await fb.update(up);
      d = await refreshCache(pin, ['meta']);
      return buildState(pin, d);
    }

    // ==================================================================
    // PENTADBIR — KAWALAN SESI & "HOS" (pengiraan markah mod Kumpulan)
    // ==================================================================
    var revealing = {};
    var advancing = {};

    // Kira markah semua jawapan bagi soalan semasa & dedahkan keputusan (sekali sahaja)
    async function computeReveal(pin) {
      var d = await refreshCache(pin, ['meta', 'state', 'questions', 'players']);
      var st = d.state || {};
      var qs = sortedQuestions(d.questions);
      var q = qs[(st.qIndex || 1) - 1];
      if (!q || !st.qid || st.qid !== q.id) return false;
      var path = 'sessions/' + pin + '/reveal/' + st.round + '/' + q.id;
      if (revealing[path]) return revealing[path];
      revealing[path] = (async function () {
        var existing = await fb.get(path);
        if (existing) return true;
        var answers = await fb.get('sessions/' + pin + '/answers/' + st.round + '/' + q.id) || {};
        var key = await fb.get('sessions/' + pin + '/keys/' + q.id) || 'A';
        var T = q.time * 1000;
        var players = await fb.get('sessions/' + pin + '/players') || {};
        var dist = { A: 0, B: 0, C: 0, D: 0, none: 0 };
        var results = {};
        var totals = [];
        Object.keys(players).forEach(function (id) {
          var p = players[id] || {};
          var a = answers[id];
          var pts = 0, ans = '';
          if (a && a.a) {
            ans = a.a;
            if (dist[ans] !== undefined) dist[ans]++;
            pts = scorePoints(ans, key, T - ((a.at || 0) - (st.qStartAt || 0)), T);
          } else {
            dist.none++;
          }
          var t = (parseInt(p.score, 10) || 0) + pts;
          results[id] = { a: ans, p: pts, t: t };
          totals.push({ id: id, t: t, j: p.joinedAt || 0 });
        });
        totals.sort(function (a, b) { return (b.t - a.t) || (a.j - b.j); });
        totals.forEach(function (x, i) { results[x.id].r = i + 1; });
        var reveal = { correct: key, correctText: String(q[key] || ''), dist: dist, results: results, n: totals.length, at: fb.TS };
        var tx = await fb.txn(path, function (cur) { return cur ? undefined : reveal; });
        if (!tx.committed) return true;
        var up = {};
        Object.keys(results).forEach(function (id) {
          if (!results[id].a) return;
          up['sessions/' + pin + '/players/' + id + '/score'] = results[id].t;
          up['sessions/' + pin + '/players/' + id + '/answered'] = st.qIndex || 1;
          up['sessions/' + pin + '/players/' + id + '/lastP'] = results[id].p;
        });
        if (Object.keys(up).length) await fb.update(up);
        return true;
      })();
      try { return await revealing[path]; } finally { delete revealing[path]; }
    }

    async function hostTick(pin) {
      var d = watches[pin] && watches[pin].data;
      if (!d || !d.meta || d.meta.moduleType !== 'KUIZ_LIVE' || d.meta.controlMode === 'INDIVIDU') return;
      var st = d.state || {};
      if (st.status !== 'AKTIF' || !st.qid || !st.qStartAt) return;
      var t = now();
      var endAt = st.qStartAt + (st.qTimeMs || 20000);
      var rv = d.reveal && d.reveal[st.round] && d.reveal[st.round][st.qid];
      if (!rv && t >= endAt + ANSWER_GRACE_MS) {
        await computeReveal(pin);
        return;
      }
      if (rv && d.meta.controlMode === 'AUTO' && t >= endAt + (REVEAL_SEC + (parseInt(d.meta.bufferSec, 10) || 5)) * 1000) {
        var k = pin + st.round + st.qid;
        if (advancing[k]) return;
        advancing[k] = true;
        try { await hostControlImpl(pin, 'NEXT'); } finally { setTimeout(function () { delete advancing[k]; }, 5000); }
      }
    }

    async function clearPaths(pin, names) {
      var up = {};
      names.forEach(function (n) { up['sessions/' + pin + '/' + n] = null; });
      await fb.update(up);
    }

    async function hostControl(pin, action) {
      pin = normPin(pin);
      try {
        return await hostControlImpl(pin, action);
      } catch (e) {
        if (isPermissionError(e)) return { error: true, message: 'Tindakan ditolak oleh peraturan keselamatan (lesen tidak aktif atau bukan pemilik sesi).' };
        throw e;
      }
    }

    async function hostControlImpl(pin, action) {
      var d = await refreshCache(pin, ['meta', 'state', 'questions', 'players']);
      var m = d.meta;
      if (!m) return { error: true, message: 'Sesi tidak dijumpai.' };
      if (m.ownerUid !== uid()) return { error: true, message: 'Anda bukan pemilik sesi ' + pin + '.' };
      var st = d.state || {};
      var qs = sortedQuestions(d.questions);
      var statePath = 'sessions/' + pin + '/state';
      var nextStatus = '';
      var t = now();

      if (m.moduleType !== 'KUIZ_LIVE') return assessmentControl(pin, d, action);

      var isInd = m.controlMode === 'INDIVIDU';
      if (isInd && (action === 'STOP' || action === 'RESUME')) return { error: true, message: 'Mod Individu tidak menyokong jeda. Gunakan "Tutup & Tamatkan Sesi" untuk menutup sesi.' };
      if (isInd && action === 'NEXT') action = 'END';

      if (action === 'START' || action === 'REPEAT') {
        if (!qs.length) return { error: true, message: 'Sila tambah atau import sekurang-kurangnya 1 soalan sebelum bermula.' };
        if (!isInd && !Object.keys(d.players || {}).length) return { error: true, message: 'Tiada peserta berdaftar. Sekurang-kurangnya 1 peserta diperlukan.' };
        var active = await fb.get('activeSessions').catch(function () { return {}; }) || {};
        var cnt = Object.keys(active).filter(function (p) { return p !== pin && (t - active[p]) < 12 * 3600 * 1000; }).length;
        if (cnt >= MAX_CONCURRENT) return { error: true, message: 'Kapasiti agensi telah mencapai had maksimum (' + cnt + '/' + MAX_CONCURRENT + ' sesi aktif serentak). Sila tunggu sesi lain tamat.' };
      }
      var newRound = 'r' + t.toString(36);
      var q1 = qs[0];

      if (action === 'START') {
        nextStatus = 'AKTIF';
        await fb.set(statePath, isInd ? { status: 'AKTIF', qIndex: 1, round: newRound } :
          { status: 'AKTIF', qIndex: 1, qid: q1.id, qStartAt: fb.TS, qTimeMs: q1.time * 1000, pausedRemMs: 0, round: newRound });
      } else if (action === 'STOP') {
        if (st.status === 'AKTIF') {
          nextStatus = 'JEDA';
          var rem = Math.max(2000, (st.qTimeMs || 20000) - Math.max(0, t - (st.qStartAt || t)));
          await fb.update(objPrefix(statePath, { status: 'JEDA', pausedRemMs: rem }));
        }
      } else if (action === 'RESUME') {
        nextStatus = 'AKTIF';
        var dur = st.qTimeMs || 20000;
        var r2 = st.pausedRemMs > 0 ? st.pausedRemMs : dur;
        await fb.update(objPrefix(statePath, { status: 'AKTIF', qStartAt: t - (dur - r2), pausedRemMs: 0 }));
      } else if (action === 'NEXT') {
        if (st.status === 'AKTIF' || st.status === 'JEDA') await computeReveal(pin);
        var cur = st.qIndex || 1;
        if (cur < qs.length) {
          nextStatus = 'AKTIF';
          var nq = qs[cur];
          await fb.update(objPrefix(statePath, { status: 'AKTIF', qIndex: cur + 1, qid: nq.id, qStartAt: fb.TS, qTimeMs: nq.time * 1000, pausedRemMs: 0 }));
        } else {
          nextStatus = 'TAMAT';
          await fb.update(objPrefix(statePath, { status: 'TAMAT', pausedRemMs: 0 }));
        }
      } else if (action === 'END') {
        if (!isInd && (st.status === 'AKTIF' || st.status === 'JEDA')) await computeReveal(pin);
        nextStatus = 'TAMAT';
        await fb.update(objPrefix(statePath, { status: 'TAMAT', pausedRemMs: 0 }));
      } else if (action === 'REPEAT') {
        nextStatus = 'AKTIF';
        var up = {};
        Object.keys(d.players || {}).forEach(function (id) {
          up['sessions/' + pin + '/players/' + id + '/score'] = 0;
          up['sessions/' + pin + '/players/' + id + '/answered'] = 0;
        });
        if (Object.keys(up).length) await fb.update(up);
        await fb.set(statePath, isInd ? { status: 'AKTIF', qIndex: 1, round: newRound } :
          { status: 'AKTIF', qIndex: 1, qid: q1.id, qStartAt: fb.TS, qTimeMs: q1.time * 1000, pausedRemMs: 0, round: newRound });
      } else if (action === 'NEW_SESSION') {
        nextStatus = 'LOBI';
        await clearPaths(pin, ['players', 'playerInfo', 'answers', 'reveal', 'ind', 'indPts']);
        await fb.set(statePath, { status: 'LOBI', qIndex: 1, round: newRound });
      } else {
        return { error: true, message: 'Tindakan tidak dikenali.' };
      }

      if (nextStatus) await syncDirectory(pin, nextStatus);
      d = await refreshCache(pin, ['meta', 'state', 'players', 'reveal']);
      return { error: false, state: buildState(pin, d) };
    }

    async function syncDirectory(pin, status) {
      var up = {};
      up['directory/' + pin + '/status'] = status;
      up['activeSessions/' + pin] = (status === 'AKTIF' || status === 'JEDA') ? now() : null;
      try { await fb.update(up); } catch (e) { /* tidak kritikal */ }
    }

    async function assessmentControl(pin, d, action) {
      var m = d.meta, cfg = parseCfg(m.config);
      var qs = sortedQuestions(d.questions);
      var statePath = 'sessions/' + pin + '/state';
      var nextStatus = '';
      if (m.moduleType === 'PENILAIAN_PENGETAHUAN') {
        if (action === 'OPEN_PRA' || action === 'OPEN_PASCA') {
          var phase = action === 'OPEN_PASCA' ? 'PASCA' : 'PRA';
          var set = (phase === 'PASCA' && cfg.postSet === 'B') ? 'B' : 'A';
          if (!qs.filter(function (q) { return q.set === set; }).length) return { error: true, message: 'Set ' + set + ' tiada soalan. Tambah soalan untuk Set ' + set + ' sebelum membuka ujian ' + phase + '.' };
          cfg.phase = phase;
          await fb.set('sessions/' + pin + '/meta/config', cfg);
          await fb.update(objPrefix(statePath, { status: 'AKTIF' }));
          nextStatus = 'AKTIF';
        } else if (action === 'END') {
          await fb.update(objPrefix(statePath, { status: 'TAMAT' }));
          nextStatus = 'TAMAT';
        } else if (action === 'NEW_SESSION') {
          await clearPaths(pin, ['exam', 'examDone', 'examScore', 'counters']);
          cfg.phase = 'PRA';
          await fb.set('sessions/' + pin + '/meta/config', cfg);
          await fb.update(objPrefix(statePath, { status: 'LOBI' }));
          nextStatus = 'LOBI';
        } else {
          return { error: true, message: 'Tindakan tidak disokong untuk Penilaian Pengetahuan.' };
        }
      } else {
        if (action === 'START') {
          if (!qs.length) return { error: true, message: 'Sila tambah sekurang-kurangnya 1 pernyataan sebelum membuka borang.' };
          await fb.update(objPrefix(statePath, { status: 'AKTIF' }));
          nextStatus = 'AKTIF';
        } else if (action === 'END') {
          await fb.update(objPrefix(statePath, { status: 'TAMAT' }));
          nextStatus = 'TAMAT';
        } else if (action === 'NEW_SESSION') {
          await clearPaths(pin, ['survey', 'counters']);
          await fb.update(objPrefix(statePath, { status: 'LOBI' }));
          nextStatus = 'LOBI';
        } else {
          return { error: true, message: 'Tindakan tidak disokong untuk Penilaian Kursus.' };
        }
      }
      var up = {};
      up['directory/' + pin + '/status'] = nextStatus;
      try { await fb.update(up); } catch (e) {}
      d = await refreshCache(pin, ['meta', 'state', 'counters']);
      return { error: false, state: buildState(pin, d) };
    }

    // ==================================================================
    // PENTADBIR — LAPORAN & EKSPORT CSV
    // ==================================================================
    async function getAdminAssessmentReport(pin) {
      pin = normPin(pin);
      var d = await refreshCache(pin, ['meta', 'state', 'questions', 'counters']);
      var m = d.meta;
      if (!m) return fail('Sesi tidak dijumpai.');
      var cfg = parseCfg(m.config);
      var qs = sortedQuestions(d.questions);
      if (m.moduleType === 'PENILAIAN_PENGETAHUAN') {
        var keys = await fb.get('sessions/' + pin + '/keys') || {};
        var exam = await fb.get('sessions/' + pin + '/exam') || {};
        var byEmail = {};
        var stat = { PRA: { started: 0, submitted: 0, sum: 0 }, PASCA: { started: 0, submitted: 0, sum: 0 } };
        ['PRA', 'PASCA'].forEach(function (ph) {
          Object.keys(exam[ph] || {}).forEach(function (ek) {
            var r = normRec(exam[ph][ek]);
            var p = byEmail[r.email] || (byEmail[r.email] = { email: r.email, name: r.name, division: r.division, position: r.position, PRA: null, PASCA: null });
            var done = r.status === 'DIHANTAR';
            var ids = (r.order || []).filter(function (id) { return d.questions && d.questions[id]; });
            var score = 0;
            ids.forEach(function (id) { if (r.answers && r.answers[id] && r.answers[id] === keys[id]) score++; });
            var pct = ids.length ? Math.round(score / ids.length * 1000) / 10 : 0;
            p[ph] = { status: r.status, score: score, total: ids.length, percent: done ? pct : null };
            stat[ph].started++;
            if (done) { stat[ph].submitted++; stat[ph].sum += pct; }
          });
        });
        var people = Object.keys(byEmail).map(function (k) { return byEmail[k]; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
        var pairN = 0, pairSum = 0;
        people.forEach(function (p) {
          if (p.PRA && p.PASCA && p.PRA.percent !== null && p.PASCA.percent !== null) {
            p.change = Math.round((p.PASCA.percent - p.PRA.percent) * 10) / 10;
            pairN++; pairSum += p.change;
          }
        });
        var avg = function (s) { return s.submitted ? Math.round(s.sum / s.submitted * 10) / 10 : null; };
        return {
          success: true, moduleType: m.moduleType, status: (d.state || {}).status, phase: cfg.phase, postSet: cfg.postSet,
          setCounts: { A: qs.filter(function (q) { return q.set === 'A'; }).length, B: qs.filter(function (q) { return q.set === 'B'; }).length },
          summary: { PRA: { started: stat.PRA.started, submitted: stat.PRA.submitted, avg: avg(stat.PRA) }, PASCA: { started: stat.PASCA.started, submitted: stat.PASCA.submitted, avg: avg(stat.PASCA) },
            pairs: pairN, avgChange: pairN ? Math.round(pairSum / pairN * 10) / 10 : null },
          people: people
        };
      }
      var survey = await fb.get('sessions/' + pin + '/survey') || {};
      var items = qs.map(function (q, i) { return { id: q.id, no: i + 1, text: q.text, dist: [0, 0, 0, 0, 0], sum: 0, n: 0 }; });
      var itemMap = {};
      items.forEach(function (it) { itemMap[it.id] = it; });
      var responses = 0, oSum = 0, oN = 0, comments = [];
      Object.keys(survey).map(function (k) { return survey[k]; }).sort(function (a, b) { return (b.at || 0) - (a.at || 0); }).forEach(function (r) {
        responses++;
        Object.keys(r.ratings || {}).forEach(function (k) {
          var it = itemMap[k], v = parseInt(r.ratings[k], 10);
          if (!it || !(v >= 1 && v <= 5)) return;
          it.dist[v - 1]++; it.sum += v; it.n++; oSum += v; oN++;
        });
        if (r.comment) comments.push({ name: r.name, text: r.comment, at: r.at ? fmtDateTime(r.at) : '' });
      });
      items.forEach(function (it) { it.avg = it.n ? Math.round(it.sum / it.n * 100) / 100 : null; delete it.sum; });
      return { success: true, moduleType: m.moduleType, status: (d.state || {}).status, labels: cfg.likert, responses: responses,
        overallAvg: oN ? Math.round(oSum / oN * 100) / 100 : null, items: items, comments: comments.slice(0, 100) };
    }

    // Data untuk muat turun CSV (pengganti tab Google Sheet)
    async function getExportData(pin) {
      pin = normPin(pin);
      var d = await refreshCache(pin, ['meta', 'state', 'questions', 'players']);
      var m = d.meta;
      if (!m) return fail('Sesi tidak dijumpai.');
      var qs = sortedQuestions(d.questions);
      var title = m.title;
      if (m.moduleType === 'KUIZ_LIVE') {
        var info = await fb.get('sessions/' + pin + '/playerInfo') || {};
        var st = buildState(pin, d);
        var rows = [['Kedudukan', 'Nama Paparan', 'Nama Penuh', 'Emel', 'Bahagian / Unit', 'Jawatan', 'Avatar', 'Markah', 'Soalan Dijawab', 'Maklumat Lengkap']];
        st.leaderboard.forEach(function (p, i) {
          var x = info[p.id] || {};
          rows.push([i + 1, p.name, x.fullName || '', x.email || '', x.division || p.division, x.position || p.position, p.avatar, p.score, p.answered, p.hasDetails ? 'Ya' : 'Tidak']);
        });
        return { success: true, filename: 'KuizLive_' + pin + '_Keputusan.csv', rows: rows, title: title };
      }
      if (m.moduleType === 'PENILAIAN_PENGETAHUAN') {
        var rep = await getAdminAssessmentReport(pin);
        var r2 = [['Nama', 'Emel', 'Bahagian / Unit', 'Jawatan', 'Pra (%)', 'Pra Markah', 'Pasca (%)', 'Pasca Markah', 'Perubahan (%)']];
        rep.people.forEach(function (p) {
          r2.push([p.name, p.email, p.division, p.position,
            p.PRA && p.PRA.percent !== null ? p.PRA.percent : '', p.PRA ? (p.PRA.score + '/' + p.PRA.total) : '',
            p.PASCA && p.PASCA.percent !== null ? p.PASCA.percent : '', p.PASCA ? (p.PASCA.score + '/' + p.PASCA.total) : '',
            p.change !== undefined ? p.change : '']);
        });
        return { success: true, filename: 'Penilaian_Pengetahuan_' + pin + '.csv', rows: r2, title: title };
      }
      var survey = await fb.get('sessions/' + pin + '/survey') || {};
      var head = ['Masa Hantar', 'Nama', 'Emel', 'Bahagian / Unit', 'Jawatan'];
      qs.forEach(function (q, i) { head.push('P' + (i + 1) + ': ' + q.text); });
      head.push('Purata', 'Ulasan / Cadangan');
      var r3 = [head];
      Object.keys(survey).forEach(function (k) {
        var r = survey[k], row = [r.at ? fmtDateTime(r.at) : '', r.name, r.email, r.division, r.position], s = 0, n = 0;
        qs.forEach(function (q) { var v = (r.ratings || {})[q.id] || ''; row.push(v); if (v) { s += v; n++; } });
        row.push(n ? Math.round(s / n * 100) / 100 : '', r.comment || '');
        r3.push(row);
      });
      return { success: true, filename: 'Penilaian_Kursus_' + pin + '.csv', rows: r3, title: title };
    }

    // Tidak lagi digunakan (log masuk kata laluan) — dikekalkan untuk keserasian
    function adminEmailLogin() { return fail('myKuiz menggunakan log masuk Google (akaun ' + DOMAIN + ').'); }

    return {
      // peserta
      checkPinCategory: checkPinCategory, getSessionState: getSessionState, getSessionStateFresh: getSessionState,
      joinAgencySession: joinAgencySession, submitParticipantResponse: submitParticipantResponse, getMyResult: getMyResult,
      updatePlayerDetails: updatePlayerDetails, individuGetQuestion: individuGetQuestion, submitIndividuAnswer: submitIndividuAnswer,
      examStart: examStart, examSaveProgress: examSaveProgress, examSubmit: examSubmit,
      surveyGetForm: surveyGetForm, surveySubmit: surveySubmit,
      // pentadbir
      getCurrentUserContext: getCurrentUserContext, updateAdminProfile: updateAdminProfile, getMasterDashboardData: getMasterDashboardData,
      updateAdminLicenseByMaster: updateAdminLicenseByMaster, getAdminOwnSessions: getAdminOwnSessions, createNewSession: createNewSession,
      getAdminSessionDetails: getAdminSessionDetails, saveSingleQuestion: saveSingleQuestion, deleteQuestion: deleteQuestion,
      importBulkQuestions: importBulkQuestions, updateSessionConfig: updateSessionConfig, hostControl: hostControl,
      getAdminAssessmentReport: getAdminAssessmentReport, getExportData: getExportData, adminEmailLogin: adminEmailLogin,
      // dalaman (ujian)
      _computeReveal: computeReveal, _hostTick: hostTick, _emailKey: emailKey
    };
  }

  global.createKuizApi = createKuizApi;
  if (typeof module !== 'undefined' && module.exports) module.exports = { createKuizApi: createKuizApi };
})(typeof window !== 'undefined' ? window : globalThis);
