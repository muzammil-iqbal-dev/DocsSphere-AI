// OCR & Text Extraction Service using pdf-parse, tesseract.js & mammoth
const fs = require('fs');
const path = require('path');
const { Worker, parentPort, workerData } = require('worker_threads');
const { extractPages } = require('./scannedPages');
let mammoth = null;
try {
  mammoth = require('mammoth');
} catch (_) {}
let JSZip = null;
try {
  JSZip = require('jszip');
} catch (_) {}

function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = parseInt(code, 10);
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : _;
    })
    .replace(/&amp;/gi, '&');
}

function cleanExtractedSymbols(text) {
  const stripped = String(text || '')
    // Strip only genuine namespaced XML/Office tags and known HTML tags, never literal `<` / `>` in code/math.
    .replace(/<\/?(?:w|a|p|r|wp|pic|c|x|v|o|mc|m):[a-zA-Z0-9_.-]+(?:\s[^>]*)?\/?>/g, ' ')
    .replace(/<\/?(?:html|head|body|div|span|p|br|table|thead|tbody|tr|th|td|ul|ol|li|h[1-6]|strong|em|b|i|u|code|pre|a|img|script|style)\b[^>]*\/?>/gi, ' ');
  return decodeHtmlEntities(stripped)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, ' ')
    // Replace Wingdings/Symbol private-use bullet glyphs with clean bullets
    .replace(/[\uf000-\uf8ff]/g, '•')
    .replace(/\uFFFD/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function structuredPage(index, title, text, blocks, meta = {}) {
  const safeText = cleanExtractedSymbols(text);
  return {
    index,
    title: cleanExtractedSymbols(title || `Page ${index}`),
    text: safeText,
    blocks: blocks || safeText.split(/\n+/).filter(Boolean).map((line) => ({ type: 'paragraph', text: line })),
    ...(meta && Object.keys(meta).length ? {
      quality: meta.quality || null,
      sourceQuality: meta.sourceQuality || 'text_clean',
      ocrLowQuality: meta.ocrLowQuality === true,
      isOcr: meta.isOcr === true,
      flags: Array.isArray(meta.flags) ? meta.flags : [],
    } : {}),
  };
}

class OcrService {
  /**
   * Extract text and confidence from a file (PDF, Image, DOCX, or Text)
   * @param {string} filePath Absolute or relative path to the file
   * @param {string} mimeType File MIME type
   * @returns {Promise<{text: string, confidence: number, status: string}>}
   */
  static async extractText(filePath, mimeType, { onProgress = () => {}, signal } = {}) {
    const worker = new Worker(__filename, {
      workerData: { filePath, mimeType }, stdout: true, stderr: true,
    });
    worker.stdout.resume();
    worker.stderr.resume();
    let timer, deadline;
    try {
      return await new Promise((resolve, reject) => {
        const fail = () => reject(new Error('Extraction failed'));
        const timeout = () => resolve({ status: 'Failed', error: 'Text extraction timed out.', confidence: 0, text: '' });
        const reset = () => {
          clearTimeout(timer);
          timer = setTimeout(timeout, 30000);
        };
        reset();
        deadline = setTimeout(timeout, 240000);
        if (signal?.aborted) return fail();
        signal?.addEventListener('abort', fail, { once: true });
        worker.on('error', fail);
        worker.once('exit', fail);
        worker.on('message', (message) => {
          // Node watch mode can send unrelated messages over the worker port.
          const { progress, result } = message ?? {};
          if (progress) {
            reset();
            onProgress(progress);
          } else if (typeof result?.status === 'string') {
            resolve(result);
          }
        });
      });
    } catch {
      return { status: 'Failed', error: 'Could not extract text from the original.', text: '', confidence: 0 };
    } finally {
      clearTimeout(timer);
      clearTimeout(deadline);
      await worker.terminate();
    }
  }

  static async _read(filePath, mimeType = '') {
    try {
      if (!fs.existsSync(filePath)) {
        return {
          text: '',
          confidence: 0,
          status: 'Failed',
          error: 'File does not exist on disk.',
        };
      }

      const ext = path.extname(filePath).toLowerCase();

      const pdf = mimeType === 'application/pdf' || ext === '.pdf';
      if (pdf || mimeType.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.tiff'].includes(ext)) {
        return await extractPages(filePath, pdf, progress => parentPort.postMessage({ progress }), cleanExtractedSymbols, structuredPage);
      } else if (ext === '.docx' && mammoth) {
        return await this._extractDocx(filePath);
      } else if (ext === '.pptx' && JSZip) {
        return await this._extractPptx(filePath);
      } else if (ext === '.xlsx' && JSZip) {
        return await this._extractXlsx(filePath);
      } else {
        // Plain text, drawio, xml or code formats
        try {
          const content = fs.readFileSync(filePath, 'utf8');
          // Sanitize binary residues and strip non-printable characters
          let cleanText = content.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFFFD]/g, ' ');
          // Strip XML/HTML tags for diagram files like drawio
          if (ext === '.drawio' || ext === '.xml') {
            cleanText = cleanText.replace(/<[^>]+>/g, ' ');
          }
          cleanText = cleanExtractedSymbols(cleanText.replace(/\s+/g, ' '));
          return {
            text: cleanText,
            confidence: 100,
            status: cleanText.length > 0 ? 'Ready' : 'Needs Review',
          };
        } catch (_) {
          return {
            text: '',
            confidence: 0,
            status: 'Failed',
          };
        }
      }
    } catch (err) {
      return {
        text: '',
        confidence: 0,
        status: 'Failed',
        error: err.message,
      };
    }
  }

  static async _extractPptx(filePath) {
    try {
      const buf = fs.readFileSync(filePath);
      const zip = await JSZip.loadAsync(buf);
      const slideFiles = Object.keys(zip.files)
        .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
        .sort((a, b) => {
          const na = parseInt(a.match(/slide(\d+)/i)[1], 10);
          const nb = parseInt(b.match(/slide(\d+)/i)[1], 10);
          return na - nb;
        });

      const parts = [];
      const pages = [];
      for (const sf of slideFiles) {
        const xml = await zip.files[sf].async('text');
        const slideNum = sf.match(/\d+/)[0];
        const shapes = Array.from(xml.matchAll(/<p:sp[ >][\s\S]*?<\/p:sp>/g)).map((m) => m[0]);
        const blocks = [];
        for (const shape of shapes) {
          const lines = Array.from(shape.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)).map((para) => Array.from(para[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) => m[1]).join(''));
          for (const line of lines.filter((v) => v.trim())) blocks.push({ type: blocks.length === 0 ? 'heading' : 'paragraph', text: cleanExtractedSymbols(line) });
        }
        for (const table of Array.from(xml.matchAll(/<a:tbl\b[\s\S]*?<\/a:tbl>/g)).map((m) => m[0])) {
          const rows = Array.from(table.matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)).map((row) => Array.from(row[1].matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g)).map((cell) => Array.from(cell[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) => cleanExtractedSymbols(m[1])).join(' ')));
          if (rows.length) blocks.push({ type: 'table', text: rows.map((r) => r.join(' | ')).join('\n'), rows });
        }
        const runs = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
          .map((m) =>
            m[1]
              .replace(/&amp;/g, '&')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&quot;/g, '"')
              .replace(/&apos;/g, "'")
          )
          .filter((t) => t.trim().length > 0);
        if (runs.length > 0) {
          parts.push(`Slide ${slideNum}: ${runs.join(' ')}`);
        }
        pages.push(structuredPage(Number(slideNum), `Slide ${slideNum}`, blocks.map((b) => b.type === 'table' ? b.rows.map((r) => r.join(' | ')).join('\n') : b.text).join('\n'), blocks));
      }

      const text = cleanExtractedSymbols(parts.join('\n'));
      return {
        text,
        confidence: text.length > 0 ? 96 : 50,
        status: text.length > 0 ? 'Ready' : 'Needs Review',
        pages: slideFiles.length || 1,
        structuredPages: pages,
      };
    } catch (e) {
      return {
        text: '',
        confidence: 0,
        status: 'Failed',
        error: e.message,
      };
    }
  }

  static async _extractDocx(filePath) {
    try {
      let blocks = [];
      let text = '';
      if (typeof mammoth.convertToHtml === 'function') {
        try {
          const htmlRes = await mammoth.convertToHtml({ path: filePath });
          const html = String(htmlRes.value || '');
          const parsedBlocks = [];
          const textLines = [];
          // Parse top-level tables, headings, list items, and paragraphs in document order
          const tokenRx = /<(table)\b[^>]*>([\s\S]*?)<\/\1>|<(h[1-6])\b[^>]*>([\s\S]*?)<\/\3>|<(li)\b[^>]*>([\s\S]*?)<\/\5>|<(p|pre|blockquote)\b[^>]*>([\s\S]*?)<\/\7>/gi;
          let m;
          while ((m = tokenRx.exec(html)) !== null) {
            if (m[1]) {
              const rows = Array.from(m[2].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)).map((tr) =>
                Array.from(tr[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)).map((cell) =>
                  cleanExtractedSymbols(cell[1].replace(/<br\s*\/?>/gi, ' '))
                )
              ).filter((r) => r.some(Boolean));
              if (rows.length) {
                const tableText = rows.map((r) => r.join(' | ')).join('\n');
                parsedBlocks.push({ type: 'table', text: tableText, rows });
                textLines.push(tableText);
              }
            } else if (m[3]) {
              const heading = cleanExtractedSymbols(m[4].replace(/<br\s*\/?>/gi, ' '));
              if (heading) {
                parsedBlocks.push({ type: 'heading', text: heading });
                textLines.push(heading);
              }
            } else if (m[5]) {
              const bullet = cleanExtractedSymbols(m[6].replace(/<br\s*\/?>/gi, ' '));
              if (bullet) {
                parsedBlocks.push({ type: 'bullet', text: bullet });
                textLines.push(`• ${bullet}`);
              }
            } else if (m[7]) {
              const para = cleanExtractedSymbols(m[8].replace(/<br\s*\/?>/gi, '\n'));
              if (para) {
                parsedBlocks.push({ type: 'paragraph', text: para });
                textLines.push(para);
              }
            }
          }
          if (textLines.length > 0) {
            blocks = parsedBlocks;
            text = textLines.join('\n');
          }
        } catch (_) {}
      }

      if (!text) {
        const result = await mammoth.extractRawText({ path: filePath });
        text = cleanExtractedSymbols(result.value || '');
        blocks = (result.value || '')
          .split(/\n+/)
          .map((line) => cleanExtractedSymbols(line))
          .filter(Boolean)
          .map((line) => ({ type: 'paragraph', text: line }));
      }

      return {
        text,
        confidence: 95,
        status: text.length > 0 ? 'Ready' : 'Needs Review',
        structuredPages: [structuredPage(1, 'Page 1', text, blocks)],
      };
    } catch (e) {
      return {
        text: '',
        confidence: 0,
        status: 'Failed',
        error: e.message,
      };
    }
  }

  static async _extractXlsx(filePath) {
    try {
      const buf = fs.readFileSync(filePath);
      const zip = await JSZip.loadAsync(buf);
      const sheetFiles = Object.keys(zip.files)
        .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
        .sort((a, b) => {
          const na = parseInt(a.match(/sheet(\d+)/i)[1], 10);
          const nb = parseInt(b.match(/sheet(\d+)/i)[1], 10);
          return na - nb;
        });

      const sheets = [];
      for (const sf of sheetFiles) {
        const xml = await zip.files[sf].async('text');
        const rows = Array.from(xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)).map((r) => {
          const cells = Array.from(r[1].matchAll(/<c[^>]*>([\s\S]*?)<\/c>/g)).map((c) => {
            const t = c[1].match(/<t[^>]*>([\s\S]*?)<\/t>/);
            return t ? cleanExtractedSymbols(t[1]) : '';
          });
          return cells;
        });
        sheets.push(rows);
      }

      const structuredPages = sheets.map((rows, i) => {
        const text = rows.map((r) => r.join(' ')).join('\n');
        return structuredPage(i + 1, `Sheet ${i + 1}`, text, rows);
      });

      return {
        text: structuredPages.map((p) => p.text).join('\n'),
        confidence: 90,
        status: 'Ready',
        pages: structuredPages.length,
        structuredPages,
      };
    } catch (e) {
      return {
        text: '',
        confidence: 0,
        status: 'Failed',
        error: e.message,
      };
    }
  }

  static cleanExtractedSymbols(text) {
    return cleanExtractedSymbols(text);
  }
}

module.exports = OcrService;


if (parentPort && workerData?.filePath) {
  OcrService._read(workerData.filePath, workerData.mimeType).then(result => {
    if (result.status === 'Failed') result.error = 'Could not extract text from the original.';
    parentPort.postMessage({ result });
  });
}
