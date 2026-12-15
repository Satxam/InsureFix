// app.js — InsureFix frontend. One page, no build step, no browser storage
// (per §11): a refresh means the session is gone from the page, even though
// it may still exist server-side until its TTL or an explicit delete.

(() => {
  const ERROR_MESSAGES = {
    TOO_LARGE: 'That file is too large (max 20 MB).',
    NOT_PDF: 'That does not look like a PDF.',
    SCANNED_PDF: 'This looks like a scanned PDF with no selectable text — OCR is not supported yet.',
    ENCRYPTED: 'This PDF is password-protected. Please remove the password and try again.',
    EMPTY: 'No readable text was found in this PDF.',
    RATE_LIMITED: 'Too many uploads right now — please wait a minute and try again.',
    SESSION_NOT_FOUND: 'This session has ended or expired.',
    BAD_UPLOAD: 'Could not read the upload — please try again.',
    INTERNAL_ERROR: 'Something went wrong on our end.',
  };

  const els = {
    errorBanner: document.getElementById('error-banner'),
    emptyState: document.getElementById('empty-state'),
    readingState: document.getElementById('reading-state'),
    readyState: document.getElementById('ready-state'),
    fileInput: document.getElementById('file-input'),
    dropzone: document.getElementById('empty-state'),
    readyPages: document.getElementById('ready-pages'),
    readyExpires: document.getElementById('ready-expires'),
    deleteButton: document.getElementById('delete-button'),
    cardContent: document.getElementById('card-content'),
    sourcesContent: document.getElementById('sources-content'),
    talkButton: document.getElementById('talk-button'),
    micLevel: document.getElementById('mic-level'),
    micLevelLabel: document.getElementById('mic-level-label'),
  };

  let sessionId = null;
  let eventSource = null;
  let activeCall = null; // the BolnaWebCall instance, while a call is live

  function showError(message) {
    els.errorBanner.textContent = message;
    els.errorBanner.hidden = false;
  }

  function clearError() {
    els.errorBanner.hidden = true;
    els.errorBanner.textContent = '';
  }

  function setState(state) {
    els.emptyState.hidden = state !== 'empty';
    els.readingState.hidden = state !== 'reading';
    els.readyState.hidden = state !== 'ready';
  }

  function resetToEmpty() {
    endVoiceCall();
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    sessionId = null;
    els.cardContent.innerHTML = '<p class="muted">Nothing yet — the card fills in once the agent has looked through your policy.</p>';
    els.sourcesContent.innerHTML = '<p class="muted">Nothing yet — passages the agent found will appear here, with their page numbers.</p>';
    setState('empty');
  }

  async function uploadFile(file) {
    clearError();
    setState('reading');

    const form = new FormData();
    form.append('file', file);

    let res;
    try {
      res = await fetch('/api/policy', { method: 'POST', body: form });
    } catch (err) {
      showError('Could not reach the server — please check your connection.');
      setState('empty');
      return;
    }

    if (!res.ok) {
      let code = 'INTERNAL_ERROR';
      try {
        const body = await res.json();
        code = body?.error?.code ?? code;
      } catch {
        /* ignore parse failure */
      }
      showError(ERROR_MESSAGES[code] ?? `Upload failed (${code}).`);
      setState('empty');
      return;
    }

    const body = await res.json();
    sessionId = body.session_id;
    els.readyPages.textContent = `${body.pages}`;
    els.readyExpires.textContent = new Date(body.expires_at).toLocaleTimeString();
    setState('ready');
    openEvents(sessionId);
  }

  function openEvents(id) {
    eventSource = new EventSource(`/api/session/${id}/events`);

    eventSource.addEventListener('card_updated', (e) => {
      renderCard(JSON.parse(e.data).card);
    });

    eventSource.addEventListener('sources_shown', (e) => {
      renderSources(JSON.parse(e.data).results ?? []);
    });

    eventSource.addEventListener('session_ended', () => {
      resetToEmpty();
    });

    eventSource.addEventListener('deleted', () => {
      resetToEmpty();
    });

    eventSource.onerror = () => {
      // The browser's EventSource retries on its own; nothing to do here
      // beyond letting it reconnect, unless the session is simply gone.
    };
  }

  const SECTION_LABELS = {
    covered: 'Covered',
    not_covered: 'Not covered',
    key_numbers: 'Key numbers',
    red_flags: 'Red flags',
  };

  function renderCard(card) {
    if (!card) return;
    const parts = [];
    for (const [key, label] of Object.entries(SECTION_LABELS)) {
      const items = card[key] ?? [];
      if (items.length === 0) continue;
      parts.push(`<div class="card-section"><h3>${label}</h3>`);
      for (const item of items) {
        parts.push(
          `<div class="card-item"><div>${escapeHtml(item.text)}</div><div class="page-badge">Page ${item.page}</div></div>`
        );
      }
      parts.push('</div>');
    }
    els.cardContent.innerHTML = parts.length
      ? parts.join('')
      : '<p class="muted">No verified items yet.</p>';
  }

  function renderSources(results) {
    if (results.length === 0) {
      els.sourcesContent.innerHTML = '<p class="muted">The policy does not mention that.</p>';
      return;
    }
    els.sourcesContent.innerHTML = results
      .map(
        (r) =>
          `<div class="source-item"><div>${escapeHtml(r.text)}</div><div class="page-badge">Page ${r.page}</div></div>`
      )
      .join('');
  }

  function escapeHtml(s) {
    const div = document.createElement('div');
    div.textContent = s ?? '';
    return div.innerHTML;
  }

  async function deleteCurrentSession() {
    if (!sessionId) return;
    try {
      await fetch(`/api/session/${sessionId}`, { method: 'DELETE' });
    } finally {
      resetToEmpty();
    }
  }

  // --- voice (Phase 5) ---------------------------------------------------
  // UNVERIFIED pending a real test call: Bolna's own docs disagreed with
  // each other on @bolna/web-call's event and method names across cached
  // copies. This uses the best-documented shape (call.start({userData}),
  // an 'error' event, and a guess at lifecycle event names) but the exact
  // names will very likely need a one-time correction once this is tried
  // against a real call -- check the browser console for what actually
  // fires and fix the .on(...) lines below to match.

  function setTalkingUI(isTalking) {
    els.talkButton.textContent = isTalking ? '⏹️ End call' : '🎙️ Talk';
    els.micLevel.hidden = !isTalking;
  }

  async function startVoiceCall() {
    if (!sessionId || activeCall) return;
    if (typeof window.BolnaWebCall === 'undefined') {
      showError('Voice isn’t available right now (the call SDK did not load).');
      return;
    }

    clearError();
    els.talkButton.disabled = true;
    try {
      const res = await fetch('/api/voice-session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
      });
      if (!res.ok) {
        let code = 'INTERNAL_ERROR';
        try {
          code = (await res.json())?.error?.code ?? code;
        } catch {
          /* ignore parse failure */
        }
        showError(
          code === 'ALREADY_ACTIVE'
            ? 'A call is already active for this policy.'
            : 'Could not start the call — please try again.'
        );
        return;
      }
      const session = await res.json();

      const call = new window.BolnaWebCall({ session });
      call.on?.('error', (err) => {
        showError(`Call error: ${err?.message ?? err?.code ?? 'unknown'}`);
        endVoiceCall();
      });
      call.on?.('end', () => endVoiceCall());
      call.on?.('call-end', () => endVoiceCall());

      await call.start({ session });
      activeCall = call;
      setTalkingUI(true);
    } catch (err) {
      showError('Could not start the call — please try again.');
    } finally {
      els.talkButton.disabled = false;
    }
  }

  function endVoiceCall() {
    if (activeCall) {
      try {
        (activeCall.stop ?? activeCall.end ?? activeCall.hangup ?? activeCall.disconnect)?.call(activeCall);
      } catch {
        /* best-effort cleanup */
      }
      activeCall = null;
    }
    setTalkingUI(false);
  }

  // --- wiring ---

  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) uploadFile(file);
  });

  els.dropzone.addEventListener('dragover', (e) => e.preventDefault());
  els.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) uploadFile(file);
  });

  els.deleteButton.addEventListener('click', deleteCurrentSession);

  els.talkButton.addEventListener('click', () => {
    if (activeCall) {
      endVoiceCall();
    } else {
      startVoiceCall();
    }
  });

  // Best-effort cleanup if the tab is closed mid-session (§3/§10).
  window.addEventListener('pagehide', () => {
    if (sessionId) {
      navigator.sendBeacon?.(`/api/session/${sessionId}/end`);
    }
  });

  setState('empty');
})();
