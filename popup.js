// popup.js — Main popup controller (ES module)
import { Storage }   from './storage.js';
import { Crawler }   from './crawler.js';
import { analysePage, computeIDF, extractKeywords, extractSentences } from './analyzer.js';

// ── State ─────────────────────────────────────────────────────────────────────
let currentTab      = null;
let currentDomain   = null;
let currentPageData = null;
let scannedPages    = {};
let settings        = {};
let suggestions     = [];
let activeFilter    = 'all';

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  try {
    [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });

    const url = new URL(currentTab.url);
    currentDomain = url.hostname;

    setText('current-domain', currentDomain);
    const truncated = url.hostname + url.pathname.replace(/\/$/, '');
    const el = document.getElementById('current-url');
    el.textContent = truncated.length > 46 ? truncated.slice(0, 43) + '…' : truncated;
    el.title = currentTab.url;

    settings    = await Storage.getSettings();
    scannedPages = await Storage.getPages(currentDomain);
    setText('stat-pages', Object.keys(scannedPages).length);

  } catch (e) {
    setText('current-domain', 'Invalid URL');
    showStatus('Could not read tab URL: ' + e.message, 'error');
  }

  document.getElementById('btn-analyse').addEventListener('click', handleAnalyse);
  document.getElementById('btn-scan').addEventListener('click', handleScan);

  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter;
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderSuggestions();
    });
  });
}

// ── Analyse ───────────────────────────────────────────────────────────────────
async function handleAnalyse() {
  const btn = document.getElementById('btn-analyse');
  if (btn.disabled) return;
  setBtnLoading(btn, true, 'Analysing…');
  showStatus('Extracting page content…', 'loading');

  try {
    const pageData = await getPageContent();
    currentPageData = pageData;

    const pageCount = Object.keys(scannedPages).length;

    if (pageCount < 2) {
      showStatus(
        pageCount === 0
          ? 'No pages scanned yet. Click "Scan Website" first.'
          : 'Only 1 page scanned. Scan more pages to find linking opportunities.',
        'info'
      );
      return;
    }

    showStatus(`Analysing against ${pageCount} pages…`, 'loading');

    // Enrich source data with sentences
    if (!pageData.sentences?.length && pageData.paragraphs?.length) {
      pageData.sentences = pageData.paragraphs.flatMap(p =>
        extractSentences(p)
      );
    }

    const allPages = Object.values(scannedPages);
    const idf      = computeIDF([pageData, ...allPages]);

    suggestions = analysePage(pageData, allPages, idf);
    setText('stat-opportunities', suggestions.length);

    if (suggestions.length === 0) {
      showStatus('No linking opportunities found. Try scanning more pages.', 'info');
      setEmptyHint('No suggestions found. The current page may already have good coverage, or try scanning more pages.');
    } else {
      showStatus(`Found ${suggestions.length} internal linking opportunit${suggestions.length === 1 ? 'y' : 'ies'}`, 'success');
      document.getElementById('filters-section').style.display = 'flex';
    }

    renderSuggestions();

  } catch (e) {
    showStatus('Error: ' + e.message, 'error');
    console.error('[Analyse]', e);
  } finally {
    setBtnLoading(btn, false, null);
    btn.innerHTML = iconSvg('search') + ' Analyse Current Page';
  }
}

