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

const DIFFICULTY_RUBRICS = {
  easy: 'EASY — Foundational facts and core definitions. Use clearly distinct, non-tricky distractors for classic questions, common 1-2 word short_answer targets with generous acceptedAnswers, wide forgiving [min, max] slider ranges, and 3 straightforward match pairs.',
  medium: 'MEDIUM — Applied understanding, cause-and-effect, specific mechanisms, classifications, and plausible same-domain distractors. Use moderate slider bounds, concise technical or exact short_answer terms, and 3-4 domain-related match pairs.',
  hard: 'HARD — Deep mastery, multi-step reasoning, subtle distinctions, and realistic misconception traps. Use high-plausibility distractors, precise short_answer terms, tighter slider bounds, and 4 nuanced match pairs.',
  mixed: 'MIXED — Balanced progression: roughly 35% Easy foundational, 40% Medium applied comprehension, and 25% Hard challenging distinctions.'
};

const META_LAYOUT_LEAK_RE = /\b(bottom\s+(?:row|right|left|corner)|top\s+(?:row|right|left|corner)|middle\s+row|(?:left|right|first|second|third|last)\s+(?:row|column)|neighbor\s+in\s+the\s+(?:grid|chart|list|table)|appears?\s+in\s+the\s+(?:list|grid|chart)\s+near|(?:in|to|from|on)\s+the\s+(?:uploaded|attached|provided)\s+(?:image|photo|picture|screenshot|chart|grid|poster)|how\s+many\s+\w+\s+are\s+(?:listed|shown|pictured)\s+in\s+the\s+(?:row|column|grid|chart|poster|list)|on\s+slide\s+#?\d+)\b/i;

const IDENTIFY_VISUAL_RE = /\b(shown|pictured|depicted|in this (?:image|photo|picture)|identify this)\b/i;

function isMetaLayoutReferenceLeak(text) {
  return META_LAYOUT_LEAK_RE.test(String(text || ''));
}

function normalizeMatchPhrase(str) {
  return String(str || '').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function shouldStripSpoilerImageQuery({ text, imageQuery, requiresImage, answerText }) {
  if (!imageQuery || requiresImage) return false;
  const normAns = normalizeMatchPhrase(answerText);
  const normQuery = normalizeMatchPhrase(imageQuery);
  const normText = normalizeMatchPhrase(text);
  if (!normAns || normAns.length < 3) return false;
  const queryRevealsAnswer = normQuery === normAns || normQuery.includes(normAns) || normAns.includes(normQuery);
  const textMentionsAnswer = normText.includes(normAns);
  return queryRevealsAnswer && !textMentionsAnswer;
}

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
    if (isMetaLayoutReferenceLeak(text)) return;

    const rawType = String(q.type || '').trim().toLowerCase();
    let type = VALID_TYPES.includes(rawType) ? rawType : 'classic';
    if (!VALID_TYPES.includes(rawType)) {
      if (Array.isArray(q.pairs) && q.pairs.length >= 2) type = 'match';
      else if (q.min !== undefined && q.max !== undefined) type = 'slider';
      else if (Array.isArray(q.options) && q.options.length >= 2) type = 'classic';
      else if (q.correctAnswerText ?? q.correct_answer ?? q.answer) type = 'short_answer';
    }

    const timeLimit = Math.max(5, Math.round(Number(q.timeLimit ?? q.time_limit ?? defaultTimeLimit)) || 20);
    const rawImageMode = String(q.imageMode ?? q.image_mode ?? '').trim().toLowerCase();
    const rawImageQuery = includeImages
      ? (String(q.imageQuery ?? q.image_query ?? '').trim().slice(0, 80) || null)
      : null;
    const requiresImage = rawImageMode === 'identify' || IDENTIFY_VISUAL_RE.test(text);
    // Drop visually-dependent questions immediately if images are disabled or no query was provided
    if (requiresImage && (!includeImages || !rawImageQuery)) return;
    let imageQuery = rawImageQuery;

    if (type === 'classic') {
      const opts = Array.isArray(q.options)
        ? q.options.map((o) => String(o || '').trim().slice(0, 80)).filter(Boolean)
        : [];
      if (opts.length < 2) return;
      const correctAnswer = resolveClassicCorrectIndex(q, opts);
      if (shouldStripSpoilerImageQuery({ text, imageQuery, requiresImage, answerText: opts[correctAnswer] })) {
        imageQuery = null;
      }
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
        ...(includeImages && imageQuery ? { imageQuery } : {}),
        ...(includeImages && requiresImage ? { _requiresImage: true } : {})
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
      if (shouldStripSpoilerImageQuery({ text, imageQuery, requiresImage, answerText: ans })) {
        imageQuery = null;
      }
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
        ...(includeImages && imageQuery ? { imageQuery } : {}),
        ...(includeImages && requiresImage ? { _requiresImage: true } : {})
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
        ...(includeImages && imageQuery ? { imageQuery } : {}),
        ...(includeImages && requiresImage ? { _requiresImage: true } : {})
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
        ...(includeImages && imageQuery ? { imageQuery } : {}),
        ...(includeImages && requiresImage ? { _requiresImage: true } : {})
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
    ? ', "imageMode": "identify" | "context" | null, "imageQuery": "2-4 word specific English noun or null"'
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
    ? `\nImage fields rule (Two-Mode Visual Synergy — applies to ANY topic):
Choose one of three clean modes per question:
1. "imageMode": "identify" — Best for classic or short_answer on recognizable real-world visual subjects (animals, landmarks, flags, organs, instruments, vehicles, hardware, food, plants, artwork, sports). The question asks players to identify or inspect the photo (e.g., "Which wild animal is pictured here?"). Set "imageQuery" to that exact pictured subject, adding a category noun when ambiguous (e.g., "Jaguar animal", "Mole mammal", "Seal animal", "Ram sheep", "Harpy eagle" — never bare "Jaguar" or "Ram").
2. "imageMode": "context" — For self-contained fact questions where the question text ALREADY names the visual subject (e.g., "What is the primary diet of a giant panda?" -> "imageQuery": "Giant panda"). "imageQuery" MUST show the subject named in the question stem — NEVER show a photo of the hidden answer!
3. "imageMode": null and "imageQuery": null — Mandatory for multi-item "match" questions (unless all pairs describe one single named object), private classroom/team names, math, grammar, code, or abstract concepts.
NEVER output generic filler or chart words ("animal grid", "neighbor grid", "wildlife collage", "office meeting", "students studying", "question mark"). Do NOT output URLs. Returning null is ALWAYS better than an unrelated photo.`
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

  const difficultyKey = DIFFICULTY_RUBRICS[difficulty] ? difficulty : 'mixed';
  const promptParts = [];
  if (hasAnyRef) {
    promptParts.push(
      `Generate EXACTLY ${count} accurate, 100% SELF-CONTAINED quiz questions grounded in the provided lecture document(s) and/or photo(s).`,
      `CRITICAL LIVE-GAME RULE: Players on their phones NEVER SEE the host's uploaded document, slide, or reference photo. Every question MUST make complete sense on its own without looking at the uploaded file.`,
      `STRICTLY FORBIDDEN META-LAYOUT QUESTIONS: NEVER ask about spatial positions, grid neighbors, rows/columns, corner locations, slide/page numbers, or counts of items shown on a chart/image (e.g., NEVER write "near the bottom right", "neighbor in the grid", "how many animals in the bottom row", "on slide 4", or "in the uploaded list").`,
      `SMART ADAPTATION BY REFERENCE TYPE:`,
      `- If the reference is a visual chart, vocabulary poster, item/species collection, diagram, or topic list (e.g., an animal chart, flag sheet, anatomy chart): use the specific items shown as the subject curriculum and test real-world facts, traits, classifications, comparisons, quantitative estimates, and (when images are enabled) visual photo identification of those specific items.`,
      `- If the reference is lecture slides, notes, textbook pages, or project/team docs: test the actual concepts, definitions, formulas, mechanisms, or responsibilities taught in the material, embedding full context directly in the question stem. Carefully check visual layout, columns, cards, and headers so names, roles, and facts are never mismatched across columns.`
    );
    if (topic) {
      promptParts.push(`Extra focus / instructions from host: "${topic}".`);
    }
  } else {
    promptParts.push(`Generate EXACTLY ${count} fun, factually accurate trivia questions about: "${topic}".`);
  }

  promptParts.push(
    `Your JSON "questions" array MUST contain EXACTLY ${count} distinct, valid question objects. Mix evenly across these allowed types: ${chosenTypes.join(', ')}.`,
    `Difficulty calibration — ${DIFFICULTY_RUBRICS[difficultyKey]}`,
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
  let totalImagesAttached = 0;
  const sharedUsedUrls = new Set();

  const enrichAndFilterBatch = async (rawQuestions) => {
    const list = Array.isArray(rawQuestions) ? rawQuestions : [];
    if (includeImages) {
      const enriched = await enrichQuestionsWithImages(list, sharedUsedUrls);
      const clean = [];
      let keptWithImages = 0;
      for (const q of enriched.questions) {
        if (q._requiresImage && !q.imageUrl) {
          continue;
        }
        delete q._requiresImage;
        if (q.imageUrl) keptWithImages += 1;
        clean.push(q);
      }
      return { questions: clean, imagesAttached: keptWithImages };
    }
    const clean = list.map((q) => {
      if (q) {
        delete q.imageQuery;
        delete q._requiresImage;
      }
      return q;
    });
    return { questions: clean, imagesAttached: 0 };
  };

  // Single quota-friendly buffered call absorbs any filtered meta-layout, duplicate, or missing-identify-image items
  const initialBuffer = includeImages ? 3 : (safeCount >= 10 ? 2 : 1);
  const initialAsk = Math.min(MAX_AI_QUESTIONS + 3, safeCount + initialBuffer);

  const firstAttempt = await runSingleGeneration({ ...baseArgs, count: initialAsk });
  if (firstAttempt) {
    packName = firstAttempt.packName;
    providerUsed = firstAttempt.providerUsed;
    const processed = await enrichAndFilterBatch(firstAttempt.questions);
    finalQuestions = mergeUniqueQuestions([], processed.questions, safeCount);
    totalImagesAttached = finalQuestions.filter((q) => Boolean(q.imageUrl)).length;
  } else if (safeCount > 15) {
    // Automatic 2-batch fallback for large 16-30 question requests if single shot failed
    const firstHalf = Math.ceil(safeCount / 2);
    const secondHalf = safeCount - firstHalf;
    const batch1 = await runSingleGeneration({ ...baseArgs, count: firstHalf + (includeImages ? 2 : 0) });
    if (batch1) {
      packName = batch1.packName;
      providerUsed = `${batch1.providerUsed} (2-batch)`;
      const processed1 = await enrichAndFilterBatch(batch1.questions);
      finalQuestions = mergeUniqueQuestions([], processed1.questions, safeCount);
      const batch2 = await runSingleGeneration({
        ...baseArgs,
        count: secondHalf + (includeImages ? 2 : 1),
        excludeTexts: finalQuestions.map((q) => q.text)
      });
      if (batch2) {
        const processed2 = await enrichAndFilterBatch(batch2.questions);
        finalQuestions = mergeUniqueQuestions(finalQuestions, processed2.questions, safeCount);
      }
      totalImagesAttached = finalQuestions.filter((q) => Boolean(q.imageUrl)).length;
    }
  }

  // Exact-count top-up loop (works for ANY count 1-30) until finalQuestions.length === safeCount
  let topUpAttempts = 0;
  while (finalQuestions.length > 0 && finalQuestions.length < safeCount && topUpAttempts < 3) {
    topUpAttempts += 1;
    const needed = safeCount - finalQuestions.length;
    const askCount = Math.min(18, needed + (includeImages ? 3 : 2));
    const topUp = await runSingleGeneration({
      ...baseArgs,
      count: askCount,
      excludeTexts: finalQuestions.map((q) => q.text)
    });
    if (!topUp) break;
    if (!packName && topUp.packName) packName = topUp.packName;
    const processedTopUp = await enrichAndFilterBatch(topUp.questions);
    const beforeLen = finalQuestions.length;
    finalQuestions = mergeUniqueQuestions(finalQuestions, processedTopUp.questions, safeCount);
    totalImagesAttached = finalQuestions.filter((q) => Boolean(q.imageUrl)).length;
    if (finalQuestions.length === beforeLen) break;
  }

  if (finalQuestions.length > 0) {
    finalQuestions = finalQuestions.slice(0, safeCount);
    totalImagesAttached = finalQuestions.filter((q) => Boolean(q.imageUrl)).length;

    return {
      packName,
      questions: finalQuestions,
      providerUsed,
      imagesAttached: totalImagesAttached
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
  parseAiJsonWithSalvage,
  isMetaLayoutReferenceLeak,
  shouldStripSpoilerImageQuery,
  buildQuizPrompts
};
