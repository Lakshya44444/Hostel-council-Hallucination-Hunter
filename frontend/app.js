/**
 * Hallucination Hunter — Frontend Application Logic
 *
 * Handles:
 *  - File drag-and-drop and upload to /upload-documents
 *  - LLM text verification via /verify
 *  - Annotated HTML rendering with claim highlights
 *  - Trust score progress bar animation
 *  - Claim tooltip display on click
 *  - Evidence panel sync
 *  - Corrections panel rendering
 *  - Loading overlay with step progression
 *  - Toast notifications
 */

const API_BASE = '';  // Same origin — FastAPI serves both frontend and API

// Demo LLM output used by the "Demo" button. Fetched from the backend's
// /demo mount; this is the fallback text if the fetch fails.
const DEMO_TEXT_FALLBACK =
  'According to the Metropolitan General Hospital Hypertension Treatment Protocol, ' +
  'hypertension is defined as a sustained blood pressure of 130/80 mmHg or higher. ' +
  'Ramipril is the formulary-preferred ACE inhibitor, with a recommended starting ' +
  'dose of 2.5 mg once daily. The maximum daily dose of hydrochlorothiazide is 50 mg ' +
  'once daily, and amlodipine should be started at 10 mg once daily in all patients.';


// ── State ────────────────────────────────────────────────────────────────────
let selectedFiles = [];
let isIndexed = false;
let currentResults = null;
let activeTooltipEl = null;
let loadingStepInterval = null;

// ── DOM refs ────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const elems = {
  llmInput:         $('llmInput'),
  charCount:        $('charCount'),
  btnClear:         $('btnClear'),
  btnVerify:        $('btnVerify'),
  btnRestart:       $('btnRestart'),
  btnDemo:          $('btnDemo'),
  btnUpload:        $('btnUpload'),
  fileInput:        $('fileInput'),
  dropzone:         $('dropzone'),
  fileList:         $('fileList'),
  dropzoneBadge:    $('dropzoneBadge'),
  inputMode:        $('inputMode'),
  resultsMode:      $('resultsMode'),
  annotatedOutput:  $('annotatedOutput'),
  correctionsPanel: $('correctionsPanel'),
  correctionsList:  $('correctionsList'),
  correctionsBadge: $('correctionsBadge'),
  loadingOverlay:   $('loadingOverlay'),
  loadingText:      $('loadingText'),
  indexStatus:      $('indexStatus'),
  indexStatusText:  $('indexStatusText'),
  sourceViewer:     $('sourceViewer'),
  sourceViewerBody: $('sourceViewerBody'),
  evidenceViewer:   $('evidenceViewer'),
  evidenceClose:    $('evidenceClose'),
  evidenceClaimText:$('evidenceClaimText'),
  evidenceMeta:     $('evidenceMeta'),
  evidenceQuote:    $('evidenceQuote'),
  evidenceReasoning:$('evidenceReasoning'),
  trustFill:        $('trustFill'),
  trustPct:         $('trustPct'),
  statSupported:    $('statSupported'),
  statContradicted: $('statContradicted'),
  statUnverifiable: $('statUnverifiable'),
  claimTooltip:     $('claimTooltip'),
  toastContainer:   $('toastContainer'),
};

// ── Toast Notifications ──────────────────────────────────────────────────────
/**
 * Show a toast message.
 * @param {string} message - The message to display.
 * @param {'success'|'error'|'info'} type - Toast type.
 * @param {number} duration - Duration in ms before auto-dismiss.
 */
