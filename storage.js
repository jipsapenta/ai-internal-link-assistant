// Chrome Storage API wrapper

const PREFIX = 'aila_';

function domainKey(domain) {
  return PREFIX + 'pages_' + domain.replace(/[^a-z0-9]/gi, '_').toLowerCase();
}

async function chromeGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

async function chromeSet(data) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(data, () => {
      if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
      else resolve();
    });
  });
}

export const Storage = {
  async getPages(domain) {
    const key = domainKey(domain);
    const data = await chromeGet([key]);
    return data[key] || {};
  },

  async savePages(domain, pages) {
    const key = domainKey(domain);
    // Chrome storage.local has 5MB limit; chunk large datasets
    const json = JSON.stringify(pages);
    if (json.length > 4_000_000) {
      console.warn('Scan data large, truncating oldest pages');
      const entries = Object.entries(pages);
      entries.sort((a, b) => (b[1].scannedAt || 0) - (a[1].scannedAt || 0));
      const truncated = Object.fromEntries(entries.slice(0, 40));
      await chromeSet({ [key]: truncated });
    } else {
      await chromeSet({ [key]: pages });
    }
  },

  async getSettings() {
    const data = await chromeGet([PREFIX + 'settings']);
    return data[PREFIX + 'settings'] || {
      maxPages: 50,
      ignorePatterns: [
        'login', 'sign-in', 'signin', 'register', 'signup', 'sign-up',
        'wp-admin', 'wp-login', 'xmlrpc',
        'cart', 'checkout', 'account', 'my-account',
        'privacy-policy', 'cookie-policy', 'terms-of-service', 'terms-and-conditions',
        'sitemap.xml', '/feed/', '/rss/', '?preview=', '?draft='
      ],
      respectRobots: true
    };
  },

  async saveSettings(settings) {
    await chromeSet({ [PREFIX + 'settings']: settings });
  },

  async clearDomain(domain) {
    return new Promise((resolve) => {
      chrome.storage.local.remove(domainKey(domain), resolve);
    });
  }
};
