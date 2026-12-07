# AI Internal Link Assistant

A free, open-source Chrome extension that automatically discovers internal linking opportunities on your website using AI-powered content analysis.

No subscriptions. No API keys. No data leaves your browser.

---

## Features

- **Smart page scanning** — crawls up to 50 pages via sitemap.xml and link discovery
- **TF-IDF content analysis** — identifies semantically related pages using keyword frequency scoring
- **Cosine similarity matching** — ranks opportunities as High / Medium / Low relevance
- **Natural anchor text suggestions** — extracts contextually appropriate phrases from your content
- **One-click link insertion** — works on WordPress Gutenberg, Quill, ProseMirror and any contenteditable editor
- **Sentence highlighting** — scroll-to and highlight the exact sentence on the live page
- **robots.txt aware** — respects your crawl rules automatically
- **Fully offline** — no external API calls, no tracking, no cloud dependency

---

## Installation (Developer Mode — Free)

> No Chrome Web Store account required.

### Option A: Install from ZIP (Recommended)

1. Download **[ai-internal-link-assistant-v1.0.0.zip](../../releases/latest)** from the Releases page
2. Unzip it to a permanent folder on your computer (e.g. `C:\Extensions\ai-internal-link-assistant`)
3. Open Chrome and go to `chrome://extensions`
4. Enable **Developer mode** (toggle in the top-right corner)
5. Click **Load unpacked**
6. Select the unzipped folder
7. The extension appears — pin it to your toolbar via the puzzle-piece icon

> **Important:** Do not delete or move the unzipped folder after loading. Chrome loads the extension live from that folder.

### Option B: Clone and load

```bash
git clone https://github.com/YOUR_USERNAME/ai-internal-link-assistant.git
```
Then follow steps 3–7 above, selecting the cloned folder.

---

## How to Use

1. Navigate to any page on your website
2. Click the **AI Internal Link Assistant** icon in your toolbar
3. Click **Scan Website** — the extension crawls your site (keep the popup open)
4. After scanning, click **Analyse Current Page**
5. Review suggestions grouped by relevance (High / Medium / Low)
6. Use **Highlight ↗** to find the sentence on the page
7. Use **Insert Link** (on editable pages) or **Copy URL / Copy Anchor** to apply manually

---

## How It Works

```
Your website
    │
    ▼
Crawler (crawler.js)
  • Fetches pages via background service worker (bypasses CORS)
  • Parses sitemap.xml, respects robots.txt
  • Extracts title, headings, paragraphs, existing links
    │
    ▼
Analyser (analyzer.js)
  • Builds TF-IDF keyword vectors for each page
  • Computes cosine similarity between current page and all scanned pages
  • Finds best anchor phrases using sliding-window token matching
    │
    ▼
Suggestions (popup.js)
  • Ranked by similarity score
  • Filtered by High / Medium / Low relevance
  • Insert link or copy to clipboard
```

---

## File Structure

```
ai-internal-link-assistant/
├── manifest.json       Chrome extension manifest (MV3)
├── popup.html          Extension popup UI
├── popup.css           Popup styles
├── popup.js            Main popup controller (ES module)
├── storage.js          Chrome Storage API wrapper
├── analyzer.js         TF-IDF + cosine similarity engine
├── crawler.js          Website crawler
├── background.js       Service worker (CORS fetch proxy)
├── content.js          Content script (page extraction + link insertion)
└── icons/
    ├── icon16.png
    ├── icon32.png
    ├── icon48.png
    └── icon128.png
```

---

## Browser Compatibility

| Browser | Status |
|---------|--------|
| Chrome 109+ | ✅ Full support |
| Edge 109+ (Chromium) | ✅ Full support |
| Firefox | ❌ MV3 not fully supported |
| Safari | ❌ Not supported |

---

## Privacy

This extension:
- Reads webpage content **only on the active tab** and pages you explicitly scan
- Stores scanned page data **locally** in Chrome's storage (never uploaded anywhere)
- Makes no external API calls
- Collects no analytics, telemetry, or personal data

---

## Contributing

Pull requests are welcome. For major changes please open an issue first.

---

## License

MIT — free to use, modify, and distribute.
