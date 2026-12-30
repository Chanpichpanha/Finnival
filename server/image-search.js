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
  'derby', 'horse', 'flamingo', 'butterfly', 'postcard', 'stamp',
  'musician', 'singer', 'rapper', 'songwriter', 'composer', 'vocalist',
  'guitarist', 'drummer', 'actor', 'actress', 'comedian', 'politician',
  'footballer', 'basketball', 'baseball', 'wrestler', 'film', 'movie',
  'television', 'episode', 'novel', 'picture book', 'comic', 'manga',
  'video game', 'console', 'software', 'automotive', 'luxury cars',
  'city car', 'fiat', 'attack aircraft', 'storefront', 'restaurant',
  'disambiguation', 'topics referred'
];

const CATEGORY_SYNONYMS = {
  animal: ['species', 'mammal', 'mammals', 'bird', 'birds', 'reptile', 'reptiles', 'amphibian', 'fish', 'insect', 'bear', 'cat', 'canid', 'rodent', 'marsupial', 'primate', 'wildlife', 'fauna'],
  mammal: ['species', 'mammals', 'bear', 'cat', 'rodent', 'marsupial', 'primate', 'whale', 'seal'],
  bird: ['species', 'birds', 'eagle', 'hawk', 'owl', 'waterfowl', 'goose'],
  reptile: ['species', 'reptiles', 'snake', 'lizard', 'crocodile', 'turtle']
};

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'and', 'or']);
const NON_VISUAL_NOISE_TOKENS = new Set([
  'grid', 'list', 'chart', 'table', 'row', 'column', 'neighbor', 'neighbour', 'match',
  'pairs', 'quiz', 'question', 'answer', 'item', 'items', 'group', 'section', 'page',
  'slide', 'sheet', 'poster', 'vocabulary', 'diagram'
]);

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