function showToast(message, type = 'info', duration = 4000) {
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span class="toast-icon">${icons[type]}</span><span>${message}</span>`;
  elems.toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-out');
    toast.addEventListener('animationend', () => toast.remove());
  }, duration);
}

// ── Loading Overlay ──────────────────────────────────────────────────────────
const LOADING_STEPS = ['step1', 'step2', 'step3', 'step4', 'step5'];
let currentLoadingStep = 0;

/**
 * Show the loading overlay and begin step animation.
 * @param {string} text - Main loading message.
 */
function showLoading(text = 'Processing…') {
  elems.loadingText.textContent = text;
  elems.loadingOverlay.classList.remove('hidden');
  currentLoadingStep = 0;

  // Reset all steps
  LOADING_STEPS.forEach(id => {
    const el = $(id);
    el.classList.remove('active', 'done');
  });
  $('step1').classList.add('active');

  // Advance steps automatically
  loadingStepInterval = setInterval(() => {
    if (currentLoadingStep < LOADING_STEPS.length - 1) {
      $(LOADING_STEPS[currentLoadingStep]).classList.remove('active');
      $(LOADING_STEPS[currentLoadingStep]).classList.add('done');
      currentLoadingStep++;
      $(LOADING_STEPS[currentLoadingStep]).classList.add('active');
    }
  }, 4000);
}

/** Hide the loading overlay. */
function hideLoading() {
  clearInterval(loadingStepInterval);
  elems.loadingOverlay.classList.add('hidden');
  // Mark all steps done
  LOADING_STEPS.forEach(id => {
    const el = $(id);
    el.classList.remove('active');
    el.classList.add('done');
  });
}

// ── Trust Score Meter ────────────────────────────────────────────────────────
/**
 * Animate the trust score bar to a given value.
 * @param {number} score - Score 0-100.
 * @param {object} summary - {supported, contradicted, unverifiable, total}.
 */
function animateTrustScore(score, summary) {
  const fill = elems.trustFill;

  // Choose bar colour based on score
  let barColor;
  if (score <= 40) {
    barColor = 'linear-gradient(90deg, #dc2626, #ef4444)';
  } else if (score <= 70) {
    barColor = 'linear-gradient(90deg, #d97706, #fbbf24)';
  } else {
    barColor = 'linear-gradient(90deg, #059669, #34d399)';
  }

  fill.style.background = barColor;
  fill.style.width = `${score}%`;
  elems.trustPct.textContent = `${score}/100`;

  elems.statSupported.textContent   = `✓ ${summary.supported} Supported`;
  elems.statContradicted.textContent = `✗ ${summary.contradicted} Contradicted`;
  elems.statUnverifiable.textContent = `? ${summary.unverifiable} Unverifiable`;
}

// ── File Handling ────────────────────────────────────────────────────────────
/** Format bytes to human-readable string. */
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/** Render the list of selected files in the UI. */
function renderFileList() {
  elems.fileList.innerHTML = '';
  elems.dropzoneBadge.textContent = `${selectedFiles.length} file${selectedFiles.length !== 1 ? 's' : ''}`;
  elems.btnUpload.disabled = selectedFiles.length === 0;

  selectedFiles.forEach((file, i) => {
    const icon = file.name.endsWith('.pdf') ? '📄' : '📝';
    const item = document.createElement('div');
    item.className = 'file-item';
    item.innerHTML = `
      <span class="file-icon">${icon}</span>
      <div class="file-info">
        <div class="file-name" title="${file.name}">${file.name}</div>
        <div class="file-size">${formatBytes(file.size)}</div>
      </div>
      <button class="file-remove" data-idx="${i}" title="Remove file" aria-label="Remove ${file.name}">×</button>
    `;
    elems.fileList.appendChild(item);
  });

  // Remove button listeners
  elems.fileList.querySelectorAll('.file-remove').forEach(btn => {
    btn.addEventListener('click', e => {
      const idx = parseInt(e.currentTarget.dataset.idx);
      selectedFiles.splice(idx, 1);
      renderFileList();
    });
  });
}

/** Add files to the selectedFiles list (deduplicate by name). */
function addFiles(newFiles) {
  const existingNames = new Set(selectedFiles.map(f => f.name));
  Array.from(newFiles).forEach(f => {
    if (!existingNames.has(f.name)) {
      selectedFiles.push(f);
      existingNames.add(f.name);
    }
  });
  renderFileList();
}

// Dropzone click
elems.dropzone.addEventListener('click', () => elems.fileInput.click());
elems.dropzone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') elems.fileInput.click(); });
elems.fileInput.addEventListener('change', e => addFiles(e.target.files));

// Drag-and-drop
elems.dropzone.addEventListener('dragover', e => { e.preventDefault(); elems.dropzone.classList.add('drag-over'); });
elems.dropzone.addEventListener('dragleave', () => elems.dropzone.classList.remove('drag-over'));
elems.dropzone.addEventListener('drop', e => {
  e.preventDefault();
  elems.dropzone.classList.remove('drag-over');
  addFiles(e.dataTransfer.files);
});

// ── Document Upload ──────────────────────────────────────────────────────────
/**
 * Upload selected documents to the backend for indexing.
 */
async function uploadDocuments() {
  if (selectedFiles.length === 0) return;

  showLoading('Indexing documents…');
  elems.btnUpload.disabled = true;

  const formData = new FormData();
  selectedFiles.forEach(f => formData.append('files', f));

  try {
    const res = await fetch(`${API_BASE}/upload-documents`, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Unknown error' }));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }

    const data = await res.json();
    hideLoading();

    isIndexed = true;
    elems.indexStatus.classList.remove('hidden');
    elems.indexStatusText.textContent =
      `${data.num_chunks} chunks indexed from ${data.doc_ids.length} document(s)`;

    loadSourceViewer();
    showToast(`✓ ${data.num_chunks} chunks indexed from ${selectedFiles.length} file(s)`, 'success');
  } catch (err) {
    hideLoading();
    showToast(`Upload failed: ${err.message}`, 'error', 6000);
    elems.btnUpload.disabled = false;
  }
}

elems.btnUpload.addEventListener('click', uploadDocuments);

// ── Char Counter ─────────────────────────────────────────────────────────────
elems.llmInput.addEventListener('input', () => {
  const len = elems.llmInput.value.length;
  elems.charCount.textContent = `${len.toLocaleString()} character${len !== 1 ? 's' : ''}`;
});

elems.btnClear.addEventListener('click', () => {
  elems.llmInput.value = '';
  elems.charCount.textContent = '0 characters';
});

// ── Demo Button ───────────────────────────────────────────────────────────────
elems.btnDemo.addEventListener('click', async () => {
  // Step 1: Load the demo LLM text into the textarea (fetch from /demo, fall back to inline text)
  let demoText = DEMO_TEXT_FALLBACK;
  try {
    const txtRes = await fetch(`${API_BASE}/demo/demo_llm_output.txt`);
    if (txtRes.ok) demoText = (await txtRes.text()).trim();
  } catch { /* use fallback */ }
  elems.llmInput.value = demoText;
  elems.charCount.textContent = `${demoText.length.toLocaleString()} characters`;

  // Step 2: Tell the backend to load the demo source file directly from disk
  showLoading('Loading demo documents…');
  elems.btnDemo.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/load-demo`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Unknown error' }));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }

    const data = await res.json();
    hideLoading();
    elems.btnDemo.disabled = false;

    // Mark as indexed and update right panel UI
    isIndexed = true;
    elems.indexStatus.classList.remove('hidden');
    elems.indexStatusText.textContent =
      `${data.num_chunks} chunks indexed from demo_source.txt`;

    // Add a fake file entry so the panel looks populated
    elems.fileList.innerHTML = `
      <div class="file-item">
        <span class="file-icon">📝</span>
        <div class="file-info">
          <div class="file-name">demo_source.txt</div>
          <div class="file-size">${data.num_chunks} chunks indexed</div>
        </div>
      </div>`;
    elems.dropzoneBadge.textContent = '1 file';

    loadSourceViewer();
    showToast('✓ Demo ready! Click "Verify with AI" to fact-check.', 'success', 5000);

  } catch (err) {
    hideLoading();
    elems.btnDemo.disabled = false;
    isIndexed = false;
    showToast(`Demo load failed: ${err.message}`, 'error', 7000);
  }
});

