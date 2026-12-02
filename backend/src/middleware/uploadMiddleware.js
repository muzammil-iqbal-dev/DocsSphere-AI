// Multer configuration for secure file uploads (UC04)
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Ensure uploads directory exists
const uploadDir = path.resolve(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, `doc-${uniqueSuffix}${ext}`);
  },
});

// File filter (PDF, Images: jpg, jpeg, png, webp, and text files)
const fileFilter = (req, file, cb) => {
  const allowedMime = [
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/tiff',
    'text/plain',
    'application/octet-stream',
  ];

  const ext = path.extname(file.originalname).toLowerCase();
  const allowedExt = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.tiff', '.txt', '.docx', '.pptx', '.xlsx'];

  if (allowedMime.includes(file.mimetype) || allowedExt.includes(ext)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        `Unsupported file type: ${file.mimetype} (${ext}). Allowed formats: PDF, PNG, JPG, WEBP, TXT.`
      ),
      false
    );
  }
};

// Generous 200 MB size limit to comfortably support large scans, high-res docs, and large folders
const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter,
});

module.exports = upload;