// ── Scan ──────────────────────────────────────────────────────────────────────
async function handleScan() {
  const btn = document.getElementById('btn-scan');
  if (btn.disabled) return;
  setBtnLoading(btn, true, 'Scanning…');

  const progSection = document.getElementById('progress-section');
  progSection.style.display = 'block';

  showStatus('Scanning website — keep this popup open…', 'loading');

  try {
    const crawler = new Crawler(currentDomain, settings);

    const results = await crawler.crawl(currentTab.url, (progress) => {
      const pct = progress.total > 0
        ? Math.round((progress.processed / progress.total) * 100)
        : 0;
      document.getElementById('progress-fill').style.width = pct + '%';
      document.getElementById('progress-pct').textContent  = pct + '%';

      const detail = progress.type === 'page_done'
        ? `✓ ${progress.title || progress.url}`
        : `Fetching ${shortenUrl(progress.url)}`;
      document.getElementById('progress-detail').textContent = detail;
      document.getElementById('progress-label').textContent =
        `Scanning… ${progress.processed} / ${progress.total} pages`;
    });

    scannedPages = results;
    await Storage.savePages(currentDomain, results);

    const count = Object.keys(results).length;
    setText('stat-pages', count);
    showStatus(`Scanned ${count} page${count === 1 ? '' : 's'}. Now click "Analyse Current Page".`, 'success');

    // Reset opportunities since scan data changed
    suggestions = [];
    setText('stat-opportunities', 0);
    document.getElementById('filters-section').style.display = 'none';
    renderSuggestions();

  } catch (e) {
    showStatus('Scan error: ' + e.message, 'error');
    console.error('[Scan]', e);
  } finally {
    setBtnLoading(btn, false, null);
    btn.innerHTML = iconSvg('scan') + ' Scan Website';
    progSection.style.display = 'none';
  }
}

// ── Get Page Content (from content script) ────────────────────────────────────
function getPageContent() {
  return new Promise((resolve, reject) => {
    // Try sending to existing content script first
    chrome.tabs.sendMessage(currentTab.id, { type: 'GET_PAGE_CONTENT' }, response => {
      if (chrome.runtime.lastError || !response) {
        // Inject content script then retry
        chrome.scripting.executeScript(
          { target: { tabId: currentTab.id }, files: ['content.js'] },
          () => {
            if (chrome.runtime.lastError) {
              return reject(new Error('Cannot access this page. Try a regular website.'));
            }
            setTimeout(() => {
              chrome.tabs.sendMessage(currentTab.id, { type: 'GET_PAGE_CONTENT' }, resp2 => {
                if (chrome.runtime.lastError || !resp2) {
                  reject(new Error('Could not extract page content.'));
                } else {
                  resolve(resp2);
                }
              });
            }, 150);
          }
        );
      } else {
        resolve(response);
      }
    });
  });
}

// ── Render Suggestions ────────────────────────────────────────────────────────
function renderSuggestions() {
  const list     = document.getElementById('suggestions-list');
  const empty    = document.getElementById('empty-state');
  const filtered = suggestions.filter(s =>
    activeFilter === 'all' || s.relevance === activeFilter
  );

  if (filtered.length === 0) {
    empty.style.display = 'flex';
    list.innerHTML = '';
    if (suggestions.length > 0) {
      setEmptyHint(`No ${activeFilter}-relevance suggestions. Try a different filter.`);
    }
    return;
  }

  empty.style.display = 'none';
  list.innerHTML = filtered.map((s, i) => cardHtml(s, i)).join('');

  // Wire up buttons
  list.querySelectorAll('[data-action="copy-url"]').forEach(btn => {
    btn.addEventListener('click', () => flashCopy(btn, btn.dataset.url));
  });
  list.querySelectorAll('[data-action="copy-anchor"]').forEach(btn => {
    btn.addEventListener('click', () => flashCopy(btn, btn.dataset.anchor));
  });
  list.querySelectorAll('[data-action="insert"]').forEach(btn => {
    btn.addEventListener('click', () => handleInsert(btn));
  });
  list.querySelectorAll('[data-action="highlight"]').forEach(btn => {
    btn.addEventListener('click', () => {
      chrome.tabs.sendMessage(currentTab.id, {
        type: 'HIGHLIGHT_SENTENCE',
        text: btn.dataset.sentence
      });
    });
  });
}

