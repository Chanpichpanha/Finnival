const fs = require('fs');
const path = require('path');
const { enrichQuestionsWithImages } = require('./image-search');

function loadEnvFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    raw.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) return;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && val) {
        process.env[key] = val;
      }
    });
  } catch (e) {
    // ignore malformed .env
  }
}

function initEnv() {
  loadEnvFile(path.join(__dirname, '.env'));
  loadEnvFile(path.join(__dirname, '..', '.env'));
}

const VALID_TYPES = ['classic', 'short_answer', 'slider', 'match'];
const MAX_AI_QUESTIONS = 30;

function extractJsonText(rawText) {
  let cleaned = String(rawText || '').trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  let start = -1;
  if (firstObj !== -1 && firstArr !== -1) start = Math.min(firstObj, firstArr);
  else start = Math.max(firstObj, firstArr);
  if (start > 0) {
    const endChar = cleaned[start] === '[' ? ']' : '}';
    const end = cleaned.lastIndexOf(endChar);
    if (end > start) cleaned = cleaned.slice(start, end + 1);
  }
  return cleaned;
}

function parseAiJsonWithSalvage(rawText) {
  const extracted = extractJsonText(rawText);
  try {
    return JSON.parse(extracted);
  } catch (parseErr) {
    // Salvage complete question objects if a large (e.g. 25-30 question) JSON response was truncated
    const nameMatch = extracted.match(/"name"\s*:\s*"((?:\\.|[^"\\])*)"/);
    let packName = null;
    if (nameMatch) {
      try {
        packName = JSON.parse(`"${nameMatch[1]}"`);
      } catch (e) {
        packName = nameMatch[1];
      }
    }

    const qKeyMatch = extracted.match(/"questions"\s*:\s*\[/);
    const searchStart = qKeyMatch ? qKeyMatch.index + qKeyMatch[0].length : extracted.indexOf('[');
    if (searchStart < 0) throw parseErr;

    const salvaged = [];
    let i = searchStart;
    while (i < extracted.length) {
      if (extracted[i] !== '{') {
        i += 1;
        continue;
      }
      const objStart = i;
      let depth = 0;
      let inStr = false;
      let escaped = false;
      let closed = false;
      for (let j = objStart; j < extracted.length; j += 1) {
        const ch = extracted[j];
        if (inStr) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inStr = false;
          }
          continue;
        }
        if (ch === '"') {
          inStr = true;
        } else if (ch === '{') {
          depth += 1;
        } else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            const candidate = extracted.slice(objStart, j + 1);
            try {
              const obj = JSON.parse(candidate);
              if (obj && typeof obj === 'object') salvaged.push(obj);
            } catch (e) {}
            i = j + 1;
            closed = true;
            break;
          }
        }
      }
      if (!closed) break;
    }

    if (salvaged.length === 0) {
      throw parseErr;
    }
    return { name: packName, questions: salvaged };
  }
}

function resolveClassicCorrectIndex(q, opts) {
  const raw = q.correctAnswer ?? q.correct_answer ?? q.answer ?? q.correctOption ?? q.correct_option ?? q.correct;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(opts.length - 1, Math.max(0, Math.round(raw)));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();
    const exactIdx = opts.findIndex((o) => o.toLowerCase() === lower);
    if (exactIdx !== -1) return exactIdx;
    if (/^[a-z]$/i.test(trimmed)) {
      const letterIdx = lower.charCodeAt(0) - 97;
      if (letterIdx >= 0 && letterIdx < opts.length) return letterIdx;
    }
    if (/^\d+$/.test(trimmed)) {
      return Math.min(opts.length - 1, Math.max(0, parseInt(trimmed, 10)));
    }
  }
  return 0;
}

