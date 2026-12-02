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
    // Replace Wingdings/Symbol private-use bullet glyphs (, , etc.) with clean bullets
    .replace(/[\uf000-\uf8ff]/g, '•')
    .replace(/\uFFFD/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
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
      for (const sf of slideFiles) {
        const xml = await zip.files[sf].async('text');
        const slideNum = sf.match(/\d+/)[0];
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
      }

      const text = cleanExtractedSymbols(parts.join('\n'));
      return {
        text,
        confidence: text.length > 0 ? 96 : 50,
        status: text.length > 0 ? 'Ready' : 'Needs Review',
        pages: slideFiles.length || 1,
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
      return {
        text,
        confidence: 95,
        status: text.length > 0 ? 'Ready' : 'Needs Review',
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
        await parser.destroy().catch(() => {});
      }

      if (rawText.length === 0) {
        // Scanned PDF with no digital text layer -> Needs review or alternate OCR
        return {
          text: '',
          confidence: 20,
          status: 'Needs Review',
          pages: numPages,
        };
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

  static async _extractImage(filePath) {
    // 1. Try Gemini Multimodal Vision first for high-accuracy extraction (CNIC, Prescriptions, Passports)
    if (process.env.GEMINI_API_KEY) {
      try {
        const { GoogleGenerativeAI } = require('@google/generative-ai');
        const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const model = genAI.getGenerativeModel({ model: 'gemini-3.5-flash-lite' });
        const imgBuffer = fs.readFileSync(filePath);
        const ext = path.extname(filePath).toLowerCase();
        let mime = 'image/jpeg';
        if (ext === '.png') mime = 'image/png';
        else if (ext === '.webp') mime = 'image/webp';

        const prompt = 'Extract all visible text and details from this image cleanly and accurately (ID cards, certificates, prescriptions, bills, tickets, forms, receipts, etc.: transcribe all names, dates, numbers, and labels). If it is a diagram, chart, photo, or UI screenshot, also include a concise description of what is shown along with every visible heading, label, and number. Output only the clean extracted content without conversational remarks.';

        const result = await model.generateContent([
          prompt,
          {
            inlineData: {
              data: imgBuffer.toString('base64'),
              mimeType: mime,
            },
          },
        ]);

        const text = result.response.text().trim();
        if (text && text.length > 5) {
          return {
            text,
            confidence: 98,
            status: 'Ready',
          };
        }
      } catch (geminiErr) {
        console.warn('[OcrService] Gemini Vision failed, falling back to Tesseract:', geminiErr.message);
      }
    }

    // 2. Fallback: Local Tesseract OCR
    let worker;
    try {
      worker = await createWorker('eng');
      const ret = await worker.recognize(filePath);
      await worker.terminate();

      const text = (ret.data.text || '').trim();
      const confidence = Math.round(ret.data.confidence || 0);

      // UC05 Step 4.b: If confidence is low or text is sparse, mark Needs Review
      const status = confidence >= 60 && text.length > 5 ? 'Ready' : 'Needs Review';

      return {
        text,
        confidence,
        status,
      };
    } catch (err) {
      if (worker) {
        try {
          await worker.terminate();
        } catch (_) {}
      }
      return {
        text: '',
        confidence: 0,
        status: 'Failed',
        error: err.message,
      };
    }
  }
}

module.exports = OcrService;

