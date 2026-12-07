// Content script — runs on each webpage

(function () {
  'use strict';

  // ── Page Content Extraction ───────────────────────────────────────────────

  function extractContent() {
    const url = location.href;

    const title = document.title?.trim() ||
                  document.querySelector('h1')?.textContent?.trim() || '';
    const metaDescription =
      document.querySelector('meta[name="description"]')?.content || '';

    const headings = [...document.querySelectorAll('h1,h2,h3,h4')]
      .map(el => ({ level: +el.tagName[1], text: el.textContent.trim() }))
      .filter(h => h.text.length > 0);

    // Find main content area
    let mainEl = null;
    for (const sel of [
      'main','article','[role="main"]','.content','.post-content',
      '.entry-content','.page-content','#content','#main','.wp-block-post-content'
    ]) {
      mainEl = document.querySelector(sel);
      if (mainEl) break;
    }
    if (!mainEl) mainEl = document.body;

    // Clone and strip noise
    const clone = mainEl.cloneNode(true);
    clone.querySelectorAll(
      'script,style,nav,header,footer,aside,form,noscript,iframe,' +
      '[class*="nav"],[class*="menu"],[class*="sidebar"],[class*="footer"],' +
      '[class*="header"],[class*="cookie"],[class*="popup"],[class*="modal"],' +
      '[class*="advert"],[class*="banner"],[class*="share"],[class*="social"],' +
      '[id*="sidebar"],[id*="nav"],[id*="footer"],[id*="header"]'
    ).forEach(el => el.remove());

    const paragraphs = [...clone.querySelectorAll('p,li,td,dd,blockquote')]
      .map(el => el.textContent.trim())
      .filter(t => t.length > 30);

    const sentences = [];
    for (const p of paragraphs) {
      p.split(/(?<=[.!?])\s+(?=[A-Z"'])/)
        .map(s => s.trim())
        .filter(s => s.length > 25 && s.length < 450)
        .forEach(s => sentences.push(s));
    }

    // Links already in main content (to avoid re-suggesting)
    const existingLinks = [...(mainEl.querySelectorAll('a[href]'))]
      .map(a => {
        try {
          const u = new URL(a.getAttribute('href'), url);
          u.hash = '';
          return u.toString();
        } catch { return null; }
      })
      .filter(Boolean);

    // All page links for queue expansion
    const allLinks = [...document.querySelectorAll('a[href]')]
      .map(a => { try { return new URL(a.getAttribute('href'), url).toString(); } catch { return null; } })
      .filter(Boolean);

    const isGutenberg = !!(
      document.querySelector('.block-editor-block-list__layout') ||
      document.querySelector('.wp-block') ||
      (typeof window.wp !== 'undefined' && window.wp?.blocks)
    );

    const isEditable = !!(
      document.querySelector('[contenteditable="true"]') ||
      document.querySelector('.ql-editor') ||
      document.querySelector('.ProseMirror') ||
      document.querySelector('.codex-editor') ||
      isGutenberg
    );

    return {
      url, title, metaDescription, headings,
      paragraphs, sentences,
      existingLinks: [...new Set(existingLinks)],
      allLinks,
      isGutenberg, isEditable,
      domain: location.hostname
    };
  }

  // ── Link Insertion ────────────────────────────────────────────────────────

  function insertLink(anchorText, targetUrl, sentenceText) {
    // Find a text node containing the anchor text, within an editable area
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;

    while ((node = walker.nextNode())) {
      if (!node.textContent.includes(anchorText)) continue;

      // Ensure the node is inside an editable element
      let el = node.parentElement;
      let editable = null;
      while (el) {
        if (el.isContentEditable) { editable = el; break; }
        el = el.parentElement;
      }
      if (!editable) continue;

      const idx = node.textContent.indexOf(anchorText);
      if (idx === -1) continue;

      try {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + anchorText.length);

        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);

        // Try document.execCommand first (Gutenberg + most rich editors)
        const ok = document.execCommand('createLink', false, targetUrl);
        if (ok) {
          sel.removeAllRanges();
          return { success: true };
        }

        // Fallback: direct DOM manipulation
        const anchor = document.createElement('a');
        anchor.href = targetUrl;
        range.surroundContents(anchor);
        sel.removeAllRanges();
        return { success: true };

      } catch (err) {
        return { success: false, error: err.message };
      }
    }

    return { success: false, error: 'Could not find editable text matching "' + anchorText + '"' };
  }

  // ── Sentence Highlight ────────────────────────────────────────────────────

  function highlightSentence(text) {
    clearHighlights();
    if (!text) return;

    const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped.substring(0, 60), 'i');

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!re.test(node.textContent)) continue;
      const parent = node.parentElement;
      if (!parent || parent.closest('.aila-highlight')) continue;

      const mark = document.createElement('mark');
      mark.className = 'aila-highlight';
      mark.style.cssText = 'background:#FDE68A;padding:2px 0;border-radius:2px;';
      try {
        const range = document.createRange();
        range.selectNode(node);
        range.surroundContents(mark);
        mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(clearHighlights, 4000);
      } catch {}
      break;
    }
  }

  function clearHighlights() {
    document.querySelectorAll('.aila-highlight').forEach(el => {
      el.outerHTML = el.innerHTML;
    });
  }

  // ── Message Listener ──────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'GET_PAGE_CONTENT') {
      try { sendResponse(extractContent()); }
      catch (e) { sendResponse({ error: e.message }); }
      return true;
    }
    if (msg.type === 'INSERT_LINK') {
      sendResponse(insertLink(msg.anchorText, msg.targetUrl, msg.sentence));
      return true;
    }
    if (msg.type === 'HIGHLIGHT_SENTENCE') {
      highlightSentence(msg.text);
      sendResponse({ success: true });
      return true;
    }
  });

})();