function validateAndNormalizeAiOutput(rawContent, defaultTimeLimit = 20, { includeImages = false } = {}) {
  const parsed = typeof rawContent === 'string' ? parseAiJsonWithSalvage(rawContent) : rawContent;
  const rawQuestions = Array.isArray(parsed)
    ? parsed
    : (parsed?.questions || parsed?.quiz || parsed?.items);

  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw new Error('AI returned an empty or missing questions array.');
  }

  const normalized = [];
  rawQuestions.forEach((q) => {
    if (!q || typeof q !== 'object') return;
    const text = String(q.text ?? q.question ?? q.prompt ?? '').trim().slice(0, 200);
    if (!text) return;

    const rawType = String(q.type || '').trim().toLowerCase();
    let type = VALID_TYPES.includes(rawType) ? rawType : 'classic';
    if (!VALID_TYPES.includes(rawType)) {
      if (Array.isArray(q.pairs) && q.pairs.length >= 2) type = 'match';
      else if (q.min !== undefined && q.max !== undefined) type = 'slider';
      else if (Array.isArray(q.options) && q.options.length >= 2) type = 'classic';
      else if (q.correctAnswerText ?? q.correct_answer ?? q.answer) type = 'short_answer';
    }

    const timeLimit = Math.max(5, Math.round(Number(q.timeLimit ?? q.time_limit ?? defaultTimeLimit)) || 20);
    const imageQuery = includeImages
      ? (String(q.imageQuery ?? q.image_query ?? '').trim().slice(0, 80) || null)
      : null;

    if (type === 'classic') {
      const opts = Array.isArray(q.options)
        ? q.options.map((o) => String(o || '').trim().slice(0, 80)).filter(Boolean)
        : [];
      if (opts.length < 2) return;
      const correctAnswer = resolveClassicCorrectIndex(q, opts);
      normalized.push({
        type: 'classic',
        text,
        options: opts,
        correctAnswer,
        correctAnswerText: '',
        min: 0,
        max: 100,
        correctNumber: 50,
        pairs: [{ left: '', right: '' }, { left: '', right: '' }],
        timeLimit,
        image: null,
        imageUrl: '',
        ...(includeImages && imageQuery ? { imageQuery } : {})
      });
    } else if (type === 'short_answer') {
      const ans = String(q.correctAnswerText ?? q.correct_answer ?? q.answer ?? '').trim().slice(0, 80);
      if (!ans) return;
      const rawAliases = q.acceptedAnswers ?? q.accepted_answers ?? q.aliases;
      const acceptedAnswers = Array.isArray(rawAliases)
        ? Array.from(
            new Set(
              rawAliases
                .map((a) => String(a || '').trim().slice(0, 80))
                .filter((a) => a && a.toLowerCase() !== ans.toLowerCase())
            )
          ).slice(0, 6)
        : [];
      normalized.push({
        type: 'short_answer',
        text,
        options: ['', '', '', ''],
        correctAnswer: 0,
        correctAnswerText: ans,
        acceptedAnswers,
        min: 0,
        max: 100,
        correctNumber: 50,
        pairs: [{ left: '', right: '' }, { left: '', right: '' }],
        timeLimit,
        image: null,
        imageUrl: '',
        ...(includeImages && imageQuery ? { imageQuery } : {})
      });
    } else if (type === 'slider') {
      let min = Number(q.min);
      let max = Number(q.max);
      if (!Number.isFinite(min)) min = 0;
      if (!Number.isFinite(max) || max <= min) max = min + 100;
      let target = Number(q.correctNumber ?? q.correct_answer ?? q.answer);
      if (!Number.isFinite(target)) target = Math.round((min + max) / 2);
      target = Math.min(max, Math.max(min, target));
      normalized.push({
        type: 'slider',
        text,
        options: ['', '', '', ''],
        correctAnswer: 0,
        correctAnswerText: '',
        min,
        max,
        correctNumber: target,
        pairs: [{ left: '', right: '' }, { left: '', right: '' }],
        timeLimit,
        image: null,
        imageUrl: '',
        ...(includeImages && imageQuery ? { imageQuery } : {})
      });
    } else if (type === 'match') {
      const pairs = Array.isArray(q.pairs)
        ? q.pairs
            .map((p) => {
              if (Array.isArray(p)) return { left: String(p[0] || '').trim().slice(0, 60), right: String(p[1] || '').trim().slice(0, 60) };
              return {
                left: String(p?.left ?? p?.term ?? p?.key ?? '').trim().slice(0, 60),
                right: String(p?.right ?? p?.definition ?? p?.value ?? '').trim().slice(0, 60)
              };
            })
            .filter((p) => p.left && p.right)
            .slice(0, 6)
        : [];
      if (pairs.length < 2) return;
      normalized.push({
        type: 'match',
        text,
        options: ['', '', '', ''],
        correctAnswer: 0,
        correctAnswerText: '',
        min: 0,
        max: 100,
        correctNumber: 50,
        pairs,
        timeLimit,
        image: null,
        imageUrl: '',
        ...(includeImages && imageQuery ? { imageQuery } : {})
      });
    }
  });

  if (normalized.length === 0) {
    throw new Error('AI response did not produce any usable Finnival questions.');
  }

  return {
    packName: String(parsed?.name || parsed?.title || '').trim().slice(0, 60) || null,
    questions: normalized
  };
}

