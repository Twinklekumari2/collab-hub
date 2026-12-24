import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../errors';
import { logger } from '../logger';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: 'not_found',
    message: `Route ${req.method} ${req.path} not found`,
  });
};

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      error: 'validation_error',
      message: 'Invalid request data',
      details: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
    return;
  }

  if (error instanceof AppError) {
    res.status(error.status).json({
      error: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
    return;
  }

  // Malformed JSON body
  if (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error as { type?: unknown }).type === 'entity.parse.failed'
  ) {
    res.status(400).json({
      error: 'invalid_json',
      message: 'Request body is not valid JSON',
    });
    return;
  }

  // Oversized request body
  if (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error as { type?: unknown }).type === 'entity.too.large'
  ) {
    res.status(413).json({
      error: 'payload_too_large',
      message: 'Request body exceeds the maximum allowed size',
    });
    return;
  }

  // Postgres unique_violation (race-condition safety net)
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  ) {
    res.status(409).json({
      error: 'conflict',
      message: 'Resource already exists',
    });
    return;
  }

  logger.error({ error }, 'Unhandled error');
  res.status(500).json({
    error: 'internal_error',
    message: 'Internal server error',
  });
};