// ── Verification Pipeline ────────────────────────────────────────────────────
/**
 * Send LLM text to the backend for full fact-checking.
 */
async function runVerification() {
  const text = elems.llmInput.value.trim();
  if (!text) {
    showToast('Please paste some LLM text first.', 'error');
    return;
  }
  // If no documents indexed yet, auto-load the demo document silently
  if (!isIndexed) {
    showLoading('Auto-loading demo documents…');
    try {
      const demoRes = await fetch(`${API_BASE}/load-demo`);
      if (!demoRes.ok) throw new Error('Could not auto-load demo documents.');
      const demoData = await demoRes.json();
      isIndexed = true;
      elems.indexStatus.classList.remove('hidden');
      elems.indexStatusText.textContent = `${demoData.num_chunks} chunks indexed from demo_source.txt`;
      elems.fileList.innerHTML = `
        <div class="file-item">
          <span class="file-icon">📝</span>
          <div class="file-info">
            <div class="file-name">demo_source.txt</div>
            <div class="file-size">${demoData.num_chunks} chunks indexed</div>
          </div>
        </div>`;
      elems.dropzoneBadge.textContent = '1 file';
      loadSourceViewer();
    } catch (autoErr) {
      hideLoading();
      showToast('No documents indexed. Please upload a source document first.', 'error', 5000);
      return;
    }
  }

  showLoading('Running fact-check pipeline…');
  elems.btnVerify.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ llm_output: text }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Unknown error' }));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }

    const data = await res.json();
    hideLoading();
    currentResults = data;

    renderResults(data);
    animateTrustScore(data.trust_score, data.summary);
    showToast(`Verification complete! Trust score: ${data.trust_score}/100`, 'success');
  } catch (err) {
    hideLoading();
    showToast(`Verification failed: ${err.message}`, 'error', 8000);
    elems.btnVerify.disabled = false;
  }
}