function cardHtml(s, idx) {
  const pct = Math.round(s.similarity * 100);
  const hl  = esc(s.sourceSentence).replace(
    new RegExp(esc(s.anchorText).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
    m => `<mark>${m}</mark>`
  );
  const editable = currentPageData?.isEditable;

  return `
<div class="suggestion-card">
  <div class="card-top">
    <span class="relevance-badge ${s.relevance}">${s.relevance}</span>
    <span class="score-pill">${pct}% match</span>
  </div>

  <div class="card-field">
    <span class="field-label">Anchor Text</span>
    <span class="field-value anchor-value">${esc(s.anchorText)}</span>
  </div>

  <div class="card-field">
    <span class="field-label">Target Page</span>
    <span class="field-value target-title-value">${esc(s.targetTitle)}</span>
    <span class="field-value target-url-value" title="${esc(s.targetUrl)}">${esc(shortenUrl(s.targetUrl))}</span>
  </div>

  <div class="card-field">
    <span class="field-label">
      Insert in
      <button class="btn-sm btn-sm-secondary" style="margin-left:4px;padding:1px 6px;font-size:10px;"
        data-action="highlight" data-sentence="${escAttr(s.sourceSentence)}">
        Highlight ↗
      </button>
    </span>
    <div class="sentence-box">${hl}</div>
  </div>

  <div class="card-actions">
    ${editable ? `
    <button class="btn-sm btn-sm-primary" data-action="insert"
      data-anchor="${escAttr(s.anchorText)}"
      data-url="${escAttr(s.targetUrl)}"
      data-sentence="${escAttr(s.sourceSentence)}">
      Insert Link
    </button>` : ''}
    <button class="btn-sm btn-sm-secondary" data-action="copy-url"
      data-url="${escAttr(s.targetUrl)}">Copy URL</button>
    <button class="btn-sm btn-sm-secondary" data-action="copy-anchor"
      data-anchor="${escAttr(s.anchorText)}">Copy Anchor</button>
  </div>
</div>`;
}

async function handleInsert(btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Inserting…';

  const result = await new Promise(resolve => {
    chrome.tabs.sendMessage(currentTab.id, {
      type: 'INSERT_LINK',
      anchorText: btn.dataset.anchor,
      targetUrl:  btn.dataset.url,
      sentence:   btn.dataset.sentence
    }, resolve);
  });

  if (result?.success) {
    btn.textContent = '✓ Inserted';
    btn.classList.add('inserted');
  } else {
    btn.disabled = false;
    btn.textContent = 'Insert Link';
    showStatus(result?.error || 'Could not insert — page may not be editable.', 'error');
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

function setEmptyHint(msg) {
  const el = document.getElementById('empty-hint');
  if (el) el.textContent = msg;
}

function showStatus(msg, type = 'info') {
  const bar = document.getElementById('status-bar');
  bar.textContent = msg;
  bar.className   = 'status-bar ' + type;
  bar.style.display = 'block';
  if (type === 'success') setTimeout(() => { bar.style.display = 'none'; }, 4000);
}

function setBtnLoading(btn, loading, label) {
  btn.disabled = loading;
  if (loading && label) {
    btn.innerHTML = `<span class="spinner"></span> ${label}`;
  }
}

function flashCopy(btn, text) {
  navigator.clipboard.writeText(text).then(() => {
    const orig = btn.textContent;
    btn.textContent = '✓ Copied';
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = orig; btn.classList.remove('copied'); }, 1500);
  });
}

function shortenUrl(url) {
  try {
    const u = new URL(url);
    const p = u.hostname + (u.pathname === '/' ? '' : u.pathname);
    return p.length > 46 ? p.slice(0, 43) + '…' : p;
  } catch { return url; }
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;');
}

function escAttr(str) {
  return String(str ?? '')
    .replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

function iconSvg(type) {
  if (type === 'search') return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="8" stroke="currentColor" stroke-width="2"/><path d="M21 21l-4.35-4.35" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
  if (type === 'scan')   return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
  return '';
}

init();
