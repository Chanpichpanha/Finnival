const USER_AGENT = 'FinnivalQuizApp/1.0 (https://finnival.vercel.app)';
const CACHE_LIMIT = 250;
const FETCH_TIMEOUT_MS = 8000;
const CONCURRENCY_LIMIT = 4;

const AUTO_BAD_IMAGE_RE = /commons-logo|wiki_letter|disambig|question_book|edit-clear|folder_hexagonal|ambox|symbol_question|text_document|placeholder|blank_map|signature|screenshot|schematic|pinout|block_diagram|flowchart|truth_table|datasheet|manuscript|table_|chart_|scan_|page_\d/i;
const MANUAL_BAD_IMAGE_RE = /commons-logo|wiki_letter|disambig|question_book|edit-clear|folder_hexagonal|ambox|symbol_question|edit-find|nuvola_apps|crystal_clear_app/i;
const GRAPHIC_QUERY_RE = /\b(diagram|map|flag|logo|chart|symbol|number|digit|icon|letter)\b/i;

const PHOTO_COMMONS_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALL_COMMONS_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']);

const NUMBER_WORD_TO_DIGIT = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10'
};

const HIJACK_TERMS = [
  'geograph', 'rugby', 'festival', 'wacken', 'band', 'concert',
  'album', 'battlestar', 'street', 'road', 'house', 'steak',
  'derby', 'horse', 'flamingo', 'butterfly', 'postcard', 'stamp'
];

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'and', 'or']);

const queryCache = new Map();

function normalizeQuery(query) {
  return String(query || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getCached(key) {
  if (!queryCache.has(key)) return null;
  const val = queryCache.get(key);
  queryCache.delete(key);
  queryCache.set(key, val);
  return val;
}

function setCached(key, value) {
  // Never cache empty arrays — transient timeouts or network blips should be retried
  if (!Array.isArray(value) || value.length === 0) return;
  if (queryCache.has(key)) {
    queryCache.delete(key);
  } else if (queryCache.size >= CACHE_LIMIT) {
    const oldestKey = queryCache.keys().next().value;
    queryCache.delete(oldestKey);
  }
  queryCache.set(key, value);
}

function isAllowedImageHost(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'wikimedia.org' ||
      host.endsWith('.wikimedia.org') ||
      host === 'wikipedia.org' ||
      host.endsWith('.wikipedia.org') ||
      host === 'images.pexels.com' ||
      host === 'cdn.pixabay.com' ||
      host === 'pixabay.com'
    );
  } catch (e) {
    return false;
  }
}

