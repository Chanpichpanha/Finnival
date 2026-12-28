const path = require('path');
const JSZip = require('jszip');

const MAX_REF_FILES = 3;
const MAX_REF_FILE_BYTES = 10 * 1024 * 1024;
const MAX_INLINE_PDF_BYTES = 8 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 14000;

const IMAGE_EXT_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

const TEXT_EXTS = new Set(['.txt', '.md', '.csv', '.json']);
const SUPPORTED_EXTS = new Set([
  '.pdf',
  '.docx',
  '.pptx',
  ...TEXT_EXTS,
  ...Object.keys(IMAGE_EXT_MIME)
]);

const SUPPORTED_MIME_PREFIXES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'text/'];
const SUPPORTED_EXACT_MIMES = new Set([
  'application/pdf',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'
]);

function getExtension(file) {
  return path.extname(String(file?.originalname || '')).toLowerCase();
}

function isSupportedReferenceFile(file) {
  if (!file) return false;
  const ext = getExtension(file);
  const mime = String(file.mimetype || '').toLowerCase();
  if (SUPPORTED_EXTS.has(ext)) return true;
  if (SUPPORTED_EXACT_MIMES.has(mime)) return true;
  if (SUPPORTED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) {
    // Only allow known image types or text/*
    if (mime.startsWith('image/')) return Object.values(IMAGE_EXT_MIME).includes(mime);
    return true;
  }
  return false;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function cleanExtractedText(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function xmlToPlainText(xml) {
  const withBreaks = String(xml || '')
    .replace(/<\/(?:w:p|a:p)>/gi, '\n')
    .replace(/<(?:w:br|a:br)\b[^>]*\/?>/gi, '\n')
    .replace(/<(?:w:tab|a:tab)\b[^>]*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  return cleanExtractedText(decodeXmlEntities(withBreaks));
}

async function extractDocxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Could not read content from that DOCX file.');
  }
  const xml = await docFile.async('string');
  return xmlToPlainText(xml);
}

async function extractPptxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = [];

  zip.forEach((relativePath, zipEntry) => {
    const match = relativePath.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
    if (match && !zipEntry.dir) {
      slideEntries.push({
        slideNum: parseInt(match[1], 10),
        entry: zipEntry
      });
    }
  });

  if (slideEntries.length === 0) {
    throw new Error('Could not find any slides inside that PPTX file.');
  }

  slideEntries.sort((a, b) => a.slideNum - b.slideNum);
  const slideTexts = [];
  for (const slide of slideEntries) {
    const xml = await slide.entry.async('string');
    const text = xmlToPlainText(xml);
    if (text) {
      slideTexts.push(`[Slide ${slide.slideNum}]\n${text}`);
    }
  }
  return cleanExtractedText(slideTexts.join('\n\n'));
}

async function extractPdfText(buffer) {
  const pdfParsePkg = require('pdf-parse');
  if (pdfParsePkg && typeof pdfParsePkg.PDFParse === 'function') {
    const parser = new pdfParsePkg.PDFParse({ data: buffer });
    try {
      const res = await parser.getText();
      return cleanExtractedText(res?.text || '');
    } finally {
      if (typeof parser.destroy === 'function') {
        await parser.destroy().catch(() => {});
      }
    }
  }
  if (typeof pdfParsePkg === 'function') {
    const res = await pdfParsePkg(buffer);
    return cleanExtractedText(res?.text || '');
  }
  throw new Error('PDF parser is unavailable on this server.');
}

function capReferenceText(text, maxChars = MAX_EXTRACTED_CHARS) {
  const cleaned = cleanExtractedText(text);
  if (cleaned.length <= maxChars) return cleaned;
  const headLen = Math.floor(maxChars * 0.72);
  const tailLen = Math.floor(maxChars * 0.28);
  return `${cleaned.slice(0, headLen).trim()}\n\n[... middle section truncated for length ...]\n\n${cleaned.slice(cleaned.length - tailLen).trim()}`;
}

