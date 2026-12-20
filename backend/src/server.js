// DocSphereAI Backend Service
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const connectDB = require('./config/db');
const { assertJwtConfigured } = require('./config/jwt');

assertJwtConfigured();

const app = express();

// Middlewares
app.use(cors());
app.use(express.json());

// Routes
// UC01, UC02, UC03: Authentication
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));

// UC04, UC05, UC06, UC07: Document Processing
app.use('/api/documents', require('./routes/documentRoutes'));

// UC08, UC12, UC13: Smart Search & AI Assistant
app.use('/api/search', require('./routes/searchRoutes'));
app.use('/api/assistant', require('./routes/assistantRoutes'));
app.use('/api/issues', require('./routes/issueRoutes'));

// Multer error handling middleware
app.use((err, req, res, next) => {
  if (err.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        success: false,
        message: 'File size exceeds maximum allowed limit of 200MB.',
      });
    }
    return res.status(400).json({
      success: false,
      message: `Upload error: ${err.message}`,
    });
  }
  if (err.message && err.message.includes('Unsupported file type')) {
    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
  next(err);
});

// Health check endpoint
app.get('/api/health', async (req, res) => {
  let qdrantStatus = 'unavailable';
  try {
    const { QdrantVectorStoreProvider } = require('./providers/qdrantVectorStore');
    const qdrant = new QdrantVectorStoreProvider({ timeout: 5000 });
    await qdrant.ping();
    qdrantStatus = 'online';
  } catch (_err) {
    qdrantStatus = 'unavailable';
  }

  res.status(200).json({
    status: 'online',
    service: 'DocSphereAI Core API',
    vectorStore: {
      configured: process.env.RAG_VECTOR_STORE || 'atlas',
      qdrant: qdrantStatus,
    },
    timestamp: new Date().toISOString(),
  });
});

const PORT = process.env.PORT || 5000;

if (process.env.NODE_ENV !== 'test') {
  const { retryPendingIndexDocs } = require('./services/indexRetryService');
  let retryRunning = false;
  setInterval(async () => {
    if (retryRunning) return;
    retryRunning = true;
    try {
      await retryPendingIndexDocs();
    } catch (error) {
      console.error('[IndexRetry] Scheduled retry failed:', error.message);
    } finally {
      retryRunning = false;
    }
  }, 10 * 60 * 1000);
}

const startServer = async () => {
  await connectDB();
  const server = app.listen(PORT, () => {
    console.log(`[DocSphereAI Server] Running on http://localhost:${PORT}`);
    setImmediate(() => {
      const { getVectorStoreProvider } = require('./providers/vectorStoreProvider');
      const { startWorker } = require('./services/processingQueueService');
      getVectorStoreProvider().prewarmAllUsers();
      startWorker({ concurrency: 2, pollMs: 2000 });
    });
  });
  return server;
};

if (process.env.NODE_ENV !== 'test') {
  startServer();
}

module.exports = app;
