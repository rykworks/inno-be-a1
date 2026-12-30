import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiErrorDetail } from '../dto/api-response.dto.js';
import { APIException } from '../exceptions/api.exception.js';
import { createResponse } from '../utils/create-response.util.js';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const code =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const message = this.getMessage(exception);
    const errors = this.getErrors(exception, code, message);
    const logData = {
      method: request.method,
      path: request.path,
      statusCode: code,
      errorCodes: [...new Set(errors.map((error) => error.code))],
    };

    if (code >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error('Request failed', logData);
    } else {
      this.logger.warn('Request rejected', logData);
    }

    const errorResponse = createResponse('error', code, message, null, errors);

    response.status(code).json(errorResponse);
  }

  private getMessage(exception: unknown): string {
    if (!(exception instanceof HttpException)) {
      return 'Internal server error';
    }

    const res = exception.getResponse();
    if (typeof res === 'string') {
      return res;
    }

    if (typeof res === 'object' && res !== null && 'message' in res) {
      const msg = (res as { message: string | string[] }).message;
      return Array.isArray(msg) ? msg.join(', ') : msg;
    }

    return exception.message;
  }
  private getErrors(
    exception: unknown,
    code: number,
    message: string,
  ): ApiErrorDetail[] {
    if (exception instanceof APIException && exception.errors.length > 0) {
      return exception.errors;
    }

    return [
      {
        code: code === 500 ? 'INTERNAL_SERVER_ERROR' : `HTTP_${code}`,
        field: 'general',
        message,
      },
    ];
  }
}
