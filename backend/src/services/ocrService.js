// OCR & Text Extraction Service using pdf-parse, tesseract.js & mammoth
const fs = require('fs');
const path = require('path');
const pdfParse = require('pdf-parse');
const { createWorker } = require('tesseract.js');
let mammoth = null;
try {
  mammoth = require('mammoth');
} catch (_) {}
let JSZip = null;
try {
  JSZip = require('jszip');
} catch (_) {}

function cleanExtractedSymbols(text) {
  return String(text || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:lt|gt|amp|quot|apos);/gi, ' ')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, ' ')
    // Replace Wingdings/Symbol private-use bullet glyphs (, , etc.) with clean bullets
    .replace(/[\uf000-\uf8ff]/g, '•')
    .replace(/\uFFFD/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function structuredPage(index, title, text, blocks) {
  const safeText = cleanExtractedSymbols(text);
  return { index, title: cleanExtractedSymbols(title || `Page ${index}`), text: safeText, blocks: blocks || safeText.split(/\n+/).filter(Boolean).map((line) => ({ type: 'paragraph', text: line })) };
}

class OcrService {
  /**
   * Extract text and confidence from a file (PDF, Image, DOCX, or Text)
   * @param {string} filePath Absolute or relative path to the file
   * @param {string} mimeType File MIME type
   * @returns {Promise<{text: string, confidence: number, status: string}>}
   */
  static async extractText(filePath, mimeType) {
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

      if (mimeType === 'application/pdf' || ext === '.pdf') {
        return await this._extractPdf(filePath);
      } else if (mimeType.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.tiff'].includes(ext)) {
        return await this._extractImage(filePath);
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
            confidence: 50,
            status: 'Ready',
          };
        }
      }
    } catch (err) {
      console.error('[OcrService Error]', err.message);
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
      const result = await mammoth.extractRawText({ path: filePath });
      const text = cleanExtractedSymbols(result.value || '');
      const blocks = (result.value || '').split(/\n+/).map((line) => cleanExtractedSymbols(line)).filter(Boolean).map((line) => ({ type: /^.{1,80}$/.test(line) ? 'paragraph' : 'paragraph', text: line }));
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

  static async _extractPdf(filePath) {
    try {
      const dataBuffer = fs.readFileSync(filePath);
      let rawText = '';
      let numPages = 1;
      let pageTexts = [];

      if (typeof pdfParse === 'function') {
        const pdfData = await pdfParse(dataBuffer);
        rawText = (pdfData.text || '').trim();
        numPages = pdfData.numpages || 1;
      } else if (pdfParse && pdfParse.PDFParse) {
        const parser = new pdfParse.PDFParse({ data: dataBuffer });
        const res = await parser.getText();
        // V2 getText() embeds page markers like "-- 1 of 3 --"; strip them
        rawText = (res.text || '')
          .replace(/\n*--\s*\d+\s+of\s+\d+\s*--\n*/g, '\n')
          .trim();
        numPages = (res.pages && res.pages.length) || 1;
        pageTexts = (res.pages || []).map((page) => cleanExtractedSymbols(page.text || ''));
        await parser.destroy().catch(() => {});
      }

      if (rawText.length === 0) {
        return await this._ocrScannedPdf(filePath, numPages);
      }

      // Compute an estimate of text readability
      rawText = cleanExtractedSymbols(rawText);
      const words = rawText.split(/\s+/).filter(Boolean);
      const confidence = words.length > 10 ? 95 : 65;

      return {
        text: rawText,
        confidence,
        status: confidence >= 70 ? 'Ready' : 'Needs Review',
        pages: numPages,
        structuredPages: pageTexts.length
          ? pageTexts.map((part, i) => structuredPage(i + 1, `Page ${i + 1}`, part))
          : rawText.split(/\f/).filter((s) => s.trim()).map((part, i) => structuredPage(i + 1, `Page ${i + 1}`, part)),
      };
    } catch (err) {
      return {
        text: '',
        confidence: 0,
        status: 'Failed',
        error: err.message,
      };
    }
  }

  static async _ocrScannedPdf(filePath, numPages) {
    let worker;
    const fs = require('fs');
    const os = require('os');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docsphere-pdf-ocr-'));
    try {
      const mupdf = await import('mupdf');
      const pdfDoc = mupdf.Document.openDocument(fs.readFileSync(filePath), 'application/pdf');
      const pageCount = Math.min(
        numPages,
        Math.max(1, Math.ceil((await pdfDoc.getPage(1)).getText().then((text) => text.length / 1500)))
      );
      const imageFiles = [];
      for (let i = 0; i < pageCount; i++) {
        const img = await mupdf.getPageImage(pdfDoc, i + 1, 300);
        const imgPath = path.join(tmpDir, `page-${i + 1}.png`);
        fs.writeFileSync(imgPath, img);
        imageFiles.push(imgPath);
      }
      await pdfDoc.close();
      worker = createWorker({
        logger: (m) => console.log('[Tesseract]', m),
        errorHandler: (err) => console.error('[Tesseract Error]', err),
      });
      await worker.load();
      await worker.loadLanguage('eng');
      await worker.initialize('eng');
      await worker.setParameters({
        tessedit_pageseg_mode: 1,
        classify_bln_numeric_mode: 1,
        tessedit_char_whitelist: '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.,-;:!?"\'()[]{}<>/\\|`~@#$%^&*+=_ ',
      });

      const results = [];
      for (const imgPath of imageFiles) {
        const { data: { text, confidence } } = await worker.recognize(imgPath);
        results.push({ text, confidence });
      }
      await worker.terminate();

      const combinedText = results.map((r) => r.text).join('\n');
      const structured = combinedText.split(/\f/).filter((s) => s.trim()).map((part, i) => structuredPage(i + 1, `Page ${i + 1}`, part));

      return {
        text: cleanExtractedSymbols(combinedText),
        confidence: 85,
        status: 'Ready',
        pages: numPages,
        structuredPages: structured,
      };
    } catch (e) {
      return {
        text: '',
        confidence: 0,
        status: 'Failed',
        error: e.message,
      };
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  static async _extractImage(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    let mime = '';
    if (ext === '.png') mime = 'image/png';
    else if (ext === '.webp') mime = 'image/webp';
    else if (ext === '.tiff' || ext === '.tif') mime = 'image/tiff';
    else mime = 'image/jpeg';

    let worker;
    try {
      worker = createWorker({
        logger: (m) => console.log('[Tesseract]', m),
        errorHandler: (err) => console.error('[Tesseract Error]', err),
      });
      await worker.load();
      await worker.loadLanguage('eng');
      await worker.initialize('eng');
      await worker.setParameters({
        tessedit_pageseg_mode: 1,
        classify_bln_numeric_mode: 1,
        tessedit_char_whitelist: '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.,-;:!?"\'()[]{}<>/\\|`~@#$%^&*+=_ ',
      });

      const { data: { text, confidence } } = await worker.recognize(filePath);
      return {
        text: cleanExtractedSymbols(text),
        confidence,
        status: 'Ready',
      };
    } catch (e) {
      return {
        text: '',
        confidence: 0,
        status: 'Failed',
        error: e.message,
      };
    } finally {
      if (worker) {
        await worker.terminate();
      }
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

