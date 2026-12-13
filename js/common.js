// ==========================================
  // KESAN BUNYI (Web Audio API — dijana dalam pelayar, tiada fail audio)
  // Pelayar hanya membenarkan bunyi selepas pengguna klik sekali pada halaman.
  // ==========================================
  var SFX = (function() {
    var ctx = null, master = null, noiseBuf = null, lobbyTimer = null, lobbyStep = 0;
    var enabled = true, musicOn = true, musicName = null, musicTimer = null, musicStep = 0;
    try { enabled = window.localStorage.getItem('kuizlive_sound') !== 'off'; } catch (e) {}
    try { musicOn = window.localStorage.getItem('kuizlive_music') !== 'off'; } catch (e) {}

    // Corak muzik latar (step sequencer ringkas). Isipadu rendah supaya detik & kesan bunyi jelas.
    var A2 = 110, F2 = 87.31, C3 = 130.81, G2 = 98;
    var CHORDS = [[220, 261.63, 329.63], [174.61, 220, 261.63], [261.63, 329.63, 392], [196, 246.94, 293.66]]; // Am F C G
    var MUSIC = {
      // Lobi: ceria & ringan
      lobby: { ms: 240, play: function(i) {
        var seq = [392, 494, 587, 494, 440, 523, 659, 523, 392, 494, 587, 740, 659, 587, 494, 440];
        var bass = [98, 98, 110, 110];
        tone(seq[i % 16], 0, 0.22, 'triangle', 0.045);
        if (i % 4 === 0) tone(bass[(i / 4) % 4], 0, 0.5, 'sine', 0.07);
        if (i % 2 === 1) noise(0, 0.03, 0.012, 6000);
      } },
      // Soalan berjalan: rentak tegang & bertenaga (Am–F–C–G, 125 bpm)
      question: { ms: 120, play: function(i) {
        var bar = Math.floor(i / 16) % 4, st = i % 16, ch = CHORDS[bar];
        var bassRoot = [A2, F2, C3, G2][bar];
        if (st === 0 || st === 8) tone(120, 0, 0.16, 'sine', 0.13, 45);           // kick
        if (st === 4 || st === 12) noise(0, 0.08, 0.035, 1800);                   // snare ringan
        if (st % 2 === 1) noise(0, 0.025, 0.012, 7000);                           // hi-hat
        if ([0, 3, 6, 8, 11, 14].indexOf(st) !== -1) tone(bassRoot, 0, 0.11, 'triangle', 0.075);
        tone(ch[st % 3] * (st >= 8 ? 2 : 1), 0, 0.09, 'triangle', 0.028);       // arpeggio
      } },
      // Santai: paparan Top 5, keputusan akhir & borang penilaian
      calm: { ms: 420, play: function(i) {
        var prog = [[261.63, 329.63, 392, 493.88], [174.61, 220, 261.63, 329.63], [220, 261.63, 329.63, 392], [196, 246.94, 293.66, 349.23]];
        var ch = prog[Math.floor(i / 8) % 4];
        tone(ch[i % 4] * 2, 0, 0.6, 'sine', 0.035);
        if (i % 8 === 0) tone(ch[0] / 2, 0, 1.6, 'sine', 0.06);
      } }
    };
    function startMusic(name) {
      if (musicTimer) clearInterval(musicTimer);
      musicTimer = null;
      musicName = name;
      musicStep = 0;
      if (!name || !MUSIC[name]) return;
      musicTimer = setInterval(function() {
        if (!ready() || !musicOn) return;
        MUSIC[musicName].play(musicStep++);
      }, MUSIC[name].ms);
    }

    function ac() {
      if (!ctx) {
        var C = window.AudioContext || window.webkitAudioContext;
        if (!C) return null;
        ctx = new C();
        master = ctx.createGain();
        master.gain.value = 0.7;
        master.connect(ctx.destination);
      }
      return ctx;
    }
    function ready() {
      return enabled && ctx && ctx.state === 'running';
    }
    function tone(freq, at, dur, type, vol, slideTo) {
      if (!ready()) return;
      var t = ctx.currentTime + (at || 0);
      var o = ctx.createOscillator();
      var g = ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.25, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(master);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
    function noise(at, dur, vol, hp) {
      if (!ready()) return;
      if (!noiseBuf) {
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
        var d = noiseBuf.getChannelData(0);
        for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      var t = ctx.currentTime + (at || 0);
      var src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      var f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = hp || 1200;
      var g = ctx.createGain();
      g.gain.setValueAtTime(vol || 0.2, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g); g.connect(master);
      src.start(t);
      src.stop(t + dur + 0.02);
    }
    function notes(list, type, vol) {
      // list: [[freq, startSec, durSec], ...]
      for (var i = 0; i < list.length; i++) tone(list[i][0], list[i][1], list[i][2], type || 'triangle', vol || 0.22);
    }

    var api = {
      unlock: function() {
        var c = ac();
        if (c && c.state === 'suspended') c.resume();
        if (typeof onSoundStateChanged === 'function') setTimeout(onSoundStateChanged, 120);
      },
      isOn: function() { return enabled; },
      isLocked: function() { return !ctx || ctx.state !== 'running'; },
      // Muzik latar: SFX.music('lobby' | 'question' | 'calm' | null)
      music: function(name) { if (name !== musicName) startMusic(name); },
      isMusicOn: function() { return musicOn; },
      toggleMusic: function() {
        musicOn = !musicOn;
        try { window.localStorage.setItem('kuizlive_music', musicOn ? 'on' : 'off'); } catch (e) {}
        api.unlock();
        return musicOn;
      },
      toggle: function() {
        enabled = !enabled;
        try { window.localStorage.setItem('kuizlive_sound', enabled ? 'on' : 'off'); } catch (e) {}
        if (!enabled) startMusic(null);
        api.unlock();
        if (enabled) api.click();
        return enabled;
      },

      // Soalan baharu dipaparkan
      question: function() { notes([[523, 0, 0.18], [659, 0.08, 0.18], [784, 0.16, 0.18], [1047, 0.24, 0.35]], 'triangle', 0.22); },
      // Detik masa; urgent = hampir tamat (nada lebih tinggi & kuat)
      tick: function(urgent) {
        tone(urgent ? 1480 : 980, 0, 0.05, 'square', urgent ? 0.14 : 0.06);
        if (urgent) noise(0, 0.03, 0.05, 3000);
      },
      // Masa tamat — buzzer
      timeUp: function() {
        tone(196, 0, 0.7, 'sawtooth', 0.22, 98);
        tone(207, 0, 0.7, 'sawtooth', 0.16, 104);
        noise(0, 0.25, 0.12, 400);
      },
      // Gulungan dram sebelum graf, kemudian "ding" jawapan betul
      drumroll: function(sec) {
        sec = sec || 0.9;
        for (var t = 0; t < sec; t += 0.045) noise(t, 0.05, 0.04 + (t / sec) * 0.14, 800);
        notes([[784, sec, 0.15], [1175, sec + 0.1, 0.5]], 'triangle', 0.28);
      },
      // Paparan Top 5
      fanfare: function() {
        notes([[523, 0, 0.14], [659, 0.12, 0.14], [784, 0.24, 0.14], [1047, 0.38, 0.5], [784, 0.38, 0.5]], 'square', 0.12);
        notes([[262, 0.38, 0.5]], 'triangle', 0.18);
      },
      // Podium juara / keputusan akhir
      victory: function() {
        notes([[523, 0, 0.16], [523, 0.17, 0.16], [523, 0.34, 0.16], [659, 0.51, 0.5],
               [587, 0.85, 0.16], [659, 1.02, 0.16], [784, 1.19, 0.9]], 'square', 0.11);
        notes([[262, 0, 0.5], [330, 0.51, 0.5], [392, 1.19, 0.9]], 'triangle', 0.16);
        for (var i = 0; i < 6; i++) noise(1.19 + i * 0.08, 0.06, 0.06, 2500);
      },
      // Peserta baharu masuk lobi
      join: function() { notes([[880, 0, 0.08], [1320, 0.06, 0.14]], 'sine', 0.18); },
      // Jawapan betul / salah (telefon peserta)
      correct: function() { notes([[660, 0, 0.12], [880, 0.1, 0.12], [1320, 0.2, 0.35]], 'triangle', 0.25); },
      wrong: function() { tone(220, 0, 0.35, 'square', 0.12, 150); tone(185, 0.18, 0.4, 'square', 0.1, 120); },
      click: function() { tone(620, 0, 0.04, 'square', 0.06); },
      warn: function() { notes([[880, 0, 0.15], [880, 0.22, 0.15]], 'square', 0.12); },
      success: function() { notes([[587, 0, 0.12], [784, 0.1, 0.12], [988, 0.2, 0.3]], 'sine', 0.22); },

      startLobby: function() { api.music('lobby'); },
      stopLobby: function() { api.music(null); }
    };
    return api;
  })();

  // Klik pertama di mana-mana mengaktifkan audio
  document.addEventListener('pointerdown', function() { SFX.unlock(); }, true);
  document.addEventListener('keydown', function() { SFX.unlock(); }, true);

  // Penjadual detik: biasa setiap 1s, 5s terakhir setiap 0.5s, 3s terakhir setiap 0.25s
  function makeTicker(fromMs) {
    var last = 0;
    return function(remMs) {
      if (remMs <= 0 || remMs > (fromMs || 1e9)) return;
      var gap = remMs > 5000 ? 1000 : (remMs > 3000 ? 500 : 250);
      var now = Date.now();
      if (now - last >= gap - 20) {
        last = now;
        SFX.tick(remMs <= 5000);
      }
    };
  }

  function toggleMusic() {
    SFX.toggleMusic();
    setTimeout(updateSoundButtons, 120);
  }

  // ---- Skrin penuh (pelayar memerlukan klik pengguna) ----
  function isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function enterFullscreen() {
    var el = document.documentElement;
    var fn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!fn || isFullscreen()) return;
    try {
      var r = fn.call(el);
      if (r && r.catch) r.catch(function() { showFullscreenTip(); });
    } catch (e) { showFullscreenTip(); }
  }
  function exitFullscreen() {
    if (!isFullscreen()) return;
    var fn = document.exitFullscreen || document.webkitExitFullscreen;
    try { fn.call(document); } catch (e) {}
  }
  function toggleFullscreen() { if (isFullscreen()) exitFullscreen(); else enterFullscreen(); }
  function showFullscreenTip() {
    var t = document.getElementById('fs-tip');
    if (!t) return;
    t.classList.remove('hidden');
    setTimeout(function() { t.classList.add('hidden'); }, 5000);
  }
  document.addEventListener('fullscreenchange', function() { updateSoundButtons(); });

  function updateSoundButtons() {
    var mb = document.querySelectorAll('.music-toggle');
    for (var j = 0; j < mb.length; j++) mb[j].textContent = SFX.isMusicOn() ? '🎵 Muzik' : '🎵 Muzik ✕';
    var fb = document.querySelectorAll('.fs-toggle');
    for (var k = 0; k < fb.length; k++) fb[k].textContent = isFullscreen() ? '🗗' : '⛶';
    var label = !SFX.isOn() ? '🔇 Bunyi' : (SFX.isLocked() ? '🔈 Klik untuk Bunyi' : '🔊 Bunyi');
    var btns = document.querySelectorAll('.sound-toggle');
    for (var i = 0; i < btns.length; i++) {
      btns[i].textContent = label;
      btns[i].classList.toggle('sound-locked', SFX.isOn() && SFX.isLocked());
    }
  }
  function onSoundStateChanged() { updateSoundButtons(); }
  function toggleSound() {
    if (SFX.isOn() && SFX.isLocked()) SFX.unlock();
    else SFX.toggle();
    setTimeout(updateSoundButtons, 150);
  }
  document.addEventListener('DOMContentLoaded', function() { updateSoundButtons(); });

  // ==========================================
  // KONGSI: PEMBOLEH UBAH & UTILITI (Peserta + myKuiz)
  // ==========================================
  var isStandaloneProjector = false;
  var latestLeaderboard = [];
  var projTrackedQIndex = 0;
  var projTimerLoop = null;
  var projEndTimeLocal = 0;
  var projTotalMs = 20000;
  var prevRoundRanks = {};
  var prevRoundScores = {};

  function getBaseAppUrl() {
    return (typeof PARTICIPANT_URL === 'string' && PARTICIPANT_URL.indexOf('http') === 0)
      ? PARTICIPANT_URL
      : window.location.href.split('?')[0];
  }

  function getJoinUrlWithPin(pin) {
    return getBaseAppUrl() + '?pin=' + encodeURIComponent(pin);
  }

  function getProjectorUrlWithPin(pin) {
    return getBaseAppUrl() + '?projector=' + encodeURIComponent(pin);
  }

  function getQrImageUrl(pin, size) {
    size = size || 260;
    return 'https://api.qrserver.com/v1/create-qr-code/?size=' + size + 'x' + size + '&margin=8&data=' + encodeURIComponent(getJoinUrlWithPin(pin));
  }

  function renderRankingList(targetId, list, showScore, totalQ, highlightId, rankOffset) {
    rankOffset = rankOffset || 0;
    var ul = document.getElementById(targetId);
    ul.innerHTML = '';
    list = list || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var r = i + rankOffset;
      var medal = r === 0 ? '🥇' : r === 1 ? '🥈' : r === 2 ? '🥉' : ('#' + (r + 1));
      var divTag = (p.division && p.division !== '-') ? (' <span style="font-size:0.78rem; color:var(--muted);">(' + escapeHtml(p.division) + ')</span>') : '';
      var progress = totalQ ? (' <span class="progress-tag">' + (p.answered >= totalQ ? '✅ Selesai' : (p.answered || 0) + '/' + totalQ) + '</span>') : '';
      var li = document.createElement('li');
      li.className = 'rank-item' + (highlightId && p.id === highlightId ? ' rank-me' : '');
      li.innerHTML =
        '<div class="rank-left">' +
          '<span class="rank-num">' + medal + '</span>' +
          '<span style="font-size: 1.4rem;">' + escapeHtml(p.avatar) + '</span>' +
          '<span>' + escapeHtml(p.name) + divTag + progress + '</span>' +
        '</div>' +
        (showScore ? ('<div class="rank-score">' + p.score + ' pts</div>') : '');
      ul.appendChild(li);
    }
  }

  function renderFullscreenPlayers(state) {
    var qz = state.quiz;
    var lb = state.leaderboard || [];
    var isInd = (qz.controlMode === 'INDIVIDU');
    var live = isInd && qz.status === 'AKTIF';
    var grid = document.getElementById('fsl-players-grid');
    var startBtn = document.getElementById('fsl-btn-start');

    if (state.assessment) {
      var asg = state.assessment;
      var isExam = (qz.moduleType === 'PENILAIAN_PENGETAHUAN');
      var open = (qz.status === 'AKTIF');
      document.getElementById('fsl-player-counter').textContent = asg.submitted + ' Telah Hantar';
      document.getElementById('fsl-players-heading').textContent = isExam ? ('📝 Ujian ' + (asg.phase || 'PRA')) : '📋 Borang Penilaian Kursus';
      document.getElementById('fsl-players-sub').textContent = open
        ? 'Imbas Kod QR atau masukkan PIN untuk mula. ' + (isExam ? 'Soalan & pilihan jawapan disusun rawak bagi setiap peserta.' : 'Maklumat diri adalah pilihan.')
        : (qz.status === 'TAMAT' ? 'Sesi ini telah ditutup. Terima kasih atas penyertaan anda.' : 'Sesi belum dibuka oleh pentadbir.');
      if (!isStandaloneProjector) startBtn.classList.add('hidden');
      grid.innerHTML = '';
      var big = document.createElement('div');
      big.style.cssText = 'font-size: 4.5rem; font-weight: 800; line-height: 1;';
      big.textContent = asg.submitted;
      var lbl = document.createElement('div');
      lbl.style.cssText = 'font-size: 1.1rem; opacity: 0.9; margin-top: 8px;';
      lbl.textContent = isExam
        ? ('peserta telah menghantar jawapan' + (asg.started > asg.submitted ? (' · ' + (asg.started - asg.submitted) + ' sedang menjawab') : ''))
        : 'respons telah diterima';
      var wrap = document.createElement('div');
      wrap.style.cssText = 'width: 100%; text-align: center; padding: 40px 0;';
      wrap.appendChild(big);
      wrap.appendChild(lbl);
      grid.appendChild(wrap);
      return;
    }

    document.getElementById('fsl-player-counter').textContent = lb.length + ' / ' + qz.maxPlayers + ' Peserta';
    document.getElementById('fsl-players-heading').textContent = live ? '🏆 Kedudukan Langsung' : '🎉 Peserta Telah Mendaftar';
    document.getElementById('fsl-players-sub').textContent = live
      ? 'Mod Individu — imbas QR & main bila-bila masa sehingga sesi ditutup. Kedudukan berubah mengikut markah terkini.'
      : (isInd ? 'Mod Individu — sesi akan dibuka oleh pentadbir.' : 'Menunggu peserta menyertai sesi sebelum dimulakan...');

    if (!isStandaloneProjector) {
      startBtn.classList.toggle('hidden', qz.status !== 'LOBI');
      startBtn.textContent = isInd ? '▶ Buka Sesi Individu' : '▶ Mula Sesi Sekarang';
      startBtn.disabled = (!isInd && lb.length === 0);
    }

    grid.innerHTML = '';
    if (lb.length === 0) {
      grid.innerHTML = '<div style="opacity: 0.85; font-size: 1.05rem;">Belum ada peserta mendaftar. Sila imbas Kod QR di sebelah kiri...</div>';
      return;
    }

    var showScore = live && qz.moduleType !== 'PENILAIAN_KURSUS';
    for (var i = 0; i < lb.length; i++) {
      var p = lb[i];
      var divTag = (p.division && p.division !== '-') ? (' <small style="color:var(--muted);">(' + escapeHtml(p.division) + ')</small>') : '';
      var chip = document.createElement('div');
      chip.className = 'player-chip';
      var extra = '';
      if (live) {
        extra = ' <small style="color:var(--muted);">' + (p.answered >= state.totalQuestions ? '✅' : (p.answered || 0) + '/' + state.totalQuestions) + '</small>' +
          (showScore ? ' <span style="color:var(--primary);">' + p.score + ' pts</span>' : '');
      }
      chip.innerHTML = (live ? '<span class="rank-num">' + (i + 1) + '</span>' : '') +
        '<span style="font-size: 1.45rem;">' + escapeHtml(p.avatar) + '</span><span>' + escapeHtml(p.name) + divTag + extra + '</span>';
      grid.appendChild(chip);
    }
  }

  function showLoader(msg) {
    var el = document.getElementById('app-loader');
    var txt = document.getElementById('app-loader-text');
    if (txt) txt.textContent = msg || 'Memuatkan...';
    if (el) el.classList.remove('hidden');
  }

  function hideLoader() {
    var el = document.getElementById('app-loader');
    if (el) el.classList.add('hidden');
  }


  function showModal(opts) {
    opts = opts || {};
    var iconEl = document.getElementById('modal-icon');
    if (opts.icon) {
      iconEl.textContent = opts.icon;
      iconEl.classList.remove('hidden');
    } else {
      iconEl.classList.add('hidden');
    }

    document.getElementById('modal-title').textContent = opts.title || 'Makluman';

    var msgEl = document.getElementById('modal-msg');
    if (opts.message) {
      msgEl.textContent = opts.message;
      msgEl.classList.remove('hidden');
    } else {
      msgEl.classList.add('hidden');
    }

    var extraBox = document.getElementById('modal-extra-fields');
    if (opts.extraHTML) {
      extraBox.innerHTML = opts.extraHTML;
      extraBox.classList.remove('hidden');
    } else {
      extraBox.innerHTML = '';
      extraBox.classList.add('hidden');
    }

    var actions = document.getElementById('modal-actions');
    actions.innerHTML = '';

    if (opts.cancelText) {
      var btnCancel = document.createElement('button');
      btnCancel.className = 'btn btn-outline';
      btnCancel.style.flex = '1';
      btnCancel.textContent = opts.cancelText;
      btnCancel.onclick = closeModal;
      actions.appendChild(btnCancel);
    }

    var btnOk = document.createElement('button');
    btnOk.className = 'btn btn-primary';
    btnOk.style.flex = '1';
    btnOk.textContent = opts.confirmText || 'OK';
    btnOk.onclick = function() {
      if (opts.onConfirm) {
        var keepOpen = opts.onConfirm();
        if (keepOpen !== true) closeModal();
      } else {
        closeModal();
      }
    };
    actions.appendChild(btnOk);

    document.getElementById('app-modal').classList.remove('hidden');
  }

  function closeModal() {
    document.getElementById('app-modal').classList.add('hidden');
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function buildPodiumHtml(container, list) {
    container.innerHTML = '';
    var podiumOrder = [
      { idx: 1, rank: 2, cls: 'p-2', medal: '🥈' },
      { idx: 0, rank: 1, cls: 'p-1', medal: '👑' },
      { idx: 2, rank: 3, cls: 'p-3', medal: '🥉' }
    ];

    for (var i = 0; i < podiumOrder.length; i++) {
      var slot = podiumOrder[i];
      var p = list[slot.idx];
      if (p) {
        var col = document.createElement('div');
        col.className = 'podium-col';
        col.innerHTML =
          '<div style="font-size: 1.25rem;">' + slot.medal + '</div>' +
          '<div class="podium-avatar">' + escapeHtml(p.avatar) + '</div>' +
          '<div class="podium-name">' + escapeHtml(p.name) + '</div>' +
          '<div class="podium-pts">' + p.score + ' pts</div>' +
          '<div class="podium-block ' + slot.cls + '">' + slot.rank + '</div>';
        container.appendChild(col);
      }
    }
  }

  function renderProjectorView(state) {
    var qz = state.quiz;
    document.getElementById('fsl-quiz-title').textContent = qz.title;
    document.getElementById('fsl-status-badge').textContent = qz.status;

    var stageLobby = document.getElementById('fsl-stage-lobby');
    var stageQ = document.getElementById('fsl-stage-question');
    var stageEnd = document.getElementById('fsl-stage-end');

    stageLobby.classList.add('hidden');
    stageQ.classList.add('hidden');
    stageEnd.classList.add('hidden');

    if (!((qz.status === 'AKTIF' || qz.status === 'JEDA') && state.question)) stopProjectorReveal();
    projectorAmbientSound(state);

    if (qz.moduleType !== 'KUIZ_LIVE' || (qz.controlMode === 'INDIVIDU' && qz.status !== 'TAMAT')) {
      // Mod Individu: tiada soalan bersama — paparkan QR + kedudukan langsung
      clearInterval(projTimerLoop);
      stageLobby.classList.remove('hidden');
      renderFullscreenPlayers(state);
      return;
    }

    if (qz.status === 'LOBI') {
      clearInterval(projTimerLoop);
      projTrackedQIndex = 0;
      prevRoundRanks = {};
      prevRoundScores = {};
      stageLobby.classList.remove('hidden');
      renderFullscreenPlayers(state);
    } else if ((qz.status === 'AKTIF' || qz.status === 'JEDA') && state.question) {
      if (!isStandaloneProjector) {
        document.getElementById('fsl-btn-start').classList.add('hidden');
      }
      stageQ.classList.remove('hidden');
      var q = state.question;
      var isCourse = (qz.moduleType === 'PENILAIAN_KURSUS');
      document.getElementById('proj-mcq-grid').classList.toggle('hidden', isCourse);

      if (qz.currentQIndex !== projTrackedQIndex) {
        if (projTrackedQIndex > 0 && latestLeaderboard.length > 0) {
          var snapRanks = {};
          var snapScores = {};
          for (var s = 0; s < latestLeaderboard.length; s++) {
            snapRanks[latestLeaderboard[s].id] = s + 1;
            snapScores[latestLeaderboard[s].id] = latestLeaderboard[s].score;
          }
          prevRoundRanks = snapRanks;
          prevRoundScores = snapScores;
        } else if (projTrackedQIndex === 0) {
          prevRoundRanks = {};
          prevRoundScores = {};
        }

        projTrackedQIndex = qz.currentQIndex;
        resetProjectorQuestionStage();
        projTicker = makeTicker();
        var remNew = q.time * 1000 - Math.max(0, (state.serverNow || Date.now()) - qz.qStartTime);
        if (qz.status === 'AKTIF' && remNew > 1500) SFX.question();
      }

      document.getElementById('proj-q-meta').textContent = 'Soalan ' + qz.currentQIndex + ' / ' + state.totalQuestions;
      document.getElementById('proj-q-text').textContent = q.text;
      ['A', 'B', 'C', 'D'].forEach(function(k) {
        var t = q.options[k];
        var empty = (t === undefined || t === null || String(t).trim() === '');
        document.getElementById('proj-opt-' + k).textContent = empty ? '' : t;
        document.getElementById('proj-box-' + k).classList.toggle('hidden', empty);
      });

      projTotalMs = q.time * 1000;
      var serverNow = state.serverNow || Date.now();
      var elapsedServer = Math.max(0, serverNow - qz.qStartTime);
      var remainingServer = (qz.status === 'JEDA')
        ? (qz.pausedRemMs || projTotalMs)
        : Math.max(0, projTotalMs - elapsedServer);

      if (qz.status === 'JEDA') {
        clearInterval(projTimerLoop);
        SFX.music(null);
        document.getElementById('proj-q-timer-text').textContent = '⏸️ DIJEDA (' + (remainingServer / 1000).toFixed(1) + 's)';
        document.getElementById('proj-timer-bar').style.width = ((remainingServer / projTotalMs) * 100) + '%';
      } else if (remainingServer <= 0 || q.correct) {
        clearInterval(projTimerLoop);
        document.getElementById('proj-q-timer-text').textContent = '⏰ MASA TAMAT';
        document.getElementById('proj-timer-bar').style.width = '0%';
        revealProjectorTimeUpAndTop5(state);
      } else {
        projEndTimeLocal = Date.now() + remainingServer;
        startProjectorCountdownLoop(state);
      }
    } else if (qz.status === 'TAMAT') {
      clearInterval(projTimerLoop);
      if (!isStandaloneProjector) {
        document.getElementById('fsl-btn-start').classList.add('hidden');
      }
      stageEnd.classList.remove('hidden');
      buildPodiumHtml(document.getElementById('proj-final-podium'), state.leaderboard);
      document.getElementById('proj-total-participants-pill').textContent = state.leaderboard.length + ' Peserta';
      // Muat satu skrin: tempat ke-4 hingga ke-15 (3 lajur x 4 baris)
      var rest = state.leaderboard.slice(3, 15);
      renderRankingList('proj-all-participants-list', rest, qz.moduleType !== 'PENILAIAN_KURSUS', 0, '', 3);
      var more = state.leaderboard.length - 15;
      document.getElementById('proj-more-note').textContent = more > 0 ? ('+ ' + more + ' peserta lagi · senarai penuh dalam myKuiz (Muat Turun CSV)') : '';
      document.querySelector('.proj-end-list-head').classList.toggle('hidden', rest.length === 0);
    }
  }

  // ==========================================
  // PENDEDAHAN SELEPAS MASA TAMAT (MOD KUMPULAN)
  // Peringkat: 1) Masa Tamat  2) Graf jawapan + jawapan betul  3) Top 5 + analisis
  // Masa dikira daripada jam pelayan supaya semua skrin projektor serentak.
  // ==========================================
  var REVEAL_SPLASH_MS = 3000;
  var REVEAL_CHART_MS = 5000;
  var REVEAL_TOTAL_SEC = (REVEAL_SPLASH_MS + REVEAL_CHART_MS) / 1000;
  var projTicker = makeTicker();
  var projLobbyCount = -1;
  var projVictoryPlayed = false;
  var projVictoryAt = 0;
  var projLastState = null;
  var projReveal = { q: 0, startLocal: 0, timer: null, state: null, stage: '', chartKey: '', top5Key: '', pulled: false };

  function stopProjectorReveal() {
    if (projReveal.timer) clearInterval(projReveal.timer);
    projReveal = { q: 0, startLocal: 0, timer: null, state: null, stage: '', chartKey: '', top5Key: '', pulled: false };
  }

  function resetProjectorQuestionStage() {
    stopProjectorReveal();
    setTimeout(updateProjectorMusic, 0);
    showProjectorPage('proj-page-q');
    var opts = ['A', 'B', 'C', 'D'];
    for (var i = 0; i < opts.length; i++) {
      var box = document.getElementById('proj-box-' + opts[i]);
      var chk = document.getElementById('proj-check-' + opts[i]);
      box.classList.remove('proj-correct', 'proj-dimmed');
      chk.classList.add('hidden');
    }
  }

  function showProjectorPage(id) {
    var pages = ['proj-page-q', 'proj-timeup-splash', 'proj-chart-board', 'proj-post-q-board'];
    for (var i = 0; i < pages.length; i++) document.getElementById(pages[i]).classList.toggle('hidden', pages[i] !== id);
  }

  function startProjectorCountdownLoop(state) {
    clearInterval(projTimerLoop);
    projTimerLoop = setInterval(function() {
      var rem = Math.max(0, projEndTimeLocal - Date.now());
      projTicker(rem);
      document.getElementById('proj-q-timer-text').textContent = (rem / 1000).toFixed(1) + 's';
      document.getElementById('proj-q-timer-text').classList.toggle('timer-urgent', rem <= 5000);
      document.getElementById('proj-timer-bar').style.width = ((rem / projTotalMs) * 100) + '%';

      if (rem <= 0) {
        clearInterval(projTimerLoop);
        document.getElementById('proj-q-timer-text').textContent = '⏰ MASA TAMAT';
        document.getElementById('proj-timer-bar').style.width = '0%';
        revealProjectorTimeUpAndTop5(state);
        pollState();
      }
    }, 100);
  }

  // Graf bar taburan jawapan (dikongsi: projektor, telefon peserta, papan pemuka admin)
  function renderAnswerBars(container, q, compact) {
    if (!container) return;
    var mode = compact === 'fill' ? ' fill' : (compact ? ' compact' : '');
    if (!q || !q.dist) {
      container.innerHTML = '<div class="ans-none">📊 Mengira jawapan peserta...</div>';
      return;
    }
    var keys = ['A', 'B', 'C', 'D'].filter(function(k) {
      var t = q.options[k];
      return t !== undefined && t !== null && String(t).trim() !== '';
    });
    var max = 1;
    keys.forEach(function(k) { max = Math.max(max, q.dist[k] || 0); });

    var cols = '';
    var labels = '';
    keys.forEach(function(k) {
      var n = q.dist[k] || 0;
      var h = Math.max(3, Math.round((n / max) * 100));
      var state = q.correct ? (k === q.correct ? ' correct' : ' dim') : '';
      cols += '<div class="ans-col' + state + '"><div class="ans-count">' + n + '</div>' +
        '<div class="ans-bar c-' + k + '" style="height:' + h + '%;"></div></div>';
      labels += '<div class="ans-label' + state + '"><span class="opt-badge c-' + k + '">' + k + '</span>' + (k === q.correct ? '✅' : '') + '</div>';
    });

    var correctText = q.correct ? q.options[q.correct] : '';
    var total = 0;
    keys.forEach(function(k) { total += (q.dist[k] || 0); });
    container.innerHTML =
      '<div class="ans-chart' + mode + '">' + cols + '</div>' +
      '<div class="ans-labels' + mode + '">' + labels + '</div>' +
      (q.correct ? ('<div class="ans-correct-line' + mode + '">✅ Jawapan yang betul ialah <strong>' + q.correct + '</strong> = ' + escapeHtml(correctText) + '</div>') : '') +
      '<div class="ans-none' + mode + '">' + total + ' peserta menjawab' + (q.dist.none ? (' · ' + q.dist.none + ' tidak menjawab') : '') + '</div>';
  }

  function revealProjectorTimeUpAndTop5(state) {
    var q = state.question;
    var qz = state.quiz;
    if (!q) return;

    if (projReveal.q !== qz.currentQIndex) {
      var timeUpAtServer = qz.qStartTime + q.time * 1000;
      var sinceTimeUp = Math.max(0, (state.serverNow || Date.now()) - timeUpAtServer);
      projReveal.q = qz.currentQIndex;
      projReveal.startLocal = Date.now() - sinceTimeUp;
      projReveal.stage = '';
      projReveal.chartKey = '';
      projReveal.top5Key = '';
      projReveal.pulled = false;
      projReveal.fetching = false;
    }
    // Jangan ganti data yang sudah lengkap dengan data cache lama (tanpa taburan jawapan)
    if (!(projReveal.state && projReveal.state.question && projReveal.state.question.dist && !q.dist && projReveal.state.quiz.currentQIndex === qz.currentQIndex)) {
      projReveal.state = state;
    }
    applyRevealStage();
    if (!projReveal.timer) projReveal.timer = setInterval(applyRevealStage, 250);
  }

  function applyRevealStage() {
    var state = projReveal.state;
    if (!state || !state.question) return;
    var q = state.question;
    var qz = state.quiz;
    var el = Date.now() - projReveal.startLocal;
    var stage = el < REVEAL_SPLASH_MS ? 'splash' : (el < REVEAL_SPLASH_MS + REVEAL_CHART_MS ? 'chart' : 'top5');

    if (stage !== projReveal.stage) {
      projReveal.stage = stage;
      if (stage === 'splash' && el < 1500) SFX.timeUp();
      if (stage === 'chart' && el < REVEAL_SPLASH_MS + 1500) SFX.drumroll(0.9);
      if (stage === 'top5' && el < REVEAL_SPLASH_MS + REVEAL_CHART_MS + 1500) SFX.fanfare();
      showProjectorPage(stage === 'splash' ? 'proj-timeup-splash' : (stage === 'chart' ? 'proj-chart-board' : 'proj-post-q-board'));
      updateProjectorMusic();
      projReveal.chartKey = '';
      projReveal.top5Key = '';
    }

    // Pastikan data taburan jawapan tersedia: ambil terus dari pelayan (bukan cache) jika belum ada
    if (!q.dist && !projReveal.fetching && typeof google !== 'undefined' && google.script) {
      projReveal.fetching = true;
      var wantQ = qz.currentQIndex;
      google.script.run
        .withSuccessHandler(function(fresh) {
          setTimeout(function() { projReveal.fetching = false; }, 1500);
          if (fresh && fresh.question && fresh.quiz.currentQIndex === wantQ && projReveal.q === wantQ) {
            projReveal.state = fresh;
            projReveal.chartKey = '';
            applyRevealStage();
          }
        })
        .withFailureHandler(function() { setTimeout(function() { projReveal.fetching = false; }, 1500); })
        .getSessionStateFresh(qz.pin);
    }

    if (stage === 'chart') {
      var chartKey = JSON.stringify(q.dist) + q.correct;
      if (chartKey !== projReveal.chartKey) {
        projReveal.chartKey = chartKey;
        document.getElementById('proj-chart-meta').textContent = 'Soalan ' + qz.currentQIndex + ' / ' + state.totalQuestions;
        document.getElementById('proj-chart-q').textContent = q.text;
        renderAnswerBars(document.getElementById('proj-bars'), q, 'fill');
      }
    }

    if (stage === 'top5') {
      var top5Key = JSON.stringify((state.leaderboard || []).slice(0, 5).map(function(p) { return p.id + ':' + p.score; }));
      if (top5Key !== projReveal.top5Key) {
        projReveal.top5Key = top5Key;
        renderProjectorTop5(state);
      }

      var isLast = (qz.currentQIndex >= state.totalQuestions);
      var hint = document.getElementById('proj-next-hint');
      if (qz.controlMode === 'AUTO' && qz.status === 'AKTIF') {
        var leftMs = (REVEAL_SPLASH_MS + REVEAL_CHART_MS + qz.bufferSec * 1000) - el;
        var left = Math.max(0, Math.ceil(leftMs / 1000));
        hint.textContent = (isLast ? '🏆 Keputusan akhir dalam ' : '⏭ Soalan seterusnya dalam ') + left + 's';
        if (leftMs <= 0 && !projReveal.pulled) {
          projReveal.pulled = true;
          pollState();
        }
      } else {
        hint.textContent = isLast ? '⏳ Menunggu pentadbir memaparkan keputusan akhir' : '⏳ Menunggu pentadbir ke soalan seterusnya';
      }
    }
  }

  // Bunyi lobi: muzik latar semasa LOBI, "pop" bila peserta baharu masuk, fanfara podium
  function projectorAmbientSound(state) {
    var qz = state.quiz;
    var overlay = document.getElementById('fullscreen-lobby-overlay');
    var visible = overlay && !overlay.classList.contains('hidden');
    var count = (state.leaderboard || []).length;
    if (state.assessment) count = state.assessment.submitted;


    if (visible && projLobbyCount >= 0 && count > projLobbyCount) SFX.join();
    projLobbyCount = count;

    if (qz.status === 'TAMAT' && qz.moduleType === 'KUIZ_LIVE') {
      if (visible && !projVictoryPlayed) { SFX.victory(); projVictoryAt = Date.now(); }
      projVictoryPlayed = true;
    } else {
      projVictoryPlayed = false;
    }

    projLastState = state;
    updateProjectorMusic();
  }

  // Muzik latar projektor ikut peringkat
  function updateProjectorMusic() {
    var st = projLastState;
    var overlay = document.getElementById('fullscreen-lobby-overlay');
    var visible = overlay && !overlay.classList.contains('hidden');
    if (!visible || !st) return SFX.music(null);
    var qz = st.quiz;
    var name = null;
    if (st.assessment) name = 'calm';
    else if (qz.status === 'LOBI') name = 'lobby';
    else if (qz.controlMode === 'INDIVIDU' && qz.status === 'AKTIF') name = 'lobby';
    else if (qz.status === 'AKTIF' && st.question) {
      if (!projReveal.stage) name = 'question';
      else if (projReveal.stage === 'top5') name = 'calm';
      else name = null;                                   // Masa Tamat & graf: kesan bunyi sahaja
    } else if (qz.status === 'TAMAT') {
      name = (Date.now() - projVictoryAt > 3500) ? 'calm' : null;
      if (!name) setTimeout(updateProjectorMusic, 3600);
    }
    SFX.music(name);
  }

  function renderProjectorTop5(state) {
    var qz = state.quiz;
    var lb = state.leaderboard || [];
    var top5 = lb.slice(0, 5);
    var ul = document.getElementById('proj-top5-list');
    ul.innerHTML = '';

    for (var j = 0; j < top5.length; j++) {
      var p = top5[j];
      var curRank = j + 1;
      var medal = j === 0 ? '🥇' : j === 1 ? '🥈' : j === 2 ? '🥉' : ('#' + curRank);
      var deltaBadge = '';

      if (prevRoundRanks[p.id] !== undefined) {
        var diff = prevRoundRanks[p.id] - curRank;
        if (diff > 0) {
          deltaBadge = '<span class="delta-pill delta-up">▲ Naik ' + diff + '</span>';
        } else if (diff < 0) {
          deltaBadge = '<span class="delta-pill delta-down">▼ Turun ' + Math.abs(diff) + '</span>';
        } else {
          deltaBadge = '<span class="delta-pill delta-same">▬ Kekal</span>';
        }
      } else if (qz.currentQIndex > 1) {
        deltaBadge = '<span class="delta-pill delta-up">🆕 Top 5</span>';
      }

      var divTag = (p.division && p.division !== '-') ? (' <span style="font-size:0.78rem; color:var(--muted);">(' + escapeHtml(p.division) + ')</span>') : '';
      var li = document.createElement('li');
      li.className = 'rank-item';
      li.innerHTML =
        '<div class="rank-left">' +
          '<span class="rank-num">' + medal + '</span>' +
          '<span style="font-size: 1.4rem;">' + escapeHtml(p.avatar) + '</span>' +
          '<span>' + escapeHtml(p.name) + divTag + deltaBadge + '</span>' +
        '</div>' +
        '<div class="rank-score">' + p.score + ' pts</div>';
      ul.appendChild(li);
    }

    var insights = generateLeaderboardInsights(lb, qz.currentQIndex);
    var analysisBox = document.getElementById('proj-analysis-content');
    analysisBox.innerHTML = '';
    for (var k = 0; k < insights.length; k++) {
      var tag = document.createElement('span');
      tag.className = 'analysis-tag';
      tag.textContent = insights[k];
      analysisBox.appendChild(tag);
    }
  }

  function generateLeaderboardInsights(lb, qNum) {
    var notes = [];
    if (!lb || lb.length === 0) return ['Belum ada markah direkodkan pada pusingan ini.'];

    var leader = lb[0];
    if (qNum === 1 || Object.keys(prevRoundRanks).length === 0) {
      if (leader.score > 0) {
        notes.push('⚡ ' + leader.name + ' membuka tirai dengan mendahului carta (' + leader.score + ' pts)!');
      } else {
        notes.push('😅 Semua peserta masih mencari rentak pada soalan pembukaan!');
      }
      if (lb.length >= 2 && lb[1].score > 0 && (leader.score - lb[1].score) <= 100) {
        notes.push('🔥 ' + lb[1].name + ' mengekori rapat hanya ' + (leader.score - lb[1].score) + ' mata di belakang!');
      }
      return notes;
    }

    var biggestClimb = { name: '', diff: 0, rank: 0 };
    var biggestDrop = { name: '', diff: 0, rank: 0 };
    var bigGain = { name: '', pts: 0 };

    for (var i = 0; i < lb.length; i++) {
      var p = lb[i];
      var curRank = i + 1;
      var oldRank = prevRoundRanks[p.id];
      var oldScore = prevRoundScores[p.id] || 0;
      var gained = p.score - oldScore;

      if (gained > bigGain.pts) bigGain = { name: p.name, pts: gained };

      if (oldRank !== undefined) {
        var rankChange = oldRank - curRank;
        if (rankChange > biggestClimb.diff) biggestClimb = { name: p.name, diff: rankChange, rank: curRank };
        if (rankChange < biggestDrop.diff) biggestDrop = { name: p.name, diff: rankChange, rank: curRank };
      }
    }

    if (prevRoundRanks[leader.id] === 1 && leader.score > 0) {
      notes.push('👑 ' + leader.name + ' kekal kebal mempertahankan takhta #1!');
    } else if (prevRoundRanks[leader.id] > 1) {
      notes.push('🏆 Rampasan kuasa! ' + leader.name + ' merampas kedudukan #1 daripada tempat #' + prevRoundRanks[leader.id] + '!');
    }

    if (biggestClimb.diff >= 2) {
      notes.push('🚀 ' + biggestClimb.name + ' sedang meningkat naik — melonjak ' + biggestClimb.diff + ' anak tangga ke #' + biggestClimb.rank + '!');
    } else if (lb.length >= 2 && lb[1].score > 0 && (leader.score - lb[1].score) <= 250) {
      notes.push('🔥 ' + lb[1].name + ' sedang mengejar ' + leader.name + ' — beza hanya ' + (leader.score - lb[1].score) + ' pts!');
    }

    if (biggestDrop.diff <= -2) {
      notes.push('📉 ' + biggestDrop.name + ' menjunam jatuh ' + Math.abs(biggestDrop.diff) + ' anak tangga ke #' + biggestDrop.rank + '—perlu bangkit segera!');
    }

    if (bigGain.pts >= 900) {
      notes.push('⚡ Pantas kilat! ' + bigGain.name + ' mengutip +' + bigGain.pts + ' pts pada pusingan ini.');
    }

    if (notes.length === 0) {
      notes.push('⚖️ Persaingan sengit! Kedudukan teratas kekal seimbang pada pusingan ini.');
    }

    return notes.slice(0, 2); // ringkas: maksimum 2 sorotan
  }
