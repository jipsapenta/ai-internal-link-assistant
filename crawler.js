// Website crawler — runs in popup context (DOMParser available)

const SKIP_EXTENSIONS = new Set([
  'jpg','jpeg','png','gif','svg','webp','ico','bmp','tiff',
  'pdf','doc','docx','xls','xlsx','ppt','pptx',
  'zip','tar','gz','rar','7z',
  'mp3','mp4','avi','mov','wmv','wav','ogg',
  'css','js','json','xml','txt','csv',
  'woff','woff2','ttf','eot','otf'
]);

export class Crawler {
  constructor(domain, settings) {
    this.domain = domain;
    this.settings = settings || {};
    this.visited = new Set();
    this.results = {};
  }

  normalizeUrl(raw, base) {
    try {
      const u = new URL(raw, base);
      u.hash = '';
      // Strip common tracking/sorting params
      ['utm_source','utm_medium','utm_campaign','utm_term','utm_content',
       'ref','source','replytocom'].forEach(p => u.searchParams.delete(p));
      let path = u.pathname;
      if (path.length > 1) path = path.replace(/\/$/, '');
      u.pathname = path;
      return u.toString();
    } catch { return null; }
  }

  isEligible(url) {
    try {
      const u = new URL(url);
      if (u.hostname !== this.domain) return false;
      if (!['http:', 'https:'].includes(u.protocol)) return false;

      const ext = u.pathname.split('.').pop().toLowerCase();
      if (SKIP_EXTENSIONS.has(ext)) return false;

      const pathLower = u.pathname.toLowerCase() + u.search.toLowerCase();
      const patterns = this.settings.ignorePatterns || [];
      for (const p of patterns) {
        if (pathLower.includes(p.toLowerCase())) return false;
      }

      // Skip obvious non-content URLs
      if (/\/(tag|tags|author|authors|category|categories|date|page)\/\d/.test(u.pathname)) return false;

      return true;
    } catch { return false; }
  }