function buildQuizPrompts({
  topic,
  count,
  types,
  difficulty,
  timeLimit,
  referenceText = '',
  hasVisualReferences = false,
  includeImages = false,
  excludeTexts = []
}) {
  const activeTypes = Array.isArray(types) && types.length > 0
    ? types.filter((t) => VALID_TYPES.includes(t))
    : [...VALID_TYPES];
  const chosenTypes = activeTypes.length > 0 ? activeTypes : ['classic'];
  const imageFieldSnippet = includeImages
    ? ', "imageQuery": "2-4 word canonical English noun or null"'
    : '';

  const typeRules = [];
  if (chosenTypes.includes('classic')) {
    typeRules.push(`- "classic": {"type": "classic", "text": "question (<=180 chars)", "options": ["opt1", "opt2", "opt3", "opt4"], "correctAnswer": 0_based_integer_index, "timeLimit": ${timeLimit}${imageFieldSnippet}}`);
  }
  if (chosenTypes.includes('short_answer')) {
    typeRules.push(`- "short_answer": {"type": "short_answer", "text": "question requiring 1-3 word answer", "correctAnswerText": "primary short answer", "acceptedAnswers": ["optional alias or short form"], "timeLimit": ${timeLimit}${imageFieldSnippet}}`);
  }
  if (chosenTypes.includes('slider')) {
    typeRules.push(`- "slider": {"type": "slider", "text": "numeric estimate/year/count question", "min": number, "max": number, "correctNumber": number_strictly_between_min_and_max, "timeLimit": ${timeLimit}${imageFieldSnippet}}`);
  }
  if (chosenTypes.includes('match')) {
    typeRules.push(`- "match": {"type": "match", "text": "Match each item correctly:", "pairs": [{"left": "Item A", "right": "Match A"}, {"left": "Item B", "right": "Match B"}, {"left": "Item C", "right": "Match C"}], "timeLimit": ${timeLimit}${imageFieldSnippet}}`);
  }

  const imageGuidance = includeImages
    ? `\nImage field rule (strict Visual Value Gate — applies to ANY topic):
- Set "imageQuery" ONLY when the question directly involves a concrete, universally recognizable real-world visual subject (e.g., a physical object, landmark, animal, plant, historical figure, country/city, food, instrument, vehicle, planet, anatomy, artwork, physical device, sport) where a real photo genuinely helps or enriches the question.
- You MUST set "imageQuery": null for:
  1. Facts private or internal to the uploaded document (specific classmates, team members/task divisions, authors, custom project tables/codes, slide numbers, course policies).
  2. Purely abstract, symbolic, math, grammar, code-syntax, or definition questions where no concrete photo directly matches.
- NEVER invent generic "metaphor/vibe filler" queries (e.g., "office meeting", "people working", "students studying", "question mark", "books on desk", "computer screen"). Returning null is ALWAYS better than an unrelated filler image.
- Use a concise 2-4 word canonical English noun matching the actual visual subject. Do NOT output image URLs, and do NOT pick images whose labels blatantly spell out the exact answer.
- Honor any image/hint instructions from the host while still obeying the no-filler rule.`
    : '';

  const systemPrompt = `You are a trivia quiz generator for Finnival. Always reply with strictly valid raw JSON matching this schema and NO markdown or extra commentary:
{
  "name": "Short Quiz Title",
  "questions": [ ... ]
}
Allowed question schemas (ONLY use these types: ${chosenTypes.join(', ')}):
${typeRules.join('\n')}${imageGuidance}`;

  const hasTextRef = Boolean(referenceText && referenceText.trim());
  const hasAnyRef = hasTextRef || hasVisualReferences;

  const promptParts = [];
  if (hasAnyRef) {
    promptParts.push(
      `Generate ${count} accurate quiz questions grounded directly in the provided lecture document(s) and/or photo(s). Preserve the source's exact concepts, terminology, formulas, and question style/format when applicable. Carefully check visual layout, columns, cards, and headers in slides/PDFs so names, roles, and facts are never mismatched across columns.`
    );
    if (topic) {
      promptParts.push(`Extra focus / instructions from host: "${topic}".`);
    }
  } else {
    promptParts.push(`Generate ${count} fun, factually accurate trivia questions about: "${topic}".`);
  }

  promptParts.push(
    `If the host instructions explicitly ask for a different total count (up to ${MAX_AI_QUESTIONS}) or specific per-type breakdown, follow that explicit instruction; otherwise mix evenly across: ${chosenTypes.join(', ')}.`,
    `Difficulty: ${difficulty || 'mixed'}.`,
    `Make sure all correctAnswer indices are 0-based integers, slider targets sit strictly inside [min, max], short_answer answers are concise (1-3 words), and match pairs have 3 unique pairs each.`
  );

  if (Array.isArray(excludeTexts) && excludeTexts.length > 0) {
    const snippet = excludeTexts
      .slice(0, 30)
      .map((t, idx) => `${idx + 1}. ${String(t).slice(0, 120)}`)
      .join('\n');
    promptParts.push(`Do NOT repeat or paraphrase any of these already-generated questions:\n${snippet}`);
  }

  if (hasTextRef) {
    promptParts.push(`\n--- REFERENCE MATERIAL ---\n${referenceText.trim()}\n--- END REFERENCE MATERIAL ---`);
  }

  return { systemPrompt, userPrompt: promptParts.join('\n') };
}

