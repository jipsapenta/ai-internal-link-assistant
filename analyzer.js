// Content analysis and internal link suggestion engine

const STOPWORDS = new Set([
  'a','about','above','after','again','against','all','am','an','and','any','are','as','at',
  'be','because','been','before','being','below','between','both','but','by',
  'can','could','did','do','does','doing','down','during',
  'each','few','for','from','further',
  'get','got','had','has','have','having','he','her','here','hers','herself',
  'him','himself','his','how',
  'i','if','in','into','is','it','its','itself',
  'just','like','may','me','more','most','my','myself',
  'no','nor','not','now',
  'of','off','on','once','only','or','other','our','ours','out','own',
  'per','same','she','should','so','some','such',
  'than','that','the','their','theirs','them','themselves','then','there',
  'these','they','this','those','through','to','too',
  'under','until','up','us','very',
  'was','we','were','what','when','where','which','while','who','whom','why',
  'will','with','would',
  'you','your','yours','yourself','yourselves',
  'also','however','although','since','though','whether','yet','thus','hence',
  'therefore','still','already','always','ever','never','often','sometimes','usually',
  'want','need','use','used','using','make','made',
  'one','two','first','new','many','much','well','even',
  'back','come','go','know','look','see','take','time','way','work',
  'page','website','site','content','article','post','blog','read','click','here',
  'more','find','learn','help','information','info','example','includes'
]);