elems.btnVerify.addEventListener('click', runVerification);

// Restart
elems.btnRestart.addEventListener('click', () => {
  elems.inputMode.classList.remove('hidden');
  elems.resultsMode.classList.add('hidden');
  elems.correctionsPanel.classList.add('hidden');
  elems.evidenceViewer.classList.add('hidden');
  elems.llmInput.value = '';
  elems.charCount.textContent = '0 characters';
  elems.btnVerify.disabled = false;
  currentResults = null;
  hideTooltip();
});

// ── Render Results ────────────────────────────────────────────────────────────
/**
 * Render annotated HTML and corrections from the API response.
 * @param {object} data - VerificationResult from the API.
 */
function renderResults(data) {
  // Switch to results mode
  elems.inputMode.classList.add('hidden');
  elems.resultsMode.classList.remove('hidden');

  // Inject annotated HTML
  elems.annotatedOutput.innerHTML = data.annotated_html;

  // Attach tooltip handlers to all verdict spans
  elems.annotatedOutput.querySelectorAll('[data-claim-id]').forEach(span => {
    span.addEventListener('click', e => handleClaimClick(e, span, data.claims));
    span.addEventListener('mouseenter', e => handleClaimHover(e, span));
    span.addEventListener('mouseleave', hideTooltip);
    span.style.cursor = 'pointer';
  });

  // Corrections
  const contradicted = data.claims.filter(c => c.verdict === 'CONTRADICTED' && c.correction);
  if (contradicted.length > 0) {
    elems.correctionsPanel.classList.remove('hidden');
    elems.correctionsBadge.textContent = contradicted.length;
    elems.correctionsList.innerHTML = '';
    contradicted.forEach(claim => {
      const item = document.createElement('div');
      item.className = 'correction-item';
      item.innerHTML = `
        <div class="correction-claim-num">Claim #${claim.id}</div>
        <div class="correction-original">${escHtml(claim.text)}</div>
        <div class="correction-arrow">↓</div>
        <div class="correction-fixed">${escHtml(claim.correction)}</div>
      `;
      elems.correctionsList.appendChild(item);
    });
  }
}

// ── Claim Tooltip ─────────────────────────────────────────────────────────────
/**
 * Show claim details in the floating tooltip on hover.
 */
function handleClaimHover(e, span) {
  const verdict  = span.dataset.verdict;
  const conf     = parseFloat(span.dataset.confidence || 0);
  const reasoning = span.dataset.reasoning || '';
  const evidence = span.dataset.evidence || '';

  const tt = elems.claimTooltip;
  const verdictEl = tt.querySelector('#tooltipVerdict');
  verdictEl.textContent = verdict;
  verdictEl.className = `tooltip-verdict ${verdict.toLowerCase()}`;

  $('tooltipConfidence').textContent = `Confidence: ${(conf * 100).toFixed(0)}%`;
  $('tooltipReasoning').textContent  = reasoning;
  $('tooltipEvidence').textContent   = evidence || '(no evidence snippet)';

  tt.classList.remove('hidden');
  positionTooltip(e, tt);
  activeTooltipEl = tt;
}

/** Position the tooltip near the cursor, keeping it on screen. */
function positionTooltip(e, tt) {
  const margin = 12;
  let x = e.clientX + margin;
  let y = e.clientY + margin;

  const ttW = 340, ttH = 200;
  if (x + ttW > window.innerWidth)  x = e.clientX - ttW - margin;
  if (y + ttH > window.innerHeight) y = e.clientY - ttH - margin;

  tt.style.left = `${x}px`;
  tt.style.top  = `${y}px`;
}

/** Hide the claim tooltip. */
function hideTooltip() {
  elems.claimTooltip.classList.add('hidden');
  activeTooltipEl = null;
}

// Update tooltip position on mousemove within annotated output
elems.annotatedOutput.addEventListener('mousemove', e => {
  if (activeTooltipEl && !elems.claimTooltip.classList.contains('hidden')) {
    positionTooltip(e, elems.claimTooltip);
  }
});

/**
 * On claim click: show the evidence panel on the right with the matching evidence.
 */
