// Stage 2a: Deterministic MongoDB Metadata Query Service (no LLM guessing)
const Document = require('../../models/Document');

function formatDocCard(d, snippet = '') {
  return {
    label: d.name,
    state: computeDocState(d),
    document: {
      id: String(d._id),
      name: d.name,
      category: d.category || 'Other',
      type: d.type || 'Document',
      expiry: d.expiry ? new Date(d.expiry).toISOString() : null,
    },
    snippet: snippet || d.summary || '',
    page: 1,
  };
}

function computeDocState(d) {
  if (d.status === 'Needs Review') return 'needs_review';
  if (d.expiry) {
    const now = Date.now();
    const exp = new Date(d.expiry).getTime();
    if (exp < now) return 'expired';
    if (exp - now <= 30 * 24 * 60 * 60 * 1000) return 'expiring_soon';
  }
  return 'found';
}

async function runMetadataQuery(understanding, userId) {
  const includeOpenUrl = process.env.RAG_METADATA_OPENURL !== '0';
  const openUrlFor = (d) => (includeOpenUrl ? { openUrl: `/api/documents/${d._id}/file` } : {});
  const kind = understanding.metadata_kind || 'count';
  const lang = understanding.language || 'en';
  const category = (understanding.entities && understanding.entities.category) || '';
  const baseFilter = { userId, hidden: false, deleted: false };
  const now = new Date();
  const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  if (kind === 'expiring_soon') {
    const docs = await Document.find({
      ...baseFilter,
      expiry: { $gte: now, $lte: in30Days },
    })
      .sort({ expiry: 1 })
      .limit(20)
      .lean();

    const message =
      docs.length === 0
        ? lang === 'roman_ur'
          ? 'Agle 30 dino me aapka koi document expire nahi ho raha.'
          : 'None of your active documents are expiring within the next 30 days.'
        : lang === 'roman_ur'
          ? `Agle 30 dino me ${docs.length} document(s) expire ho rahe hain:`
          : `You have ${docs.length} document(s) expiring within the next 30 days:`;

    return {
      type: 'metadata',
      message,
      items: docs.map((d) =>
        formatDocCard(d, `Expires on ${new Date(d.expiry).toISOString().split('T')[0]}`)
      ),
      sources: docs.map((d) => ({
        docId: String(d._id),
        name: d.name,
        page: 1,
        quote: `Expiry: ${new Date(d.expiry).toISOString().split('T')[0]}`,
        ...openUrlFor(d),
      })),
    };
  }

  if (kind === 'expired') {
    const docs = await Document.find({
      ...baseFilter,
      expiry: { $lt: now },
    })
      .sort({ expiry: -1 })
      .limit(20)
      .lean();

    const message =
      docs.length === 0
        ? lang === 'roman_ur'
          ? 'Aapke active documents me koi bhi expired document nahi hai.'
          : 'You do not have any expired active documents.'
        : lang === 'roman_ur'
          ? `Aapke ${docs.length} document(s) expire ho chuke hain:`
          : `Found ${docs.length} expired document(s):`;

    return {
      type: 'metadata',
      message,
      items: docs.map((d) =>
        formatDocCard(d, `Expired on ${new Date(d.expiry).toISOString().split('T')[0]}`)
      ),
      sources: docs.map((d) => ({
        docId: String(d._id),
        name: d.name,
        page: 1,
        quote: `Expired: ${new Date(d.expiry).toISOString().split('T')[0]}`,
        ...openUrlFor(d),
      })),
    };
  }

  if (kind === 'list_by_category' && category) {
    const docs = await Document.find({ ...baseFilter, category })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();

    const message =
      docs.length === 0
        ? lang === 'roman_ur'
          ? `${category} category me koi document nahi mila.`
          : `No active documents found in the ${category} category.`
        : lang === 'roman_ur'
          ? `${category} category me ${docs.length} document(s) maujood hain:`
          : `Found ${docs.length} document(s) in ${category}:`;

    return {
      type: 'metadata',
      message,
      items: docs.map((d) => formatDocCard(d)),
      sources: docs.map((d) => ({
        docId: String(d._id),
        name: d.name,
        page: 1,
        quote: d.summary || d.type || d.name,
        ...openUrlFor(d),
      })),
    };
  }

  if (kind === 'recent_uploads') {
    const docs = await Document.find(baseFilter).sort({ createdAt: -1 }).limit(5).lean();
    const message =
      docs.length === 0
        ? lang === 'roman_ur'
          ? 'Abhi aapke library me koi document upload nahi hai.'
          : 'Your library does not have any uploaded documents yet.'
        : lang === 'roman_ur'
          ? `Yeh aapke aakhri ${docs.length} uploaded documents hain:`
          : `Here are your ${docs.length} most recently uploaded documents:`;

    return {
      type: 'metadata',
      message,
      items: docs.map((d) => formatDocCard(d)),
      sources: docs.map((d) => ({
        docId: String(d._id),
        name: d.name,
        page: 1,
        quote: d.summary || d.name,
        ...openUrlFor(d),
      })),
    };
  }

  if (kind === 'favourites') {
    const docs = await Document.find({ ...baseFilter, favorite: true })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    const message =
      docs.length === 0
        ? lang === 'roman_ur'
          ? 'Aapne abhi kisi document ko favourite mark nahi kiya.'
          : 'You have no documents marked as favourites.'
        : lang === 'roman_ur'
          ? `Aapke ${docs.length} favourite document(s):`
          : `You have ${docs.length} favourite document(s):`;
    return {
      type: 'metadata',
      message,
      items: docs.map((d) => formatDocCard(d)),
      sources: docs.map((d) => ({ docId: String(d._id), name: d.name, page: 1, quote: d.name, openUrl: `/api/documents/${d._id}/file` })),
    };
  }

  if (kind === 'needs_review') {
    const docs = await Document.find({ ...baseFilter, status: 'Needs Review' })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    const message =
      docs.length === 0
        ? lang === 'roman_ur'
          ? 'Koi document manual review ka muntazir nahi hai.'
          : 'No documents currently need manual OCR review.'
        : lang === 'roman_ur'
          ? `${docs.length} document(s) ko manual text review ki zaroorat hai:`
          : `${docs.length} document(s) need manual OCR review:`;
    return {
      type: 'metadata',
      message,
      items: docs.map((d) => formatDocCard(d)),
      sources: docs.map((d) => ({ docId: String(d._id), name: d.name, page: 1, quote: d.status, openUrl: `/api/documents/${d._id}/file` })),
    };
  }

  // Default: count (total + per category)
  const docs = await Document.find(baseFilter)
    .select('name category type status expiry summary createdAt')
    .sort({ createdAt: -1 })
    .lean();

  const counts = {};
  for (const d of docs) {
    const c = d.category || 'Other';
    counts[c] = (counts[c] || 0) + 1;
  }
  const breakdown = Object.entries(counts)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');

  const message =
    docs.length === 0
      ? lang === 'roman_ur'
        ? 'Aapki library me abhi 0 documents hain.'
        : 'You currently have 0 active documents in your library.'
      : lang === 'roman_ur'
        ? `Aapki library me kul ${docs.length} active documents hain (${breakdown}).`
        : `You have ${docs.length} active document(s) in your library (${breakdown}).`;

  return {
    type: 'metadata',
    message,
    items: docs.slice(0, 8).map((d) => formatDocCard(d)),
    sources: docs.slice(0, 5).map((d) => ({
      docId: String(d._id),
      name: d.name,
      page: 1,
      quote: `${d.category || 'Other'} · ${d.type || 'Document'}`,
      ...openUrlFor(d),
    })),
  };
}

module.exports = { runMetadataQuery, computeDocState, formatDocCard };