async function callGemini({ apiKey, systemPrompt, userPrompt, inlineParts = [] }) {
  const candidates = Array.from(
    new Set([
      process.env.GEMINI_MODEL,
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3-flash-preview',
      'gemini-flash-lite-latest',
      'gemini-3.8-flash'
    ].filter(Boolean))
  );

  const userParts = [
    ...inlineParts.map((p) => ({
      inlineData: {
        mimeType: p.mimeType,
        data: p.data
      }
    })),
    { text: userPrompt }
  ];

  let lastErr = null;
  for (const model of candidates) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(75000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: userParts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.7,
            maxOutputTokens: 16384
          }
        })
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        lastErr = new Error(`Gemini (${model}) HTTP ${res.status}: ${errBody.slice(0, 160)}`);
        // Retry next candidate model if unsupported, rate-limited, or temporarily unavailable
        if (res.status === 404 || res.status === 429 || res.status === 503 || res.status === 500) continue;
        throw lastErr;
      }

      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        lastErr = new Error(`Gemini (${model}) returned no text content.`);
        continue;
      }
      return { rawText: text, modelUsed: `gemini:${model}` };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Gemini request failed for all candidate models.');
}

async function callGroq({ apiKey, systemPrompt, userPrompt }) {
  const candidates = Array.from(
    new Set([
      process.env.GROQ_MODEL,
      'openai/gpt-oss-120b',
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-20b'
    ].filter(Boolean))
  );

  let lastErr = null;
  for (const model of candidates) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        signal: AbortSignal.timeout(60000),
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          response_format: { type: 'json_object' },
          temperature: 0.7
        })
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        lastErr = new Error(`Groq (${model}) HTTP ${res.status}: ${errBody.slice(0, 160)}`);
        if (res.status === 404 || res.status === 429 || res.status === 503) continue;
        throw lastErr;
      }

      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (!text) {
        throw new Error(`Groq (${model}) returned empty message content.`);
      }
      return { rawText: text, modelUsed: `groq:${model}` };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Groq request failed for all candidate models.');
}

