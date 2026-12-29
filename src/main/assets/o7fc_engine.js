(function () {
  'use strict';
  if (window.O7FC) return;

  const Solver = window.O7FCSolver;
  const Native = window.O7FCNative || null;

  const state = {
    running: false,
    paused: false,
    mode: 'IDLE',
    completed: 0,
    limit: 20,
    hourlyCount: 0,
    hourlyCap: 35,
    delayMinMs: 3500,
    delayMaxMs: 6500,
    step: 'IDLE',
    guard: {
      untradeableOnly: true,
      excludeActiveSquad: true,
      excludeSpecials: true,
      prioritizeStorage: true,
      costWasteGuard: true,
      wasteThresholdPct: 25,
      maxRatingCap: 84,
      stopMinRating: 87,
      stopOnSpecial: true,
      lockedIds: []
    },
    galleryCategories: {
      clubs: true,
      leagues: true,
      rarities: true,
      campaigns: true
    },
    coins: 1000000,
    riskProfile: 'balanced',
    trades: [],
    pulls: [],
    selectors: window.__O7FC_DEFAULT_SELECTORS__ || {},
    fodderPrices: Object.assign({}, Solver ? Solver.DEFAULT_FODDER_PRICES : {})
  };

  function escHtml(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function randomHumanDelay() {
    const span = Math.max(500, state.delayMaxMs - state.delayMinMs);
    return state.delayMinMs + Math.floor(Math.random() * span);
  }

  function persistState() {
    const payload = JSON.stringify({
      limit: state.limit,
      hourlyCap: state.hourlyCap,
      delayMinMs: state.delayMinMs,
      delayMaxMs: state.delayMaxMs,
      guard: state.guard,
      galleryCategories: state.galleryCategories,
      coins: state.coins,
      riskProfile: state.riskProfile,
      trades: state.trades,
      selectors: state.selectors,
      fodderPrices: state.fodderPrices
    });
    if (Native && Native.saveConfig) Native.saveConfig('o7fc_state', payload);
    else try { localStorage.setItem('o7fc_state', payload); } catch (_) {}
  }

  function hydrateState() {
    let raw = '';
    if (Native && Native.loadConfig) raw = Native.loadConfig('o7fc_state');
    else try { raw = localStorage.getItem('o7fc_state') || ''; } catch (_) {}
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      Object.assign(state, parsed);
    } catch (_) {}
  }

  function q(sel) {
    try { return document.querySelector(sel); } catch (_) { return null; }
  }

  function qAll(sel) {
    try { return Array.from(document.querySelectorAll(sel)); } catch (_) { return []; }
  }

  function clickSafe(el) {
    if (!el) return false;
    el.click();
    return true;
  }

  function setStep(stepName) {
    state.step = stepName;
    updatePill();
    updatePipelineHighlight();
    if (Native && Native.updateSessionStatus && state.running) {
      Native.updateSessionStatus(stepName, state.completed, state.limit);
    }
  }

  function getContentDropCountdown() {
    // EA Daily Content Drop: 18:00 UTC (20:00 Cairo)
    const now = new Date();
    const target = new Date(now);
    target.setUTCHours(18, 0, 0, 0);
    if (now >= target) target.setUTCDate(target.getUTCDate() + 1);
    const diff = Math.max(0, target - now);
    const h = String(Math.floor(diff / 3600000)).padStart(2, '0');
    const m = String(Math.floor((diff % 3600000) / 60000)).padStart(2, '0');
    const s = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  async function waitIfPaused() {
    while (state.paused && state.running) {
      await sleep(400);
    }
  }

  // SBC Auto-Grind & Recycle Loop
  async function startSbcLoop() {
    if (state.running) return;
    state.running = true;
    state.paused = false;
    state.mode = 'SBC_LOOP';
    state.completed = 0;

    if (Native && Native.startForegroundSession) {
      Native.startForegroundSession('O7FC SBC Grind', 'جاري بدء التدوير...');
    }

    const s = state.selectors;
    while (state.running && state.completed < state.limit) {
      await waitIfPaused();
      if (!state.running) break;

      if (state.hourlyCount >= state.hourlyCap) {
        setStep('SOFTBAN_SHIELD_STOP');
        stopAll();
        break;
      }

      setStep('SCAN');
      await sleep(randomHumanDelay());
      await waitIfPaused();

      setStep('SOLVE');
      // Evaluate current club cache if hooked or visible DOM items
      const clubSample = window.__O7FC_CLUB_CACHE__ || [];
      if (clubSample.length > 0 && Solver) {
        const req = { playerCount: 11, minRating: 82, minCardRating: 75 };
        const solved = Solver.solveCheapestSBC(clubSample, req, state.fodderPrices, state.guard);
        if (solved.status === 'COST_WASTE_WARNING') {
          if (Native && Native.notifyCostWaste) {
            Native.notifyCostWaste('Current SBC', solved.clubCost, solved.marketCost);
          }
          setStep('COST_WASTE_PAUSE');
          state.paused = true;
          updatePill();
          continue;
        }
      }

      setStep('SUBMIT');
      clickSafe(q(s.sbc && s.sbc.submitButton));
      await sleep(randomHumanDelay());
      await waitIfPaused();

      setStep('OPEN_PACK');
      clickSafe(q(s.sbc && s.sbc.claimRewardButton));
      await sleep(2000);
      clickSafe(q(s.packs && s.packs.openPackButton));
      await sleep(randomHumanDelay());

      setStep('INSPECT');
      const revealed = readRevealedPull();
      if (revealed && Solver && Solver.isSpecialPull(revealed, state.guard)) {
        state.pulls.unshift(revealed);
        if (Native && Native.notifySpecialPull) {
          Native.notifySpecialPull(revealed.name, revealed.rating, revealed.cardType);
        }
        showPullModal(revealed);
        state.paused = true;
        setStep('SPECIAL_PULL_STOP');
        continue;
      }

      setStep('RECYCLE');
      clickSafe(q(s.packs && s.packs.sendDupesStorageButton)) ||
        clickSafe(q(s.packs && s.packs.sendAllClubButton));

      state.completed++;
      state.hourlyCount++;
      updateMetricsUI();
      await sleep(randomHumanDelay());
    }

    if (state.running) stopAll();
  }

  // FUT Gallery Auto-Sweep (Clubs, Leagues, Rarities, Campaigns)
  async function startGallerySweep() {
    if (state.running) return;
    state.running = true;
    state.paused = false;
    state.mode = 'GALLERY_SWEEP';
    state.completed = 0;

    if (Native && Native.startForegroundSession) {
      Native.startForegroundSession('O7FC Gallery Sweep', 'جاري فحص الأندية والدوريات...');
    }

    const g = state.selectors.gallery || {};
    const queue = [];
    if (state.galleryCategories.clubs) queue.push({ key: 'Clubs', sel: g.categoryClubs });
    if (state.galleryCategories.leagues) queue.push({ key: 'Leagues', sel: g.categoryLeagues });
    if (state.galleryCategories.rarities) queue.push({ key: 'Rarities', sel: g.categoryRarities });
    if (state.galleryCategories.campaigns) queue.push({ key: 'Campaigns', sel: g.categoryCampaigns });

    for (const cat of queue) {
      if (!state.running) break;
      await waitIfPaused();
      setStep('GALLERY_' + cat.key.toUpperCase());
      clickSafe(q(cat.sel));
      await sleep(randomHumanDelay());

      const sets = qAll(g.setTile);
      for (const tile of sets) {
        if (!state.running) break;
        await waitIfPaused();
        clickSafe(tile);
        await sleep(randomHumanDelay());

        clickSafe(q(g.autoPopulateButton));
        await sleep(1800);

        const graded = clickSafe(q(g.regradeButton)) || clickSafe(q(g.gradeButton));
        if (graded) {
          state.completed++;
          updateMetricsUI();
        }
        await sleep(randomHumanDelay());
        clickSafe(q(g.backButton));
        await sleep(1500);
      }
    }

    stopAll();
  }

  function readRevealedPull() {
    const node = q(state.selectors.packs && state.selectors.packs.revealCardNode);
    if (!node) return null;
    const text = (node.innerText || '').trim();
    const ratingMatch = text.match(/\b(8[0-9]|9[0-9])\b/);
    const rating = ratingMatch ? Number(ratingMatch[1]) : 0;
    const lower = text.toLowerCase();
    let cardType = 'gold';
    if (lower.includes('icon')) cardType = 'icon';
    else if (lower.includes('hero')) cardType = 'hero';
    else if (lower.includes('holo')) cardType = 'holographic';
    else if (lower.includes('totw')) cardType = 'totw';
    return rating > 0 ? { name: text.split('\n')[0] || 'Player', rating, cardType } : null;
  }

  function stopAll() {
    state.running = false;
    state.paused = false;
    state.mode = 'IDLE';
    setStep('IDLE');
    if (Native && Native.stopForegroundSession) Native.stopForegroundSession();
    updatePill();
  }

  function togglePause() {
    if (!state.running) return;
    state.paused = !state.paused;
    updatePill();
  }

  function showPullModal(card) {
    const modal = document.getElementById('o7fc-pull-modal');
    if (!modal) return;
    document.getElementById('o7-pull-name').textContent = card.name;
    document.getElementById('o7-pull-meta').textContent = `${card.rating} OVR · ${card.cardType.toUpperCase()}`;
    modal.classList.add('open');
  }

  function updatePill() {
    const dot = document.getElementById('o7-pill-dot');
    const txt = document.getElementById('o7-pill-text');
    if (!dot || !txt) return;
    dot.classList.toggle('running', state.running && !state.paused);
    txt.textContent = state.running
      ? `O7FC · ${state.completed}/${state.limit} · ${state.paused ? 'PAUSED' : state.step}`
      : `O7FC · DROP ${getContentDropCountdown()}`;
  }

  function updatePipelineHighlight() {
    const map = ['SCAN', 'SOLVE', 'SUBMIT', 'OPEN_PACK', 'INSPECT', 'RECYCLE'];
    map.forEach((k) => {
      const el = document.getElementById('o7-step-' + k);
      if (el) el.classList.toggle('active', state.step === k);
    });
  }

  function updateMetricsUI() {
    const elDone = document.getElementById('o7-metric-done');
    const elHr = document.getElementById('o7-metric-hourly');
    if (elDone) elDone.textContent = `${state.completed}/${state.limit}`;
    if (elHr) elHr.textContent = `${state.hourlyCount}/${state.hourlyCap}`;
  }

  function renderCoinsLab() {
    if (!Solver) return;
    const plan = Solver.buildCoinsPlan(state.coins, state.riskProfile);
    const out = document.getElementById('o7-coins-plan-out');
    if (out) {
      out.innerHTML =
        `<div class="o7-metric"><div class="o7-metric-val">${(plan.reserveCoins / 1000).toFixed(0)}K</div><div class="o7-metric-lbl">سيولة (${plan.reservePct}%)</div></div>` +
        `<div class="o7-metric"><div class="o7-metric-val">${(plan.fodderCoins / 1000).toFixed(0)}K</div><div class="o7-metric-lbl">Fodder (${plan.fodderPct}%)</div></div>` +
        `<div class="o7-metric"><div class="o7-metric-val">${(plan.flipsCoins / 1000).toFixed(0)}K</div><div class="o7-metric-lbl">Flips (${plan.flipsPct}%)</div></div>`;
    }

    const heat = document.getElementById('o7-fodder-heatmap');
    if (heat) {
      const ratings = [83, 84, 85, 86, 87, 88, 89, 90, 91];
      heat.innerHTML = ratings.map((r) => {
        const p = state.fodderPrices[r] || 0;
        const base = Solver.DEFAULT_FODDER_PRICES[r] || p;
        const cls = p <= base * 0.92 ? 'o7-heat-low' : p >= base * 1.12 ? 'o7-heat-high' : 'o7-heat-mid';
        const tag = cls === 'o7-heat-low' ? 'شراء' : cls === 'o7-heat-high' ? 'بيع' : 'متوازن';
        return `<div class="o7-heat-cell ${cls}"><strong>${r}</strong> · ${(p / 1000).toFixed(1)}K<br><span>${tag}</span></div>`;
      }).join('');
    }

    const digestBox = document.getElementById('o7-daily-digest-box');
    if (digestBox && Native && Native.getDailyDigest) {
      const raw = Native.getDailyDigest();
      if (raw) {
        try {
          const d = JSON.parse(raw);
          digestBox.innerHTML = `<strong>${escHtml(d.mood)}</strong><br><small>${escHtml(d.updatedAt)}</small><br>${escHtml(d.actionLine)}`;
        } catch (_) {}
      }
    }
  }

  function mountUI() {
    if (document.getElementById('o7fc-pill')) return;

    const pill = document.createElement('div');
    pill.id = 'o7fc-pill';
    pill.innerHTML = `
      <span id="o7-pill-dot" class="o7-pill-dot"></span>
      <span id="o7-pill-text">O7FC · READY</span>
      <button id="o7-pill-open" class="o7-pill-btn">PANEL</button>
    `;
    document.body.appendChild(pill);

    const backdrop = document.createElement('div');
    backdrop.id = 'o7fc-sheet-backdrop';
    backdrop.innerHTML = `
      <div id="o7fc-sheet">
        <div class="o7-header">
          <div class="o7-brand"><span class="o7-crosshair"></span> O7FC · FC 27</div>
          <div class="o7-header-actions">
            <button class="o7-icon-btn" id="o7-btn-pip">PiP</button>
            <button class="o7-icon-btn" id="o7-btn-oled">OLED</button>
            <button class="o7-icon-btn" id="o7-btn-close">✕</button>
          </div>
        </div>
        <div class="o7-tabs">
          <button class="o7-tab active" data-tab="sbc">SBC</button>
          <button class="o7-tab" data-tab="gallery">Gallery</button>
          <button class="o7-tab" data-tab="coins">Coins</button>
          <button class="o7-tab" data-tab="guard">Guard</button>
          <button class="o7-tab" data-tab="settings">Config</button>
        </div>
        <div class="o7-body">
          <div class="o7-panel active" id="o7-tab-sbc">
            <div class="o7-card">
              <div class="o7-card-title"><span>SBC Auto-Grind & Recycle</span><span class="o7-badge">CHEAPEST</span></div>
              <div class="o7-pipeline">
                <div class="o7-step" id="o7-step-SCAN">فحص</div>
                <div class="o7-step" id="o7-step-SOLVE">أرخص حل</div>
                <div class="o7-step" id="o7-step-SUBMIT">Submit</div>
                <div class="o7-step" id="o7-step-OPEN_PACK">فتح باك</div>
                <div class="o7-step" id="o7-step-INSPECT">فرز</div>
                <div class="o7-step" id="o7-step-RECYCLE">تدوير</div>
              </div>
              <div class="o7-metrics">
                <div class="o7-metric"><div class="o7-metric-val" id="o7-metric-done">0/20</div><div class="o7-metric-lbl">المكتمل</div></div>
                <div class="o7-metric"><div class="o7-metric-val" id="o7-metric-hourly">0/35</div><div class="o7-metric-lbl">حد الساعة</div></div>
                <div class="o7-metric"><div class="o7-metric-val" id="o7-metric-drop">--:--</div><div class="o7-metric-lbl">المحتوى</div></div>
              </div>
              <div class="o7-row"><span>عدد الدورات (Limit)</span><input id="o7-sbc-limit" class="o7-input" style="width:90px" type="number" value="${state.limit}"></div>
              <div class="o7-row"><span>توقف عند ريتنج ≥</span><input id="o7-stop-ovr" class="o7-input" style="width:90px" type="number" value="${state.guard.stopMinRating}"></div>
              <div class="o7-btn-row">
                <button class="o7-btn o7-btn-primary" id="o7-start-sbc">تشغيل التدوير</button>
                <button class="o7-btn o7-btn-secondary" id="o7-stop-sbc">إيقاف</button>
              </div>
            </div>
          </div>

          <div class="o7-panel" id="o7-tab-gallery">
            <div class="o7-card">
              <div class="o7-card-title"><span>FUT Gallery Auto-Sweep</span><span class="o7-badge">D → S</span></div>
              <div class="o7-row"><span>الأندية (Clubs)</span><input type="checkbox" id="o7-gal-clubs" checked></div>
              <div class="o7-row"><span>الدوريات (Leagues)</span><input type="checkbox" id="o7-gal-leagues" checked></div>
              <div class="o7-row"><span>الأيقونات والـ Rarities</span><input type="checkbox" id="o7-gal-rarities" checked></div>
              <div class="o7-row"><span>الـ Campaigns</span><input type="checkbox" id="o7-gal-campaigns" checked></div>
              <div class="o7-btn-row">
                <button class="o7-btn o7-btn-primary" id="o7-start-gallery">Auto-Sweep الكل</button>
                <button class="o7-btn o7-btn-secondary" id="o7-stop-gallery">إيقاف</button>
              </div>
            </div>
          </div>

          <div class="o7-panel" id="o7-tab-coins">
            <div class="o7-card">
              <div class="o7-card-title"><span>ملخص السوق اليومي</span><button class="o7-icon-btn" id="o7-run-digest">تحديث الآن</button></div>
              <div id="o7-daily-digest-box" style="font-size:11px;line-height:1.6">اضغط "تحديث الآن" لتوليد ملخص السوق وخطة رصيدك.</div>
            </div>
            <div class="o7-card">
              <div class="o7-card-title"><span>مخطط رصيد الكوينز</span></div>
              <div class="o7-row">
                <input id="o7-coins-input" class="o7-input" type="number" value="${state.coins}">
                <select id="o7-risk-select" class="o7-select" style="width:120px">
                  <option value="safe">آمن</option>
                  <option value="balanced" selected>متوازن</option>
                  <option value="aggressive">جريء</option>
                </select>
              </div>
              <div class="o7-metrics" id="o7-coins-plan-out"></div>
            </div>
            <div class="o7-card">
              <div class="o7-card-title"><span>خريطة أسعار الـ Fodder</span></div>
              <div class="o7-heatmap" id="o7-fodder-heatmap"></div>
            </div>
            <div class="o7-card">
              <div class="o7-card-title"><span>حاسبة ضريبة EA (5%)</span></div>
              <div class="o7-row">
                <input id="o7-tax-buy" class="o7-input" type="number" placeholder="سعر الشراء" value="10000">
                <input id="o7-tax-sell" class="o7-input" type="number" placeholder="سعر البيع" value="12000">
              </div>
              <div id="o7-tax-out" style="font-size:11px"></div>
            </div>
          </div>

          <div class="o7-panel" id="o7-tab-guard">
            <div class="o7-card">
              <div class="o7-card-title"><span>Club Guard & Soft-Ban Shield</span></div>
              <div class="o7-row"><span>حارس هدر الكوينز (Cost-Waste)</span><input type="checkbox" id="o7-g-waste" checked></div>
              <div class="o7-row"><span>Untradeable فقط</span><input type="checkbox" id="o7-g-untrade" checked></div>
              <div class="o7-row"><span>استثناء التشكيلة الأساسية</span><input type="checkbox" id="o7-g-active" checked></div>
              <div class="o7-row"><span>استثناء Specials/Promo</span><input type="checkbox" id="o7-g-special" checked></div>
              <div class="o7-row"><span>سقف الريتنج في Upgrades</span><input id="o7-g-maxovr" class="o7-input" style="width:80px" type="number" value="${state.guard.maxRatingCap}"></div>
              <div class="o7-row"><span>حد التحديات بالساعة</span><input id="o7-g-hrcap" class="o7-input" style="width:80px" type="number" value="${state.hourlyCap}"></div>
            </div>
          </div>

          <div class="o7-panel" id="o7-tab-settings">
            <div class="o7-card">
              <div class="o7-card-title"><span>Selectors JSON & النظام</span></div>
              <textarea id="o7-selectors-json" class="o7-textarea" rows="6">${JSON.stringify(state.selectors, null, 2)}</textarea>
              <div class="o7-btn-row">
                <button class="o7-btn o7-btn-primary" id="o7-save-selectors">حفظ الإعدادات</button>
                <button class="o7-btn o7-btn-secondary" id="o7-battery-btn">استثناء البطارية</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const pullModal = document.createElement('div');
    pullModal.id = 'o7fc-pull-modal';
    pullModal.innerHTML = `
      <div class="o7-pull-box">
        <div class="o7-badge">SPECIAL PULL DETECTED</div>
        <h3 id="o7-pull-name" style="margin:12px 0 4px">Player</h3>
        <div id="o7-pull-meta" style="font-size:12px;margin-bottom:14px">90 OVR</div>
        <div class="o7-btn-row">
          <button class="o7-btn o7-btn-primary" id="o7-pull-keep">خده للنادي وقف</button>
          <button class="o7-btn o7-btn-secondary" id="o7-pull-resume">كمّل تدوير</button>
        </div>
      </div>
    `;
    document.body.appendChild(pullModal);

    bindEvents(backdrop, pill, pullModal);
    renderCoinsLab();
    updateTaxCalc();
    setInterval(() => {
      updatePill();
      const d = document.getElementById('o7-metric-drop');
      if (d) d.textContent = getContentDropCountdown();
    }, 1000);
  }

  function updateTaxCalc() {
    if (!Solver) return;
    const buy = Number(document.getElementById('o7-tax-buy')?.value || 0);
    const sell = Number(document.getElementById('o7-tax-sell')?.value || 0);
    const res = Solver.calculateEaTax(buy, sell, 1);
    const out = document.getElementById('o7-tax-out');
    if (out) {
      out.textContent = `أقل بيع بدون خسارة: ${res.breakEven} | صافي الربح: ${res.netProfitTotal} (${res.roiPct}%)`;
    }
  }

  function bindEvents(backdrop, pill, pullModal) {
    pill.addEventListener('click', () => backdrop.classList.add('open'));
    document.getElementById('o7-btn-close').addEventListener('click', () => backdrop.classList.remove('open'));
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.classList.remove('open'); });

    document.getElementById('o7-btn-pip').addEventListener('click', () => {
      backdrop.classList.remove('open');
      if (Native && Native.enterPipMode) Native.enterPipMode();
    });
    document.getElementById('o7-btn-oled').addEventListener('click', () => {
      backdrop.classList.remove('open');
      if (Native && Native.setOledSaver) Native.setOledSaver(true);
    });

    document.querySelectorAll('.o7-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.o7-tab').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.o7-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('o7-tab-' + btn.dataset.tab).classList.add('active');
      });
    });

    document.getElementById('o7-start-sbc').addEventListener('click', () => {
      state.limit = Math.max(1, Number(document.getElementById('o7-sbc-limit').value || 20));
      state.guard.stopMinRating = Number(document.getElementById('o7-stop-ovr').value || 87);
      persistState();
      startSbcLoop();
    });
    document.getElementById('o7-stop-sbc').addEventListener('click', stopAll);

    document.getElementById('o7-start-gallery').addEventListener('click', () => {
      state.galleryCategories = {
        clubs: document.getElementById('o7-gal-clubs').checked,
        leagues: document.getElementById('o7-gal-leagues').checked,
        rarities: document.getElementById('o7-gal-rarities').checked,
        campaigns: document.getElementById('o7-gal-campaigns').checked
      };
      persistState();
      startGallerySweep();
    });
    document.getElementById('o7-stop-gallery').addEventListener('click', stopAll);

    document.getElementById('o7-coins-input').addEventListener('input', (e) => {
      state.coins = Math.max(0, Number(e.target.value || 0));
      if (Native && Native.updateCoinBalance) Native.updateCoinBalance(String(state.coins), state.riskProfile);
      renderCoinsLab();
      persistState();
    });
    document.getElementById('o7-risk-select').addEventListener('change', (e) => {
      state.riskProfile = e.target.value;
      if (Native && Native.updateCoinBalance) Native.updateCoinBalance(String(state.coins), state.riskProfile);
      renderCoinsLab();
      persistState();
    });
    document.getElementById('o7-run-digest').addEventListener('click', () => {
      if (Native && Native.runDailyDigestNow) Native.runDailyDigestNow();
      setTimeout(renderCoinsLab, 800);
    });

    document.getElementById('o7-tax-buy').addEventListener('input', updateTaxCalc);
    document.getElementById('o7-tax-sell').addEventListener('input', updateTaxCalc);

    document.getElementById('o7-save-selectors').addEventListener('click', () => {
      try {
        state.selectors = JSON.parse(document.getElementById('o7-selectors-json').value);
        state.guard.costWasteGuard = document.getElementById('o7-g-waste').checked;
        state.guard.untradeableOnly = document.getElementById('o7-g-untrade').checked;
        state.guard.excludeActiveSquad = document.getElementById('o7-g-active').checked;
        state.guard.excludeSpecials = document.getElementById('o7-g-special').checked;
        state.guard.maxRatingCap = Number(document.getElementById('o7-g-maxovr').value || 84);
        state.hourlyCap = Number(document.getElementById('o7-g-hrcap').value || 35);
        persistState();
      } catch (_) {}
    });

    document.getElementById('o7-battery-btn').addEventListener('click', () => {
      if (Native && Native.requestBatteryExemption) Native.requestBatteryExemption();
    });

    document.getElementById('o7-pull-keep').addEventListener('click', () => {
      pullModal.classList.remove('open');
      stopAll();
    });
    document.getElementById('o7-pull-resume').addEventListener('click', () => {
      pullModal.classList.remove('open');
      state.paused = false;
      updatePill();
    });
  }

  hydrateState();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountUI);
  } else {
    mountUI();
  }

  window.O7FC = {
    state,
    control: function (cmd) {
      if (cmd === 'stopAll') stopAll();
      else if (cmd === 'togglePause') togglePause();
    }
  };
})();