// Lightweight suffix-based stemmer
function stem(word) {
  if (word.length <= 3) return word;
  const rules = [
    ['ational','ate'],['tional','tion'],['encer','ence'],['ancer','ance'],
    ['izer','ize'],['ising','ise'],['izing','ize'],['nesses','ness'],
    ['fulness','ful'],['ousness','ous'],['iveness','ive'],['ements','ement'],
    ['nesses','ness'],['ment',''],['tion','t'],['sion','s'],
    ['ings',''],['edly',''],['ness',''],['ful',''],['less',''],
    ['ible',''],['able',''],['ies','y'],['ied','y'],['ing',''],
    ['ed',''],['es',''],['s','']
  ];
  for (const [sfx, rep] of rules) {
    if (word.endsWith(sfx) && word.length - sfx.length > 2) {
      return word.slice(0, word.length - sfx.length) + rep;
    }
  }
  return word;
}

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[''`]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

export function extractSentences(text) {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z"'])|(?<=\.)\s*\n+/)
    .map(s => s.trim())
    .filter(s => s.length > 25 && s.length < 450);
}

// Extract keywords weighted by DOM position
export function extractKeywords(pageData, idf = {}) {
  const { title = '', headings = [], paragraphs = [], metaDescription = '' } = pageData;
  const scores = {};

  const weighted = [
    [title, 10],
    [metaDescription, 5],
    ...headings.map(h => [h.text || h, h.level === 1 ? 7 : h.level === 2 ? 5 : 3]),
    ...paragraphs.map(p => [p, 1])
  ];

  for (const [text, weight] of weighted) {
    if (!text) continue;
    const tokens = tokenize(String(text));
    for (const t of tokens) {
      scores[t] = (scores[t] || 0) + weight;
    }
  }

  return Object.entries(scores).map(([word, tf]) => ({
    word,
    stemmed: stem(word),
    score: tf * (idf[word] || Math.log(2))
  })).sort((a, b) => b.score - a.score);
}

// IDF across entire page corpus
export function computeIDF(allPages) {
  const n = allPages.length;
  if (n === 0) return {};
  const docFreq = {};

  for (const page of allPages) {
    const text = [
      page.title || '',
      ...(page.headings || []).map(h => h.text || h),
      ...(page.paragraphs || [])
    ].join(' ');
    const unique = new Set(tokenize(text));
    for (const w of unique) docFreq[w] = (docFreq[w] || 0) + 1;
  }

  const idf = {};
  for (const [w, df] of Object.entries(docFreq)) {
    idf[w] = Math.log((n + 1) / (df + 1)) + 1;
  }
  return idf;
}

// Cosine similarity between two keyword arrays
function cosineSim(kws1, kws2) {
  const v1 = {}, v2 = {};
  for (const { stemmed, score } of kws1) v1[stemmed] = (v1[stemmed] || 0) + score;
  for (const { stemmed, score } of kws2) v2[stemmed] = (v2[stemmed] || 0) + score;

  const stems = new Set([...Object.keys(v1), ...Object.keys(v2)]);
  let dot = 0, m1 = 0, m2 = 0;
  for (const s of stems) {
    const a = v1[s] || 0, b = v2[s] || 0;
    dot += a * b; m1 += a * a; m2 += b * b;
  }
  if (m1 === 0 || m2 === 0) return 0;
  return dot / (Math.sqrt(m1) * Math.sqrt(m2));
}

// Find the best anchor text positions for target keywords within source sentences
function findAnchors(sourceSentences, targetTopKeywords, maxAnchors = 3) {
  const topStems = new Map();
  for (const { word, stemmed, score } of targetTopKeywords.slice(0, 20)) {
    if (!topStems.has(stemmed) || topStems.get(stemmed).score < score) {
      topStems.set(stemmed, { word, score });
    }
  }

  const results = [];

  for (const sentence of sourceSentences) {
    const tokens = tokenize(sentence);
    const stems = tokens.map(stem);

    // Find matching positions
    const matchPositions = [];
    for (let i = 0; i < stems.length; i++) {
      if (topStems.has(stems[i])) {
        matchPositions.push({ i, score: topStems.get(stems[i]).score });
      }
    }
    if (matchPositions.length === 0) continue;

    const sentenceMatchScore = matchPositions.reduce((s, m) => s + m.score, 0);

    // Build candidate anchor phrases around each match
    const seen = new Set();
    for (const mp of matchPositions) {
      for (let winStart = Math.max(0, mp.i - 2); winStart <= mp.i; winStart++) {
        for (let winLen = 2; winLen <= Math.min(5, tokens.length - winStart); winLen++) {
          const phraseTokens = tokens.slice(winStart, winStart + winLen);

          // Must include the matched term
          if (!phraseTokens.map(stem).includes(stems[mp.i])) continue;

          const phrase = phraseTokens.join(' ');
          if (seen.has(phrase)) continue;
          seen.add(phrase);

          // Find this phrase in original sentence preserving casing
          const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const re = new RegExp(`\\b${escaped}\\b`, 'i');
          const hit = sentence.match(re);
          if (!hit) continue;

          const anchorText = hit[0];
          if (anchorText.length < 4) continue;

          // Penalise very short or stopword-only anchors
          const meaningful = tokenize(anchorText);
          if (meaningful.length === 0) continue;

          results.push({
            sentence,
            anchorText,
            phraseScore: sentenceMatchScore * (winLen / 3)
          });
        }
      }
    }
  }

  // Deduplicate by anchor text, keep best
  const best = new Map();
  for (const r of results) {
    const key = r.anchorText.toLowerCase();
    if (!best.has(key) || best.get(key).phraseScore < r.phraseScore) best.set(key, r);
  }

  return [...best.values()]
    .sort((a, b) => b.phraseScore - a.phraseScore)
    .slice(0, maxAnchors);
}

// Main: compare source against all target pages and return ranked suggestions
export function analysePage(sourcePage, targetPages, idf = {}) {
  const sourceKws = extractKeywords(sourcePage, idf);
  const existingSet = new Set(
    (sourcePage.existingLinks || []).map(u => {
      try { const url = new URL(u); url.hash = ''; return url.toString(); } catch { return u; }
    })
  );

  const suggestions = [];

  for (const target of targetPages) {
    if (!target.url || !target.title) continue;

    // Normalise target URL for dedup check
    let normTarget = target.url;
    try { const u = new URL(target.url); u.hash = ''; normTarget = u.toString(); } catch {}

    if (normTarget === sourcePage.url) continue;
    if (existingSet.has(normTarget)) continue;

    // Skip pages with very little content
    const targetText = (target.paragraphs || []).join(' ');
    if (targetText.length < 100) continue;

    const targetKws = extractKeywords(target, idf);
    const sim = cosineSim(sourceKws, targetKws);
    if (sim < 0.08) continue;

    const anchors = findAnchors(sourcePage.sentences || [], targetKws);
    if (anchors.length === 0) continue;

    for (const anchor of anchors) {
      const finalScore = sim * Math.min(anchor.phraseScore, 3) / 3;
      if (finalScore < 0.02) continue;

      suggestions.push({
        targetUrl: normTarget,
        targetTitle: target.title,
        anchorText: anchor.anchorText,
        sourceSentence: anchor.sentence,
        similarity: sim,
        score: finalScore,
        relevance: sim >= 0.28 ? 'high' : sim >= 0.14 ? 'medium' : 'low'
      });
    }
  }

  // Sort by similarity DESC; deduplicate by targetUrl keeping top-2 per target
  const targetCount = new Map();
  return suggestions
    .sort((a, b) => b.similarity - a.similarity)
    .filter(s => {
      const c = targetCount.get(s.targetUrl) || 0;
      if (c >= 2) return false;
      targetCount.set(s.targetUrl, c + 1);
      return true;
    });
}