function handleClaimClick(e, span, allClaims) {
  e.stopPropagation();
  const claimId = parseInt(span.dataset.claimId);
  const claim = allClaims.find(c => c.id === claimId);
  if (!claim) return;

  elems.evidenceViewer.classList.remove('hidden');
  elems.evidenceClaimText.textContent = `"${claim.text}"`;

  const verdictColor = {
    SUPPORTED: '#34d399',
    CONTRADICTED: '#f87171',
    UNVERIFIABLE: '#fbbf24',
  }[claim.verdict] || '#a78bfa';

  elems.evidenceMeta.innerHTML =
    `<span style="color:${verdictColor};font-weight:700">${claim.verdict}</span> · ` +
    `Confidence: ${(claim.confidence * 100).toFixed(0)}% · ` +
    (claim.source_doc_id ? `Doc: ${claim.source_doc_id} · Chunk: ${claim.source_chunk_id}` : 'No source');

  elems.evidenceQuote.textContent = claim.evidence_snippet || '(No direct evidence snippet available)';
  elems.evidenceReasoning.textContent = claim.reasoning || '';

  // Auto-scroll the source document viewer to the exact paragraph (split-screen link)
  highlightSourceChunk(claim.source_doc_id, claim.source_chunk_id);

  // Smooth scroll to evidence panel
  elems.evidenceViewer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

elems.evidenceClose.addEventListener('click', () => {
  elems.evidenceViewer.classList.add('hidden');
});

// Hide tooltip when clicking elsewhere
document.addEventListener('click', e => {
  if (!elems.claimTooltip.contains(e.target)) {
    hideTooltip();
  }
});

// ── Utility ──────────────────────────────────────────────────────────────────
/** HTML-escape a string. */
function escHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── Source Document Viewer (split-screen) ────────────────────────────────────
/**
 * Fetch all indexed source chunks and render them in the right-hand viewer.
 * Each chunk gets an id of `chunk-{doc_id}-{chunk_id}` so a claim click can
 * scroll directly to the paragraph it was verified against.
 */
async function loadSourceViewer() {
  try {
    const res = await fetch(`${API_BASE}/source-chunks`);
    if (!res.ok) return;
    const data = await res.json();
    if (!data.chunks || data.chunks.length === 0) return;

    elems.sourceViewerBody.innerHTML = data.chunks.map(c => {
      const page = c.page_num != null ? ` · p.${c.page_num}` : '';
      return `
        <div class="source-chunk" id="chunk-${c.doc_id}-${c.chunk_id}"
             data-doc="${c.doc_id}" data-chunk="${c.chunk_id}">
          <div class="source-chunk-meta">${c.doc_id} · #${c.chunk_id}${page}</div>
          <div class="source-chunk-text">${escHtml(c.text)}</div>
        </div>`;
    }).join('');

    elems.sourceViewer.classList.remove('hidden');
  } catch (err) {
    console.warn('[Hallucination Hunter] Could not load source viewer:', err);
  }
}

/** Scroll the source viewer to a chunk and flash-highlight it. */
function highlightSourceChunk(docId, chunkId) {
  if (docId == null || chunkId == null) return;
  const target = $(`chunk-${docId}-${chunkId}`);
  if (!target) return;

  elems.sourceViewerBody.querySelectorAll('.source-chunk.active')
    .forEach(el => el.classList.remove('active'));
  target.classList.add('active');
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ── Keyboard shortcuts ───────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  // Ctrl/Cmd + Enter to verify
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    if (!elems.btnVerify.disabled && !elems.inputMode.classList.contains('hidden')) {
      runVerification();
    }
  }
  // Escape to hide tooltip
  if (e.key === 'Escape') {
    hideTooltip();
    elems.evidenceViewer.classList.add('hidden');
  }
});

// ── Init ──────────────────────────────────────────────────────────────────────
(async function init() {
  // Check backend health on load
  try {
    const r = await fetch(`${API_BASE}/health`);
    const d = await r.json();
    if (d.status === 'ok') {
      console.log('[Hallucination Hunter] Backend is healthy ✓');

      // Silently pre-load the demo document in the background so it's
      // ready to use immediately when the user clicks Demo or Verify.
      fetch(`${API_BASE}/load-demo`)
        .then(res => res.json())
        .then(data => {
          isIndexed = true;
          elems.indexStatus.classList.remove('hidden');
          elems.indexStatusText.textContent =
            `${data.num_chunks} chunks indexed from demo_source.txt`;
          elems.fileList.innerHTML = `
            <div class="file-item">
              <span class="file-icon">📝</span>
              <div class="file-info">
                <div class="file-name">demo_source.txt</div>
                <div class="file-size">${data.num_chunks} chunks indexed</div>
              </div>
            </div>`;
          elems.dropzoneBadge.textContent = '1 file';
          loadSourceViewer();
          console.log('[Hallucination Hunter] Demo documents pre-loaded ✓');
        })
        .catch(err => console.warn('[Hallucination Hunter] Demo pre-load skipped:', err));
    }
  } catch {
    showToast('Backend not reachable. Start the server with: python backend/main.py', 'error', 8000);
  }
})();