  parseLinks(html, baseUrl) {
    const links = new Set();
    const re = /href=["']([^"'#][^"']*?)["']/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const norm = this.normalizeUrl(m[1], baseUrl);
      if (norm && this.isEligible(norm)) links.add(norm);
    }
    return [...links];
  }

  parsePageContent(html, url) {
    let doc;
    try {
      doc = new DOMParser().parseFromString(html, 'text/html');
    } catch { return null; }

    // Remove noise elements
    doc.querySelectorAll(
      'script,style,nav,header,footer,aside,form,noscript,iframe,' +
      '[class*="nav"],[class*="menu"],[class*="sidebar"],[class*="footer"],' +
      '[class*="header"],[class*="cookie"],[class*="popup"],[class*="modal"],' +
      '[class*="advertisement"],[class*="banner"],[id*="sidebar"],[id*="nav"],' +
      '[id*="footer"],[id*="header"],[role="navigation"],[role="banner"],[role="contentinfo"]'
    ).forEach(el => el.remove());

    const title = doc.querySelector('title')?.textContent?.trim() ||
                  doc.querySelector('h1')?.textContent?.trim() || '';
    const metaDesc = doc.querySelector('meta[name="description"]')?.content || '';

    const headings = [...doc.querySelectorAll('h1,h2,h3,h4')].map(el => ({
      level: +el.tagName[1],
      text: el.textContent.trim()
    })).filter(h => h.text.length > 0);

    // Find main content area
    let mainEl = null;
    for (const sel of ['main','article','[role="main"]','.content','.post-content',
                        '.entry-content','.page-content','#content','#main','.wp-block-post-content']) {
      mainEl = doc.querySelector(sel);
      if (mainEl) break;
    }
    if (!mainEl) mainEl = doc.body;

    const paragraphs = [...mainEl.querySelectorAll('p,li,td,dd')]
      .map(el => el.textContent.trim())
      .filter(t => t.length > 30);

    // Tokenise into sentences
    const sentences = [];
    for (const p of paragraphs) {
      p.split(/(?<=[.!?])\s+(?=[A-Z"'])/)
        .map(s => s.trim())
        .filter(s => s.length > 25 && s.length < 450)
        .forEach(s => sentences.push(s));
    }

    // Existing links in main content
    const existingLinks = [...mainEl.querySelectorAll('a[href]')]
      .map(a => { try { return new URL(a.getAttribute('href'), url).toString(); } catch { return null; } })
      .filter(Boolean);

    // All links for queue expansion
    const links = this.parseLinks(html, url);

    return { url, title, metaDescription: metaDesc, headings, paragraphs, sentences, existingLinks, links, scannedAt: Date.now() };
  }

  async fetchViaBackground(url) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timeout')), 15000);
      chrome.runtime.sendMessage({ type: 'FETCH_PAGE', url }, response => {
        clearTimeout(timeout);
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else if (response?.error) reject(new Error(response.error));
        else resolve(response?.html || '');
      });
    });
  }

  async tryFetchSitemap(protocol) {
    const urls = [
      `${protocol}://${this.domain}/sitemap.xml`,
      `${protocol}://${this.domain}/sitemap_index.xml`,
      `${protocol}://${this.domain}/wp-sitemap.xml`,
      `${protocol}://${this.domain}/post-sitemap.xml`
    ];
    for (const su of urls) {
      try {
        const xml = await this.fetchViaBackground(su);
        if (xml?.includes('<loc>')) return this.parseSitemap(xml);
      } catch {}
    }
    return [];
  }

  parseSitemap(xml) {
    const locs = [];
    const re = /<loc>([^<]+)<\/loc>/gi;
    let m;
    while ((m = re.exec(xml)) !== null) {
      const norm = this.normalizeUrl(m[1].trim(), `https://${this.domain}/`);
      if (norm && this.isEligible(norm)) locs.push(norm);
    }
    return locs;
  }

  async fetchRobotsDisallowed(protocol) {
    if (!this.settings.respectRobots) return [];
    try {
      const txt = await this.fetchViaBackground(`${protocol}://${this.domain}/robots.txt`);
      const disallowed = [];
      let userAgentAll = false;
      for (const line of (txt || '').split('\n')) {
        const l = line.trim().toLowerCase();
        if (l.startsWith('user-agent:')) {
          userAgentAll = l.includes('*');
        } else if (userAgentAll && l.startsWith('disallow:')) {
          const path = line.replace(/disallow:/i, '').trim();
          if (path) disallowed.push(path);
        }
      }
      return disallowed;
    } catch { return []; }
  }

  isAllowedByRobots(url, disallowed) {
    try {
      const path = new URL(url).pathname;
      return !disallowed.some(d => d && path.startsWith(d));
    } catch { return true; }
  }

  async crawl(startUrl, onProgress) {
    this.visited.clear();
    this.results = {};

    const startObj = new URL(startUrl);
    const protocol = startObj.protocol.replace(':', '');

    const [disallowed, sitemapUrls] = await Promise.all([
      this.fetchRobotsDisallowed(protocol),
      this.tryFetchSitemap(protocol)
    ]);

    const startNorm = this.normalizeUrl(startUrl, startUrl);
    const queue = new Set();
    if (startNorm) queue.add(startNorm);
    for (const u of sitemapUrls) queue.add(u);

    const maxPages = this.settings.maxPages || 50;
    let processed = 0;

    for (const url of queue) {
      if (processed >= maxPages) break;
      if (this.visited.has(url)) continue;
      if (!this.isAllowedByRobots(url, disallowed)) continue;

      this.visited.add(url);

      try {
        onProgress?.({
          type: 'fetching', url, processed,
          total: Math.min(maxPages, queue.size)
        });

        const html = await this.fetchViaBackground(url);
        if (!html || html.length < 200) continue;

        const page = this.parsePageContent(html, url);
        if (!page || !page.title) continue;

        this.results[url] = page;
        processed++;

        // Add newly discovered links
        for (const link of page.links) {
          if (!this.visited.has(link)) queue.add(link);
        }

        onProgress?.({
          type: 'page_done', url, processed,
          total: Math.min(maxPages, queue.size + processed),
          title: page.title
        });

      } catch (err) {
        console.warn('[Crawler] Failed:', url, err.message);
      }

      // Polite crawl delay
      await new Promise(r => setTimeout(r, 350));
    }

    return this.results;
  }
}