function cleanTitleText(rawTitle) {
  return String(rawTitle || '')
    .replace(/^File:/i, '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function tokenizeNormalized(text) {
  return String(text || '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t && !STOP_WORDS.has(t));
}

function expandWithDigits(tokens) {
  const expanded = new Set();
  for (const t of tokens) {
    expanded.add(t);
    if (NUMBER_WORD_TO_DIGIT[t] !== undefined) {
      expanded.add(NUMBER_WORD_TO_DIGIT[t]);
    }
  }
  return expanded;
}

function scoreCandidate(cand, normalizedQuery) {
  const cleanedTitle = cleanTitleText(cand.title);
  const queryTokens = tokenizeNormalized(normalizedQuery);
  if (queryTokens.length === 0) return 0.5;

  const titleTokens = tokenizeNormalized(cleanedTitle);
  const titleTokenSet = expandWithDigits(titleTokens);
  const expandedQuery = queryTokens.map((t) => (
    NUMBER_WORD_TO_DIGIT[t] !== undefined ? [t, NUMBER_WORD_TO_DIGIT[t]] : [t]
  ));

  let matched = 0;
  for (const variants of expandedQuery) {
    const hit = variants.some((v) => {
      if (titleTokenSet.has(v)) return true;
      if (v.length >= 4) {
        return titleTokens.some((tt) => tt.startsWith(v) || v.startsWith(tt));
      }
      return false;
    });
    if (hit) matched += 1;
  }

  let score = matched / queryTokens.length;

  // Digit-only exact title boost (e.g. "8" or "Number 8" for "number eight")
  const digitVariants = queryTokens
    .map((t) => NUMBER_WORD_TO_DIGIT[t] || (/^\d+$/.test(t) ? t : null))
    .filter(Boolean);
  if (digitVariants.length > 0) {
    const hasExactDigit = digitVariants.some((d) => cleanedTitle === d || new RegExp(`\\b${d}\\b`).test(cleanedTitle));
    if (hasExactDigit) score += 0.45;
  }

  // Exact phrase / prefix bonuses
  const numericPhrase = queryTokens.map((t) => NUMBER_WORD_TO_DIGIT[t] || t).join(' ');
  if (cleanedTitle === normalizedQuery || cleanedTitle === numericPhrase) {
    score += 6;
  } else if (cleanedTitle.includes(normalizedQuery) || (numericPhrase && cleanedTitle.includes(numericPhrase))) {
    score += 3;
  } else if (cleanedTitle.startsWith(queryTokens[0])) {
    score += 1.2;
  }

  // Penalize obvious proper-noun hijacks unless explicitly requested in query
  const rawHay = `${cleanedTitle} ${String(cand.url || '').toLowerCase()}`;
  const querySet = new Set(queryTokens);
  for (const term of HIJACK_TERMS) {
    if (!querySet.has(term) && rawHay.includes(term)) {
      score -= 1.5;
    }
  }

  // Prefer Wikipedia lead photos and clean stock photos slightly on ties
  if (cand.source === 'wikipedia' || cand.source === 'pexels' || cand.source === 'pixabay') {
    score += 0.35;
  }

  // Slightly reward clean vector graphics for number/symbol manual searches
  if (digitVariants.length > 0 && /\.svg/i.test(String(cand.title || '') + String(cand.url || ''))) {
    score += 0.35;
  }

  return score;
}

function isGoodCandidate({ url, title, width, height, mime }, normalizedQuery, { mode = 'auto', minW = 150, minH = 120 } = {}) {
  if (!url || !isAllowedImageHost(url)) return false;
  const hay = `${title || ''} ${url}`;
  const badRe = mode === 'manual' ? MANUAL_BAD_IMAGE_RE : AUTO_BAD_IMAGE_RE;
  if (badRe.test(hay)) return false;

  const isSvg =
    mime === 'image/svg+xml' ||
    /\.svg(?:\.png)?(?:[?#]|$)/i.test(url) ||
    /\.svg$/i.test(title || '');

  if (mode === 'auto' && !GRAPHIC_QUERY_RE.test(normalizedQuery) && isSvg) {
    return false;
  }

  if (/flag_of_/i.test(hay) && !/\b(flag|country)\b/i.test(normalizedQuery)) return false;

  const w = Number(width);
  const h = Number(height);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    if (w < minW || h < minH) return false;
    const ratio = w / h;
    if (ratio < 0.3 || ratio > 3.5) return false;
  } else {
    return false;
  }
  return true;
}

async function fetchWikipediaCandidates(query, normalizedQuery, mode) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=8&prop=pageimages&piprop=thumbnail&pithumbsize=640&format=json`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!res.ok) return [];
  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));

  const candidates = [];
  for (const page of pages) {
    const thumb = page?.thumbnail;
    if (!thumb?.source) continue;
    const cand = {
      url: thumb.source,
      title: page.title || '',
      width: thumb.width,
      height: thumb.height,
      source: 'wikipedia'
    };
    if (isGoodCandidate(cand, normalizedQuery, { mode, minW: 150, minH: 120 })) {
      candidates.push(cand);
    }
  }
  return candidates;
}

async function fetchPexelsCandidates(query, normalizedQuery, mode) {
  const apiKey = String(process.env.PEXELS_API_KEY || '').trim();
  if (!apiKey) return [];
  const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=8&orientation=landscape`;
  const res = await fetch(url, {
    headers: { Authorization: apiKey },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!res.ok) return [];
  const data = await res.json();
  const photos = Array.isArray(data?.photos) ? data.photos : [];

  const candidates = [];
  for (const p of photos) {
    const imgUrl = p?.src?.medium || p?.src?.large;
    if (!imgUrl) continue;
    const cand = {
      url: imgUrl,
      title: p.alt || query,
      width: p.width,
      height: p.height,
      source: 'pexels'
    };
    if (isGoodCandidate(cand, normalizedQuery, { mode, minW: 200, minH: 150 })) {
      candidates.push(cand);
    }
  }
  return candidates;
}

async function fetchPixabayCandidates(query, normalizedQuery, mode) {
  const apiKey = String(process.env.PIXABAY_API_KEY || '').trim();
  if (!apiKey) return [];
  const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&image_type=photo&safesearch=true&per_page=8`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!res.ok) return [];
  const data = await res.json();
  const hits = Array.isArray(data?.hits) ? data.hits : [];

  const candidates = [];
  for (const h of hits) {
    const imgUrl = h?.webformatURL;
    if (!imgUrl) continue;
    const cand = {
      url: imgUrl,
      title: h.tags || query,
      width: h.webformatWidth,
      height: h.webformatHeight,
      source: 'pixabay'
    };
    if (isGoodCandidate(cand, normalizedQuery, { mode, minW: 200, minH: 150 })) {
      candidates.push(cand);
    }
  }
  return candidates;
}

async function fetchCommonsCandidates(query, normalizedQuery, mode) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=12&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=640&format=json`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!res.ok) return [];
  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  const allowSvg = mode === 'manual' || GRAPHIC_QUERY_RE.test(normalizedQuery);
  const allowedMimes = allowSvg ? ALL_COMMONS_MIMES : PHOTO_COMMONS_MIMES;

  const candidates = [];
  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info || !allowedMimes.has(info.mime)) continue;
    const imgUrl = info.thumburl || info.url;
    if (!imgUrl) continue;
    const cand = {
      url: imgUrl,
      title: page.title || '',
      width: info.thumbwidth || info.width,
      height: info.thumbheight || info.height,
      mime: info.mime,
      source: 'commons'
    };
    if (isGoodCandidate(cand, normalizedQuery, { mode, minW: mode === 'manual' ? 120 : 200, minH: mode === 'manual' ? 120 : 150 })) {
      candidates.push(cand);
    }
  }
  return candidates;
}

