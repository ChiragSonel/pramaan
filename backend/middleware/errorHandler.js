import multer from 'multer';
import { AppError } from '../utils/errors.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      message: `Route not found: ${req.method} ${req.originalUrl}`,
      code: 'NOT_FOUND'
    }
  });
}

// Central error handler - never leak stack traces in responses
export function errorHandler(err, _req, res, _next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        error: {
          message: `File exceeds maximum allowed size of ${process.env.MAX_FILE_SIZE_MB || 10} MB`,
          code: 'FILE_TOO_LARGE'
        }
      });
    }
    return res.status(400).json({
      error: {
        message: err.message || 'File upload failed',
        code: 'UPLOAD_ERROR'
      }
    });
  }

  if (err instanceof AppError) {
    const payload = {
      error: {
        message: err.message,
        code: err.code
      }
    };
    if (err.details) {
      payload.error.details = err.details;
    }
    return res.status(err.statusCode).json(payload);
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: {
        message: 'Invalid JSON request body',
        code: 'INVALID_JSON'
      }
    });
  }

  console.error('[PRAMAAN Error]:', err?.message || err);
  return res.status(500).json({
    error: {
      message: 'An unexpected internal error occurred',
      code: 'INTERNAL_ERROR'
    }
  });
}
