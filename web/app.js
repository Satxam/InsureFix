// app.js — InsureFix frontend. One page, no build step, no browser storage
// (per §11): a refresh means the session is gone from the page, even though
// it may still exist server-side until its TTL or an explicit delete.

(() => {
  // --- copy ---------------------------------------------------------------

  // tone: error (red), warn (amber), info (blue). Every §5 code is mapped.
  const MESSAGES = {
    TOO_LARGE: ['warn', 'That file is too big', 'Policies up to 20 MB work. Try a smaller copy of the PDF.'],
    NOT_PDF: ['warn', 'That isn’t a PDF', 'Please upload your policy as a PDF file.'],
    SCANNED_PDF: ['warn', 'This looks like a scanned copy', 'It has no selectable text, so it can’t be read yet. Ask your insurer for the digital PDF.'],
    ENCRYPTED: ['warn', 'This PDF is password-protected', 'Open it, save a copy without the password, and upload that.'],
    EMPTY: ['warn', 'No readable text found', 'This PDF seems to be empty or image-only.'],
    RATE_LIMITED: ['info', 'Too many uploads at once', 'Please wait a minute and try again.'],
    SESSION_NOT_FOUND: ['info', 'This session has ended', 'Your policy was deleted. Upload it again to keep going.'],
    ALREADY_ACTIVE: ['info', 'A call is already running', 'End the current call before starting another.'],
    BOLNA_ERROR: ['error', 'Voice service didn’t respond', 'Please try starting the call again in a moment.'],
    SDK_MISSING: ['error', 'Voice couldn’t load', 'Check your connection and refresh the page.'],
    MIC_BLOCKED: ['warn', 'Microphone is blocked', 'Allow microphone access in your browser’s address bar, then try again.'],
    CARD_TIMEOUT: ['info', 'Summary card isn’t ready', 'The assistant couldn’t finish the summary card. You can still ask it anything.'],
    NETWORK: ['error', 'Can’t reach the server', 'Check your internet connection and try again.'],
    BAD_UPLOAD: ['error', 'Upload didn’t go through', 'Please try again.'],
    INTERNAL_ERROR: ['error', 'Something went wrong on our side', 'Please try again.'],
  };

  // The six start-of-call searches the agent's prompt asks for (§7).
  const TOPICS = [
    { key: 'sum', label: 'Sum insured', match: /sum\s*insured/i },
    { key: 'excl', label: 'Exclusions', match: /exclu/i },
    { key: 'wait', label: 'Waiting periods', match: /waiting/i },
    { key: 'copay', label: 'Co-payment', match: /co-?\s*pay/i },
    { key: 'room', label: 'Room rent limit', match: /room/i },
    { key: 'sub', label: 'Sub-limits', match: /sub-?\s*limit/i },
  ];

  const SECTIONS = [
    ['covered', 'Covered', 'good'],
    ['not_covered', 'Not covered', 'bad'],
    ['key_numbers', 'Key numbers', 'neutral'],
    ['red_flags', 'Watch out for', 'warn'],
  ];

  const CARD_TIMEOUT_MS = 90_000;

  // --- elements -----------------------------------------------------------

  const $ = (id) => document.getElementById(id);
  const els = {
    banner: $('banner'),
    empty: $('empty-state'),
    reading: $('reading-state'),
    session: $('session-state'),
    fileInput: $('file-input'),
    dropzone: $('dropzone'),
    docName: $('doc-name'),
    docPages: $('doc-pages'),
    docExpires: $('doc-expires'),
    deleteButton: $('delete-button'),
    callStatus: $('call-status'),
    callStatusText: $('call-status-text'),
    micMeter: $('mic-meter'),
    talkButton: $('talk-button'),
    talkLabel: $('talk-label'),
    callHint: $('call-hint'),
    analysis: $('analysis'),
    analysisList: $('analysis-list'),
    cardPanel: $('card-panel'),
    cardContent: $('card-content'),
    sourcesContent: $('sources-content'),
    live: $('live-region'),
    miniBar: $('mini-bar'),
    miniStatus: $('mini-status'),
    miniEnd: $('mini-end'),
  };

  // --- state --------------------------------------------------------------

  let sessionId = null;
  let eventSource = null;
  let activeCall = null;
  let callPhase = 'idle'; // idle | connecting | on_call | ended
  let cardShown = false;
  let cardTimer = null;
  let mic = null; // { stream, ctx, raf }
  const topicsDone = new Set();

  const isLive = () => ['connecting', 'on_call', 'analysing', 'answering'].includes(callPhase);

  // --- helpers ------------------------------------------------------------

  function escapeHtml(s) {
    const div = document.createElement('div');
    div.textContent = s ?? '';
    return div.innerHTML;
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function announce(text) {
    els.live.textContent = text;
  }

  function showBanner(code) {
    const [tone, title, text] = MESSAGES[code] ?? MESSAGES.INTERNAL_ERROR;
    els.banner.dataset.tone = tone;
    els.banner.querySelector('.banner__title').textContent = title;
    els.banner.querySelector('.banner__text').textContent = text;
    els.banner.hidden = false;
  }

  function clearBanner() {
    els.banner.hidden = true;
  }

  function setView(view) {
    els.empty.hidden = view !== 'empty';
    els.reading.hidden = view !== 'reading';
    els.session.hidden = view !== 'session';
  }

  const STATUS_TEXT = {
    idle: 'Ready when you are',
    connecting: 'Connecting…',
    on_call: 'On call',
    analysing: 'Reading your policy — one moment…',
    answering: 'Ready — ask me anything',
    ended: 'Call ended — your policy has been deleted',
  };

  function setCallPhase(phase) {
    callPhase = phase;
    els.callStatus.dataset.state = phase;
    els.callStatusText.textContent = STATUS_TEXT[phase];
    const live = phase === 'on_call' || phase === 'analysing' || phase === 'answering';
    els.callStatus.dataset.state = live ? 'on_call' : phase;
    els.talkButton.dataset.mode =
      live || phase === 'connecting' ? 'end' : phase === 'ended' ? 'restart' : 'start';
    els.talkLabel.textContent = {
      idle: 'Start talking',
      connecting: 'Cancel',
      on_call: 'End call',
      analysing: 'End call',
      answering: 'End call',
      ended: 'Check another policy',
    }[phase];
    els.callHint.textContent =
      phase === 'ended'
        ? 'Your summary stays on this page until you close it.'
        : 'Use headphones so the assistant doesn’t hear itself.';
    els.deleteButton.hidden = phase === 'ended';
    els.miniStatus.textContent = STATUS_TEXT[phase];
    updateMiniBar();
  }

  // Compact End-call bar: only during a live call, only while the main
  // button is scrolled out of view (so it is never shown twice).
  let talkButtonVisible = true;
  function updateMiniBar() {
    els.miniBar.hidden = !(isLive() && !talkButtonVisible);
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      talkButtonVisible = entry.isIntersecting;
      updateMiniBar();
    }).observe(els.talkButton);
  }

  // --- upload -------------------------------------------------------------

  async function uploadFile(file) {
    clearBanner();
    setView('reading');

    const form = new FormData();
    form.append('file', file);

    let res;
    try {
      res = await fetch('/api/policy', { method: 'POST', body: form });
    } catch {
      showBanner('NETWORK');
      setView('empty');
      return;
    }

    if (!res.ok) {
      let code = 'INTERNAL_ERROR';
      try {
        code = (await res.json())?.error?.code ?? code;
      } catch {
        /* keep default */
      }
      showBanner(code);
      setView('empty');
      return;
    }

    const body = await res.json();
    sessionId = body.session_id;
    els.docName.textContent = file.name;
    els.docPages.textContent = `${plural(body.pages, 'page')} ready`;
    els.docExpires.textContent = new Date(body.expires_at).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    resetPanels();
    setCallPhase('idle');
    setView('session');
    openEvents(sessionId);
    els.talkButton.focus();
  }

  // --- live events --------------------------------------------------------

  function openEvents(id) {
    eventSource = new EventSource(`/api/session/${id}/events`);
    eventSource.addEventListener('card_updated', (e) => showCard(JSON.parse(e.data).card));
    eventSource.addEventListener('sources_shown', (e) => {
      const data = JSON.parse(e.data);
      addSources(data.query ?? '', data.results ?? []);
      markTopic(data.query ?? '');
    });
    eventSource.addEventListener('session_ended', sessionGone);
    eventSource.addEventListener('deleted', sessionGone);
  }

  function closeEvents() {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
  }

  // Server-side data is gone. If we were on a call, keep what's on screen
  // (§11 "Ended"); otherwise go back to the start.
  function sessionGone() {
    closeEvents();
    sessionId = null;
    if (isLive() || cardShown || els.sourcesContent.querySelector('.source')) {
      stopCall();
      stopAnalysis();
      setCallPhase('ended');
    } else {
      backToStart();
    }
  }

  // --- analysis + card ----------------------------------------------------

  function startAnalysis() {
    if (cardShown) return;
    topicsDone.clear();
    els.analysisList.innerHTML =
      TOPICS.map(
        (t) => `<li data-topic="${t.key}"><span class="check" aria-hidden="true"></span>${t.label}</li>`
      ).join('') +
      '<li data-topic="card" class="checklist__final"><span class="check" aria-hidden="true"></span>Preparing your summary</li>';
    setCallPhase('analysing');
    els.analysis.hidden = false;
    clearTimeout(cardTimer);
    cardTimer = setTimeout(() => {
      if (!cardShown && callPhase === 'analysing') {
        stopAnalysis();
        showBanner('CARD_TIMEOUT');
        readyToAnswer();
      }
    }, CARD_TIMEOUT_MS);
  }

  function markTopic(query) {
    if (els.analysis.hidden) return;
    for (const t of TOPICS) {
      if (t.match.test(query) && !topicsDone.has(t.key)) {
        topicsDone.add(t.key);
        els.analysisList.querySelector(`[data-topic="${t.key}"]`)?.classList.add('done');
      }
    }
    if (topicsDone.size === TOPICS.length) {
      els.analysisList.querySelector('[data-topic="card"]')?.classList.add('active');
    }
  }

  function stopAnalysis() {
    clearTimeout(cardTimer);
    els.analysis.hidden = true;
  }

  function showCard(card) {
    if (!card) return;
    stopAnalysis();
    const blocks = [];
    let total = 0;
    for (const [key, label, tone] of SECTIONS) {
      const items = card[key] ?? [];
      if (!items.length) continue;
      total += items.length;
      blocks.push(
        `<div class="card-section" data-tone="${tone}"><h3>${label}</h3><ul>` +
          items
            .map(
              (it) =>
                `<li><span>${escapeHtml(it.text)}</span><span class="page-badge page-badge--verified" title="Quote verified on this page">p. ${Number(it.page)}</span></li>`
            )
            .join('') +
          '</ul></div>'
      );
    }
    els.cardContent.innerHTML = total
      ? blocks.join('')
      : '<p class="empty-note">The agent’s summary points couldn’t be matched to your document, so none are shown. Ask it directly instead.</p>';
    els.cardPanel.hidden = false;
    els.cardPanel.classList.add('reveal');
    cardShown = true;
    readyToAnswer();
    announce(`Policy summary ready: ${plural(total, 'verified point')}.`);
  }

  // Analysis is over: tell the user (screen + screen reader) they can ask.
  function readyToAnswer() {
    if (callPhase === 'analysing') {
      setCallPhase('answering');
      announce('Your policy is ready. Ask me anything.');
    }
  }

  // A plain-language name for what was looked up ("room rent limit" ->
  // "Room rent limit"; the six opening topics use their checklist label).
  function topicLabel(query) {
    const known = TOPICS.find((t) => t.match.test(query));
    if (known) return known.label;
    const q = query.trim();
    return q ? q[0].toUpperCase() + q.slice(1) : 'Your question';
  }

  // Passages are excerpts that can start or stop mid-sentence: mark the cut
  // ends so they read as excerpts, not broken text.
  function excerpt(text) {
    let t = String(text ?? '').trim();
    if (/^[a-z]/.test(t)) t = '…' + t;
    if (!/[.!?:)]$/.test(t)) t += '…';
    return t;
  }

  const passageHtml = (r) =>
    `<blockquote class="source"><p class="source__text">${escapeHtml(excerpt(r.text))}</p>` +
    `<footer><span class="page-badge">Page ${Number(r.page)}</span>` +
    `<button type="button" class="text-button" data-action="expand">Read full passage</button></footer></blockquote>`;

  // One collapsible row per lookup. Closed by default: the topic and its
  // pages are enough at a glance; the exact lines are one tap away. Only an
  // answer to the user's own question (after analysis) opens by itself.
  function addSources(query, results) {
    els.sourcesContent.querySelector('.empty-note')?.remove();
    const label = topicLabel(query);
    const pages = [...new Set(results.map((r) => Number(r.page)))];
    const row = document.createElement('details');
    row.className = 'lookup reveal';
    row.open = callPhase === 'answering' && results.length > 0;
    if (row.open) els.sourcesContent.querySelectorAll('details.lookup[open]').forEach((d) => (d.open = false));

    const meta = results.length
      ? `<span class="lookup__pages">${pages
          .slice(0, 3)
          .map((p) => `<span class="page-badge">p. ${p}</span>`)
          .join('')}${pages.length > 3 ? `<span class="lookup__extra">+${pages.length - 3}</span>` : ''}</span>`
      : '<span class="lookup__none">Not in your policy</span>';
    const [top, ...rest] = results;
    const body = results.length
      ? passageHtml(top) +
        (rest.length
          ? `<div class="lookup__more" hidden>${rest.map(passageHtml).join('')}</div>` +
            `<button type="button" class="text-button" data-action="more">More from this policy (${rest.length})</button>`
          : '')
      : '<p class="source-none">Your policy doesn’t mention this. Ask your insurer directly.</p>';

    row.innerHTML =
      `<summary><span class="lookup__chevron" aria-hidden="true"></span><span class="lookup__topic">${escapeHtml(label)}</span>${meta}</summary>` +
      `<div class="lookup__body">${body}</div>`;
    els.sourcesContent.prepend(row);
    announce(results.length ? `${label}: found on page ${pages.join(', ')}.` : `${label}: not mentioned in the policy.`);
  }

  function resetPanels() {
    cardShown = false;
    stopAnalysis();
    els.cardPanel.hidden = true;
    els.cardContent.innerHTML = '';
    els.sourcesContent.innerHTML =
      '<p class="empty-note">Start talking — each topic the assistant checks appears here with its page numbers.</p>';
  }

  // --- mic meter (real input level, only while the mic is open) ------------

  async function startMicMeter() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const bars = [...els.micMeter.querySelectorAll('span')];
      const weights = bars.map((_, i) => 0.35 + 0.65 * Math.abs(Math.sin((i % 9) * 1.7 + 0.6)));
      mic = { stream, ctx, raf: 0 };
      els.micMeter.hidden = false;
      els.session.classList.add('mic-live');
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
        const level = Math.min(1, peak / 64);
        bars.forEach((b, i) => {
          const h = Math.max(0.12, Math.min(1, level * 1.6 * weights[i]));
          b.style.transform = `scaleY(${h})`;
        });
        mic.raf = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      els.micMeter.hidden = true; // the call itself still works
    }
  }

  function stopMicMeter() {
    if (!mic) return;
    cancelAnimationFrame(mic.raf);
    mic.stream.getTracks().forEach((t) => t.stop());
    mic.ctx.close();
    mic = null;
    els.micMeter.hidden = true;
    els.session.classList.remove('mic-live');
  }

  // --- voice ---------------------------------------------------------------

  async function startCall() {
    if (!sessionId || activeCall || callPhase === 'connecting') return;
    if (typeof window.BolnaWebCall === 'undefined') {
      showBanner('SDK_MISSING');
      return;
    }
    clearBanner();
    setCallPhase('connecting');

    try {
      const res = await fetch('/api/voice-session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
      });
      if (!res.ok) {
        let code = 'BOLNA_ERROR';
        try {
          code = (await res.json())?.error?.code ?? code;
        } catch {
          /* keep default */
        }
        showBanner(code);
        setCallPhase('idle');
        return;
      }
      const session = await res.json();
      const call = new window.BolnaWebCall({ session });
      call.on?.('error', () => {
        showBanner('BOLNA_ERROR');
        endCall();
      });
      call.on?.('end', () => endCall());
      call.on?.('call-end', () => endCall());

      await call.start({ session });
      if (callPhase !== 'connecting') {
        // user pressed Cancel while connecting
        try { call.stop?.(); } catch { /* ignore */ }
        return;
      }
      activeCall = call;
      setCallPhase('on_call');
      startMicMeter();
      startAnalysis();
    } catch (err) {
      showBanner(err?.name === 'NotAllowedError' ? 'MIC_BLOCKED' : 'BOLNA_ERROR');
      setCallPhase('idle');
    }
  }

  function stopCall() {
    stopMicMeter();
    if (activeCall) {
      try {
        (activeCall.stop ?? activeCall.end ?? activeCall.hangup ?? activeCall.disconnect)?.call(activeCall);
      } catch {
        /* best-effort */
      }
      activeCall = null;
    }
  }

  // User (or SDK) ended the call: hang up and tell the server, which
  // deletes the session (§10) -- the 'deleted' event then moves us to Ended.
  function endCall() {
    const wasLive = isLive();
    stopCall();
    stopAnalysis();
    if (!wasLive) return;
    if (sessionId) {
      setCallPhase('ended');
      fetch(`/api/session/${sessionId}/end`, { method: 'POST', keepalive: true }).catch(() => {});
    } else {
      setCallPhase('ended');
    }
  }

  async function deleteNow() {
    if (!sessionId) return;
    const id = sessionId;
    stopCall();
    closeEvents();
    sessionId = null;
    try {
      await fetch(`/api/session/${id}`, { method: 'DELETE' });
    } catch {
      /* the TTL sweep still removes it */
    }
    backToStart();
  }

  function backToStart() {
    stopCall();
    closeEvents();
    sessionId = null;
    resetPanels();
    setCallPhase('idle');
    els.fileInput.value = '';
    setView('empty');
  }

  // --- wiring ----------------------------------------------------------------

  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) uploadFile(file);
  });
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropzone.classList.add('is-over');
  });
  els.dropzone.addEventListener('dragleave', () => els.dropzone.classList.remove('is-over'));
  els.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('is-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) uploadFile(file);
  });

  els.talkButton.addEventListener('click', () => {
    if (isLive()) endCall();
    else if (callPhase === 'ended') backToStart();
    else startCall();
  });
  els.deleteButton.addEventListener('click', deleteNow);

  // Evidence rows: expand one passage, or reveal the other passages.
  els.sourcesContent.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'expand') {
      const open = btn.closest('.source').classList.toggle('is-full');
      btn.textContent = open ? 'Show less' : 'Read full passage';
    } else if (btn.dataset.action === 'more') {
      btn.previousElementSibling.hidden = false;
      btn.remove();
    }
  });
  els.miniEnd.addEventListener('click', endCall);
  els.banner.querySelector('.banner__close').addEventListener('click', clearBanner);

  window.addEventListener('pagehide', () => {
    if (sessionId) navigator.sendBeacon?.(`/api/session/${sessionId}/end`);
  });

  setView('empty');
})();