function tokenizeNormalized(text, { stripNoise = false } = {}) {
  return String(text || '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t && !STOP_WORDS.has(t) && (!stripNoise || !NON_VISUAL_NOISE_TOKENS.has(t)));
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

function scoreCandidate(cand, normalizedQuery, { mode = 'auto' } = {}) {
  const cleanedTitle = cleanTitleText(cand.title);
  const cleanedDesc = cleanTitleText(cand.description || '');
  const queryTokens = tokenizeNormalized(normalizedQuery, { stripNoise: mode === 'auto' });
  if (queryTokens.length === 0) return -1;

  const titleTokens = tokenizeNormalized(cleanedTitle);
  const descTokens = tokenizeNormalized(cleanedDesc);
  const allCandTokens = [...titleTokens, ...descTokens];
  const candidateTokenSet = expandWithDigits(allCandTokens);

  const rawHay = `${cleanedTitle} ${cleanedDesc} ${String(cand.url || '').toLowerCase()}`;
  const querySet = new Set(queryTokens);

  // Hard-reject clear pop-culture / musician / brand / vehicle hijacks in auto mode
  if (mode === 'auto') {
    const isHijacked = HIJACK_TERMS.some(
      (term) => !querySet.has(term) && (cleanedTitle.includes(term) || cleanedDesc.includes(term))
    );
    if (isHijacked) return -1;
  }

  let matched = 0;
  for (const t of queryTokens) {
    const digitVariant = NUMBER_WORD_TO_DIGIT[t];
    const synonyms = CATEGORY_SYNONYMS[t] || [];
    const exactVariants = [t, ...(digitVariant !== undefined ? [digitVariant] : []), ...synonyms];

    let hit = exactVariants.some((v) => candidateTokenSet.has(v));
    if (!hit && t.length >= 4) {
      hit = allCandTokens.some((tt) => (
        tt.length >= 4 &&
        Math.min(t.length, tt.length) / Math.max(t.length, tt.length) >= 0.75 &&
        (tt.startsWith(t) || t.startsWith(tt))
      ));
    }
    if (!hit && digitVariant !== undefined && digitVariant.length >= 4) {
      hit = allCandTokens.some((tt) => tt === digitVariant);
    }
    if (hit) matched += 1;
  }

  // Never allow source/title bonuses to rescue a zero-overlap result (e.g. random radar truck)
  if (matched === 0) return -1;

  const tokenCoverage = matched / queryTokens.length;
  const hasHijack = HIJACK_TERMS.some((term) => !querySet.has(term) && rawHay.includes(term));

  let score = tokenCoverage;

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
  const isExactPrimaryNounWiki =
    mode === 'auto' &&
    cand.source === 'wikipedia' &&
    !hasHijack &&
    queryTokens.length === 2 &&
    cleanedTitle === queryTokens[0];

  if (cleanedTitle === normalizedQuery || cleanedTitle === numericPhrase) {
    score += 6;
  } else if (cleanedTitle.includes(normalizedQuery) || (numericPhrase && cleanedTitle.includes(numericPhrase))) {
    score += 3;
  } else if (isExactPrimaryNounWiki) {
    // Disambiguated query like "Jaguar animal" or "Mole mammal" hitting exact Wikipedia article "Jaguar"/"Mole"
    score += 1.4;
  } else if (tokenCoverage >= 0.6 && cleanedTitle.startsWith(queryTokens[0])) {
    score += 1.2;
  }

  // Auto mode requires strong token coverage unless exact primary-noun disambiguated Wikipedia match
  if (mode === 'auto' && tokenCoverage < 0.6 && !isExactPrimaryNounWiki) {
    return -1;
  }

  // Penalize obvious proper-noun hijacks unless explicitly requested in query (for manual mode)
  for (const term of HIJACK_TERMS) {
    if (!querySet.has(term) && rawHay.includes(term)) {
      score -= 1.5;
    }
  }

  // Prefer Wikipedia lead photos and clean stock photos slightly on ties
  if (cand.source === 'wikipedia' || cand.source === 'pexels' || cand.source === 'pixabay') {
    score += 0.35;
  }

  // Small Wikipedia top-rank tie-breaker so primary article beats individual/list sub-articles
  if (cand.source === 'wikipedia') {
    score += Math.max(0, (6 - Math.min(6, cand.rank || 6)) * 0.06);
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
  const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=8&prop=pageimages|description&piprop=thumbnail&pithumbsize=480&format=json`;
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
      description: page.description || '',
      rank: page.index || 99,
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
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=12&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=480&format=json`;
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
  if (mode === 'auto' && tokenizeNormalized(norm, { stripNoise: true }).length === 0) {
    return [];
  }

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

  const blockedPaths = new Set();
  const baseUrlPath = (u) => {
    try {
      const parsed = new URL(u);
      return `${parsed.origin}${parsed.pathname}`.toLowerCase();
    } catch (e) {
      return String(u || '').split('?')[0].toLowerCase();
    }
  };

  const pushUnique = (items) => {
    for (const item of items) {
      if (!item?.url) continue;
      const basePath = baseUrlPath(item.url);
      if (mode === 'auto' && item.source === 'commons' && blockedPaths.has(basePath)) {
        continue;
      }
      if (!seen.has(basePath)) {
        const score = scoreCandidate(item, norm, { mode });
        if (mode === 'auto' && item.source === 'wikipedia' && score < 0) {
          blockedPaths.add(basePath);
        }
        seen.add(basePath);
        merged.push({ ...item, score });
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

  let filtered = mode === 'auto'
    ? merged.filter((c) => c.score >= 0.95)
    : merged;

  // In auto mode, prefer curated Wikipedia lead photos over raw Commons filenames when Wikipedia already has strong hits
  if (mode === 'auto') {
    const wikiStrong = filtered.filter((c) => c.source === 'wikipedia');
    if (wikiStrong.length > 0) {
      filtered = wikiStrong;
    }
  }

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

async function enrichQuestionsWithImages(questions, sharedUsedUrls = new Set()) {
  const list = Array.isArray(questions) ? questions : [];
  const usedUrls = sharedUsedUrls instanceof Set ? sharedUsedUrls : new Set();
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
  enrichQuestionsWithImages,
  scoreCandidate
};