async function detectOllamaModel(baseUrl, preferredModel, timeoutMs = 1500) {
  const tagsRes = await fetch(`${baseUrl}/api/tags`, {
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!tagsRes.ok) {
    throw new Error(`Ollama unreachable at ${baseUrl}`);
  }
  const tagsData = await tagsRes.json();
  const installed = (tagsData?.models || []).map((m) => m.name).filter(Boolean);
  if (installed.length === 0) {
    throw new Error('Ollama is running, but no models are pulled yet (run e.g. `ollama pull llama3.2`).');
  }
  if (preferredModel) {
    const exact = installed.find((m) => m === preferredModel || m.startsWith(`${preferredModel}:`));
    if (exact) return exact;
  }
  return installed[0];
}

async function callOllama({ baseUrl, preferredModel, systemPrompt, userPrompt }) {
  const model = await detectOllamaModel(baseUrl, preferredModel);
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      format: 'json',
      stream: false
    })
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Ollama (${model}) HTTP ${res.status}: ${errBody.slice(0, 160)}`);
  }

  const data = await res.json();
  const text = data?.message?.content;
  if (!text) {
    throw new Error('Ollama returned empty response.');
  }
  return { rawText: text, modelUsed: `ollama:${model}` };
}

async function getAiStatus() {
  const ollamaUrl = (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
  const preferredOllama = process.env.OLLAMA_MODEL || 'llama3.2';
  let ollamaAvailable = false;

  if (!process.env.GEMINI_API_KEY && !process.env.GROQ_API_KEY) {
    try {
      await detectOllamaModel(ollamaUrl, preferredOllama, 700);
      ollamaAvailable = true;
    } catch (e) {
      ollamaAvailable = false;
    }
  }

  return {
    available: Boolean(process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || ollamaAvailable)
  };
}

function mergeUniqueQuestions(existing, incoming, maxCount) {
  const merged = [];
  const seen = new Set();
  for (const q of [...existing, ...incoming]) {
    if (!q || !q.text) continue;
    const key = String(q.text).trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(q);
    if (merged.length >= maxCount) break;
  }
  return merged;
}

async function runSingleGeneration({
  topic,
  count,
  types,
  difficulty,
  timeLimit,
  referenceText,
  inlineParts,
  includeImages,
  excludeTexts = [],
  chain,
  errors
}) {
  const { systemPrompt, userPrompt } = buildQuizPrompts({
    topic,
    count,
    types,
    difficulty,
    timeLimit,
    referenceText,
    hasVisualReferences: Array.isArray(inlineParts) && inlineParts.length > 0,
    includeImages: Boolean(includeImages),
    excludeTexts
  });

  for (const step of chain) {
    try {
      const { rawText, modelUsed } = await step.run({ systemPrompt, userPrompt });
      const normalized = validateAndNormalizeAiOutput(rawText, timeLimit, { includeImages: Boolean(includeImages) });
      return {
        packName: normalized.packName,
        questions: normalized.questions,
        providerUsed: modelUsed
      };
    } catch (err) {
      errors.push(`${step.name}(${count}q): ${err.message}`);
    }
  }
  return null;
}

async function generateQuiz({
  topic,
  count = 10,
  types = VALID_TYPES,
  difficulty = 'mixed',
  timeLimit = 20,
  referenceText = '',
  inlineParts = [],
  includeImages = false
}) {
  initEnv();
  const cleanTopic = String(topic || '').trim().slice(0, 400);
  const hasTextRef = Boolean(String(referenceText || '').trim());
  const hasVisualRef = Array.isArray(inlineParts) && inlineParts.length > 0;

  if (!cleanTopic && !hasTextRef && !hasVisualRef) {
    throw new Error('Please enter a quiz topic or attach a reference document or photo.');
  }

  const safeCount = Math.min(MAX_AI_QUESTIONS, Math.max(1, Math.round(Number(count)) || 10));
  const safeTime = Math.max(5, Math.round(Number(timeLimit)) || 20);

  // Quota-friendly routing:
  // - Visual references (photos / scanned PDFs) MUST go to Gemini (Groq models are text-only).
  // - Text-only and text-extracted documents route Groq -> Gemini -> Ollama to preserve Gemini free-tier quota.
  const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const groqKey = String(process.env.GROQ_API_KEY || '').trim();
  const ollamaUrl = (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
  const ollamaModel = process.env.OLLAMA_MODEL || 'llama3.2';

  const chain = [];
  if (hasVisualRef) {
    if (!geminiKey) {
      throw new Error('Photo and scanned-PDF reading requires GEMINI_API_KEY on this server. Try attaching a text-based document (DOCX/PPTX/TXT) or entering a topic instead.');
    }
    chain.push({
      name: 'gemini',
      run: ({ systemPrompt, userPrompt }) => callGemini({ apiKey: geminiKey, systemPrompt, userPrompt, inlineParts })
    });
  } else {
    if (groqKey) chain.push({ name: 'groq', run: ({ systemPrompt, userPrompt }) => callGroq({ apiKey: groqKey, systemPrompt, userPrompt }) });
    if (geminiKey) chain.push({ name: 'gemini', run: ({ systemPrompt, userPrompt }) => callGemini({ apiKey: geminiKey, systemPrompt, userPrompt }) });
    chain.push({ name: 'ollama', run: ({ systemPrompt, userPrompt }) => callOllama({ baseUrl: ollamaUrl, preferredModel: ollamaModel, systemPrompt, userPrompt }) });
  }

  const errors = [];
  const baseArgs = {
    topic: cleanTopic,
    types,
    difficulty,
    timeLimit: safeTime,
    referenceText,
    inlineParts,
    includeImages: Boolean(includeImages),
    chain,
    errors
  };

  let packName = null;
  let finalQuestions = [];
  let providerUsed = null;

  // Attempt single request first (most quota-friendly: 1 API call for 1-30 questions)
  const firstAttempt = await runSingleGeneration({ ...baseArgs, count: safeCount });
  if (firstAttempt) {
    packName = firstAttempt.packName;
    providerUsed = firstAttempt.providerUsed;
    finalQuestions = mergeUniqueQuestions([], firstAttempt.questions, safeCount);

    // If a large request (16-30) came back short (e.g. truncated salvage), run 1 top-up batch
    if (safeCount > 15 && finalQuestions.length < Math.ceil(safeCount * 0.75)) {
      const remaining = safeCount - finalQuestions.length;
      const topUp = await runSingleGeneration({
        ...baseArgs,
        count: remaining,
        excludeTexts: finalQuestions.map((q) => q.text)
      });
      if (topUp) {
        finalQuestions = mergeUniqueQuestions(finalQuestions, topUp.questions, safeCount);
        if (!packName) packName = topUp.packName;
      }
    }
  } else if (safeCount > 15) {
    // Automatic 2-batch fallback for large 16-30 question requests if single shot failed
    const firstHalf = Math.ceil(safeCount / 2);
    const secondHalf = safeCount - firstHalf;
    const batch1 = await runSingleGeneration({ ...baseArgs, count: firstHalf });
    if (batch1) {
      packName = batch1.packName;
      providerUsed = `${batch1.providerUsed} (2-batch)`;
      finalQuestions = mergeUniqueQuestions([], batch1.questions, safeCount);
      const batch2 = await runSingleGeneration({
        ...baseArgs,
        count: secondHalf,
        excludeTexts: finalQuestions.map((q) => q.text)
      });
      if (batch2) {
        finalQuestions = mergeUniqueQuestions(finalQuestions, batch2.questions, safeCount);
      }
    }
  }

  if (finalQuestions.length > 0) {
    let imagesAttached = 0;
    if (includeImages) {
      const enriched = await enrichQuestionsWithImages(finalQuestions);
      finalQuestions = enriched.questions;
      imagesAttached = enriched.imagesAttached;
    } else {
      finalQuestions.forEach((q) => {
        if (q && Object.prototype.hasOwnProperty.call(q, 'imageQuery')) {
          delete q.imageQuery;
        }
      });
    }

    return {
      packName,
      questions: finalQuestions,
      providerUsed,
      imagesAttached
    };
  }

  // Keep detailed provider diagnostics server-side; show clean, non-technical messages to players/hosts
  console.error('[AI Quiz Generator] All backends failed:', errors.join(' | '));

  if (hasVisualRef) {
    throw new Error('Could not read the attached photo/PDF right now. Please try again in a moment, or attach a smaller image or text document.');
  }
  const hasCloudKeys = Boolean(geminiKey || groqKey);
  if (!hasCloudKeys && errors.length === 1 && errors[0].startsWith('ollama:')) {
    throw new Error("AI generator isn't enabled on this server yet. Add questions manually or import a quiz pack!");
  }
  throw new Error('Could not generate questions right now. Please try again in a moment, or add questions manually.');
}

module.exports = {
  initEnv,
  getAiStatus,
  generateQuiz,
  validateAndNormalizeAiOutput,
  parseAiJsonWithSalvage
};
