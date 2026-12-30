import { APIException } from './api.exception.js';

export enum RateLimitErrorCode {
  RATE_LIMIT_EXCEEDED = 'RATE_LIMIT_EXCEEDED',
}

export class RateLimitExceededException extends APIException {
  constructor(retryAfterSeconds: number) {
    super(429, 'Too many requests', [
      {
        code: RateLimitErrorCode.RATE_LIMIT_EXCEEDED,
        field: 'general',
        message: `Too many requests, please try again in ${retryAfterSeconds} seconds`,
      },
    ]);
  }
}
