# Real Document Samples for OCR Diagnosis (Phase 2.1)

Place **5–10 representative, anonymized documents** in this directory:

- At least **2 scanned / CamScanner PDFs**
- At least **1 Urdu-script document**
- At least **1 mixed-language (English + Urdu / Roman Urdu) document**
- Optional: a clean text-layer PDF or DOCX for baseline comparison

Supported formats: `.pdf`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.tiff`, `.docx`, `.txt`.

Do **not** include real personal identifiers; redact names, CNIC/passport numbers, account
numbers, and addresses before placing files here.

The OCR diagnostic script (`backend/scripts/diagnostics/ocrQuality.js`) will measure per page:
OCR confidence, alpha-character ratio, word count, dictionary hit ratio, Urdu-script
detection, and whether low-quality pages were excluded from chunking.

Run it with:

```bash
cd backend
node scripts/diagnostics/ocrQuality.js --dir testdata/real_samples --output ../docs/diagnostics/ocr_quality.json
```

If this directory is empty, the script still evaluates the golden dataset's text documents
(for pipeline sanity) and reports that scanned real samples are missing.