function buildNumericVariantQuery(normalizedQuery) {
  const words = normalizedQuery.split(/\s+/);
  let replaced = false;
  const converted = words.map((w) => {
    if (NUMBER_WORD_TO_DIGIT[w] !== undefined) {
      replaced = true;
      return NUMBER_WORD_TO_DIGIT[w];
    }
    return w;
  });
  if (!replaced) return null;
  const joined = converted.join(' ');
  return joined !== normalizedQuery ? joined : null;
}

async function getCandidatesForQuery(rawQuery, { mode = 'auto' } = {}) {
  const raw = String(rawQuery || '').trim();
  const norm = normalizeQuery(raw);
  if (!norm) return [];

  const cacheKey = `${mode}:${norm}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const tasks = [
    fetchWikipediaCandidates(raw, norm, mode),
    fetchCommonsCandidates(raw, norm, mode)
  ];

  if (process.env.PEXELS_API_KEY) {
    tasks.push(fetchPexelsCandidates(raw, norm, mode));
  }
  if (process.env.PIXABAY_API_KEY) {
    tasks.push(fetchPixabayCandidates(raw, norm, mode));
  }

  const settled = await Promise.allSettled(tasks);
  const merged = [];
  const seen = new Set();

  const pushUnique = (items) => {
    for (const item of items) {
      if (item?.url && !seen.has(item.url)) {
        seen.add(item.url);
        merged.push({
          ...item,
          score: scoreCandidate(item, norm)
        });
      }
    }
  };

  for (const result of settled) {
    if (result.status !== 'fulfilled' || !Array.isArray(result.value)) continue;
    pushUnique(result.value);
  }

  // Run numeric-variant or single retry sequentially so Commons doesn't silently throttle burst hits
  if (mode === 'manual' && merged.length < 5) {
    const numericVariant = buildNumericVariantQuery(norm);
    const fallbackQuery = numericVariant || raw;
    await new Promise((r) => setTimeout(r, 250));
    try {
      pushUnique(await fetchCommonsCandidates(fallbackQuery, norm, mode));
    } catch (e) {}
  } else if (merged.length === 0) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      pushUnique(await fetchCommonsCandidates(raw, norm, mode));
    } catch (e) {}
  }

  merged.sort((a, b) => b.score - a.score);

  const filtered = mode === 'auto'
    ? merged.filter((c) => c.score >= 0.45)
    : merged;

  const cleaned = filtered.map(({ url, title, width, height, source }) => ({
    url,
    title: cleanTitleText(title),
    width,
    height,
    source
  }));

  if (cleaned.length > 0) {
    setCached(cacheKey, cleaned);
  }
  return cleaned;
}

async function searchImagesForQuery(query, limit = 9) {
  const candidates = await getCandidatesForQuery(query, { mode: 'manual' });
  const safeLimit = Math.min(12, Math.max(1, Math.round(Number(limit)) || 9));
  return candidates.slice(0, safeLimit);
}

async function findImageForQuery(query, usedUrls = new Set()) {
  const candidates = await getCandidatesForQuery(query, { mode: 'auto' });
  for (const cand of candidates) {
    if (!usedUrls.has(cand.url)) {
      usedUrls.add(cand.url);
      return cand.url;
    }
  }
  return null;
}

async function enrichQuestionsWithImages(questions) {
  const list = Array.isArray(questions) ? questions : [];
  const usedUrls = new Set();
  const targets = list.filter((q) => q && typeof q.imageQuery === 'string' && q.imageQuery.trim());

  let imagesAttached = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < targets.length) {
      const idx = cursor;
      cursor += 1;
      const q = targets[idx];
      const url = await findImageForQuery(q.imageQuery, usedUrls);
      if (url) {
        q.imageUrl = url;
        q.image = null;
        imagesAttached += 1;
      }
    }
  }

  if (targets.length > 0) {
    const workerCount = Math.min(CONCURRENCY_LIMIT, targets.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  for (const q of list) {
    if (q && Object.prototype.hasOwnProperty.call(q, 'imageQuery')) {
      delete q.imageQuery;
    }
  }

  return { questions: list, imagesAttached };
}

module.exports = {
  searchImagesForQuery,
  findImageForQuery,
  enrichQuestionsWithImages
};