function getSafeFileName(file) {
  return String(file?.originalname || 'attachment').replace(/[\r\n]/g, ' ').trim().slice(0, 100) || 'attachment';
}

async function processReferenceFiles(files, { preferVisualPdf = true } = {}) {
  const list = Array.isArray(files) ? files.slice(0, MAX_REF_FILES) : [];
  const textSections = [];
  const inlineParts = [];
  const names = [];
  let textDocCount = 0;
  let visualCount = 0;

  for (const file of list) {
    if (!file || !Buffer.isBuffer(file.buffer)) continue;
    const name = getSafeFileName(file);
    const ext = getExtension(file);
    const mime = String(file.mimetype || '').toLowerCase();
    names.push(name);

    const imageMime = IMAGE_EXT_MIME[ext] || (Object.values(IMAGE_EXT_MIME).includes(mime) ? mime : null);
    if (imageMime) {
      inlineParts.push({
        mimeType: imageMime,
        data: file.buffer.toString('base64'),
        name
      });
      visualCount += 1;
      continue;
    }

    if (TEXT_EXTS.has(ext) || mime.startsWith('text/') || mime === 'application/json') {
      const text = cleanExtractedText(file.buffer.toString('utf8'));
      if (!text) {
        throw new Error(`"${name}" appears to be empty.`);
      }
      textSections.push(`[File: ${name}]\n${text}`);
      textDocCount += 1;
      continue;
    }

    if (ext === '.docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const text = await extractDocxText(file.buffer);
      if (!text) {
        throw new Error(`Could not extract readable text from "${name}". Try a text-based DOCX or upload screenshots.`);
      }
      textSections.push(`[File: ${name}]\n${text}`);
      textDocCount += 1;
      continue;
    }

    if (ext === '.pptx' || mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') {
      const text = await extractPptxText(file.buffer);
      if (!text) {
        throw new Error(`Could not extract readable text from "${name}". If the slides are images, try uploading screenshots.`);
      }
      textSections.push(`[File: ${name}]\n${text}`);
      textDocCount += 1;
      continue;
    }

    if (ext === '.pdf' || mime === 'application/pdf') {
      // Visual PDF reading preserves multi-column layouts, cards, tables, and embedded diagrams (e.g. Canva slides)
      if (preferVisualPdf && file.buffer.length <= MAX_INLINE_PDF_BYTES) {
        inlineParts.push({
          mimeType: 'application/pdf',
          data: file.buffer.toString('base64'),
          name
        });
        visualCount += 1;
        continue;
      }

      let extracted = '';
      try {
        extracted = await extractPdfText(file.buffer);
      } catch (err) {
        extracted = '';
      }
      const nonWhitespaceLen = extracted.replace(/\s+/g, '').length;
      if (nonWhitespaceLen >= 120) {
        textSections.push(`[File: ${name}]\n${extracted}`);
        textDocCount += 1;
      } else {
        throw new Error('PDF appears scanned and exceeds 8MB — try uploading screenshots of key pages or a smaller PDF.');
      }
      continue;
    }

    throw new Error(`Unsupported file type: "${name}". Use PDF, DOCX, PPTX, TXT, MD, CSV, JSON, JPG, PNG, WEBP, or GIF.`);
  }

  return {
    extractedText: capReferenceText(textSections.join('\n\n')),
    inlineParts,
    summary: {
      fileCount: names.length,
      textDocCount,
      visualCount,
      names
    }
  };
}

module.exports = {
  MAX_REF_FILES,
  MAX_REF_FILE_BYTES,
  MAX_INLINE_PDF_BYTES,
  MAX_EXTRACTED_CHARS,
  isSupportedReferenceFile,
  extractDocxText,
  extractPptxText,
  extractPdfText,
  capReferenceText,
  processReferenceFiles
};
