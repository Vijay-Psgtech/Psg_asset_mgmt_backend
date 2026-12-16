import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createRequire } from 'node:module';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

const require = createRequire(import.meta.url);
const logger = require('../utils/logger');
const { errorHandler } = require('../middleware/errorHandler');

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('error handler', () => {
  it.each([
    ['Mongoose validation errors', Object.assign(new Error('Invalid asset'), { name: 'ValidationError' })],
    ['Mongoose cast errors', new mongoose.Error.CastError('ObjectId', 'bad-id', '_id')],
  ])('maps %s to 400 responses', (label, error) => {
    const res = response();

    errorHandler(error, { method: 'POST', path: '/api/assets' }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: error.name,
      message: error.message,
    }));
  });

  it('maps duplicate-key error code 11000 to a conflict response', () => {
    const error = Object.assign(new Error('Duplicate asset tag'), { code: 11000 });
    const res = response();

    errorHandler(error, { method: 'POST', path: '/api/assets' }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error: 'Error',
      message: 'Duplicate asset tag',
    });
  });

  it.each([
    ['malformed JWT', new jwt.JsonWebTokenError('jwt malformed')],
    ['expired JWT', new jwt.TokenExpiredError('jwt expired', new Date())],
  ])('does not expose raw %s errors from the error handler', (_label, error) => {
    const res = response();
    const logError = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      errorHandler(error, { method: 'GET', path: '/api/assets' }, res, jest.fn());
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
    }

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: error.name,
      message: 'Something went wrong',
    });
    expect(logError).toHaveBeenCalledWith('http_request_failed', expect.objectContaining({
      errorName: error.name,
    }));
  });
});
