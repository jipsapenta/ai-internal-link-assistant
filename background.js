// Background service worker — acts as a fetch proxy to bypass CORS restrictions

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'FETCH_PAGE') {
    fetchHtml(message.url)
      .then(html => sendResponse({ html }))
      .catch(err => sendResponse({ error: err.message }));
    return true; // keep message channel open for async response
  }
});

async function fetchHtml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
        'Cache-Control': 'no-cache'
      }
    });

    clearTimeout(timer);

    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);

    const ct = response.headers.get('content-type') || '';
    const isHtml = ct.includes('text/html') || ct.includes('application/xhtml');
    const isXml  = ct.includes('text/xml')  || ct.includes('application/xml');
    const isText = ct.includes('text/plain') || ct === '';

    if (!isHtml && !isXml && !isText) {
      throw new Error(`Skipped non-HTML content (${ct})`);
    }

    return await response.text();
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}
