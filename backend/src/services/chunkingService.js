const ragConfig = require('../config/ragConfig');

class ChunkingService {
  static normalizeText(text) {
    if (!text) return '';
    return String(text).normalize('NFKC')
      .replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - (d.charCodeAt(0) >= 0x06F0 ? 0x06F0 : 0x0660)))
      .replace(/[\u0643\u06AA]/g, '\u06A9').replace(/[\u064A\u0649]/g, '\u06CC')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFFFD]/g, ' ')
      .replace(/[\t\u00A0 ]+/g, ' ').replace(/ *\n */g, '\n').trim();
  }

  static detectLanguage(text) {
    const chars = Array.from(text || '');
    const urdu = chars.filter((c) => /[\u0600-\u06FF]/u.test(c)).length;
    const total = chars.filter((c) => !/\s/u.test(c)).length;
    return total && urdu / total > 0.4 ? 'ur' : total && urdu / total > 0.1 ? 'mixed' : 'en';
  }

  static createChunks(doc, pages = null) {
    if (!String(doc.text || '').trim()) return [];
    const cfg = ragConfig.chunking;
    const target = Math.max(500, Number(cfg.chunkSizeChars) || 600);
    const maxChars = Math.max(target, Number(cfg.chunkSizeCharsLong) || 800);
    const overlap = Math.min(maxChars - 1, Math.max(50, Number(cfg.chunkOverlapChars) || 60));
    const sourcePages = pages?.length ? pages : [{ pageNo: 1, text: doc.text }];
    const chunks = [];
    let chunkIndex = 0;

    for (const page of sourcePages) {
      const text = String(page.text || '');
      if (!text.trim()) continue;
      // Preserve headings, table rows, and paragraph boundaries as block boundaries.
      const blocks = [];
      for (const match of text.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)) {
        if (!match[0]) break;
        const line = match[1];
        if (line.trim()) blocks.push({ text: line.trim(), start: match.index + line.indexOf(line.trim()) });
      }
      let group = [];
      const emit = () => {
        if (!group.length) return;
        const start = group[0].start;
        const end = group[group.length - 1].start + group[group.length - 1].text.length;
        const body = text.slice(start, end);
        chunks.push({
          userId: doc.userId, docId: doc._id, docVersion: doc.docVersion || 1,
          docName: doc.name, docType: doc.type || 'Document', category: doc.category || 'General',
          hidden: doc.hidden || false, deleted: doc.deleted || false, chunkIndex: chunkIndex++,
          pageNo: page.pageNo || 1, charStart: start, charEnd: end,
          textOriginal: body, textNormalized: this.normalizeText(body),
          contextHeader: `[Document: "${doc.name}" | Type: ${doc.type || 'Document'} | Category: ${doc.category || 'General'} | Page: ${page.pageNo || 1}]`,
          language: this.detectLanguage(body), ocrConfidence: doc.ocrConfidence || 100,
          keywords: Array.from(new Set((body.match(/[\p{L}\p{N}_-]{2,}/gu) || []).map((term) => term.toLocaleLowerCase()))).slice(0, 80), embeddingModel: doc.embeddingModel || ragConfig.embedding.model,
          embeddingDim: doc.embeddingDimension || ragConfig.embedding.dimension, embedding: [],
        });
        // Character overlap is represented in offsets and normalized content, without duplicate line truncation.
        const tailStart = Math.max(start, end - overlap);
        const tail = text.slice(tailStart, end);
        group = tail ? [{ text: tail, start: tailStart }] : [];
      };
      for (const block of blocks) {
        // Oversized paragraphs are split at sentence/whitespace boundaries.
        let pieces = [{ text: block.text, start: block.start }];
        if (block.text.length > maxChars) {
          pieces = [];
          const sentenceRx = /[^.!?۔؟]+[.!?۔؟]?\s*/gu;
          let match;
          const pieceLimit = Math.max(1, maxChars - overlap);
          while ((match = sentenceRx.exec(block.text)) !== null) {
            let part = match[0].trim();
            let offset = match.index + match[0].indexOf(part);
            while (part.length > pieceLimit) {
              let cut = part.lastIndexOf(' ', pieceLimit);
              if (cut < pieceLimit * 0.6) cut = pieceLimit;
              const head = part.slice(0, cut);
              const leading = head.length - head.trimStart().length;
              pieces.push({ text: head.trim(), start: block.start + offset + leading });
              offset += cut;
              part = part.slice(cut);
              const nextLeading = part.length - part.trimStart().length;
              part = part.trimStart();
              offset += nextLeading;
            }
            if (part) pieces.push({ text: part, start: block.start + offset });
          }
        }
        for (const piece of pieces) {
          const candidate = [...group, piece].map((b) => b.text).join('\n');
          const isOverlapOnly = group.length === 1 && group[0].text.length <= overlap;
          if (group.length && candidate.length > target && !(isOverlapOnly && candidate.length <= maxChars)) emit();
          if (piece.text.length > maxChars) {
            // Defensive whitespace split for punctuation-free text.
            let left = piece.text;
            let pos = piece.start;
            while (left.length > maxChars) {
              let cut = left.lastIndexOf(' ', maxChars);
              if (cut < 1) cut = maxChars;
              group.push({ text: left.slice(0, cut), start: pos }); emit();
              left = left.slice(cut).trimStart(); pos = piece.start + piece.text.length - left.length;
            }
            if (left) group.push({ text: left, start: pos });
          } else group.push(piece);
          if (group.map((b) => b.text).join('\n').length >= target) emit();
        }
      }
      emit();
    }
    return chunks;
  }

  static buildEmbeddingText(chunk, documentMetadata = {}) {
    const context = [`Document: ${chunk.docName || 'Document'}`, `Category: ${chunk.category || 'Other'}`, `Type: ${chunk.docType || 'Document'}`, `Page: ${chunk.pageNo || 1}`, chunk.subjectArea ? `Subject: ${chunk.subjectArea}` : '', Array.isArray(chunk.topics) && chunk.topics.length ? `Topics: ${chunk.topics.join(', ')}` : '', Array.isArray(chunk.concepts) && chunk.concepts.length ? `Concepts: ${chunk.concepts.join(', ')}` : ''].filter(Boolean).join(' | ');
    const summary = documentMetadata.summary || chunk.summary || '';
    const concepts = documentMetadata.concepts || chunk.concepts || [];
    return `${context}${summary ? ` | Summary: ${summary}` : ''}${concepts.length ? ` | Concepts: ${concepts.join(', ')}` : ''}\n${chunk.textOriginal || ''}`;
  }
}

module.exports = ChunkingService;
