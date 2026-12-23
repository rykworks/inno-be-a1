import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import {
  RESPONSE_MESSAGE_METADATA_KEY,
  ResponseMessageValue,
} from '../decorators/response-message.decorator.js';
import { ApiResponse } from '../dto/api-response.dto.js';
import { createResponse } from '../utils/create-response.util.js';

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<
  T,
  ApiResponse<T>
> {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiResponse<T>> {
    const response = context.switchToHttp().getResponse<Response>();

    return next.handle().pipe(
      map((data: T) => {
        const message = this.getResponseMessage(context, response.statusCode);

        return createResponse(
          'success',
          response.statusCode,
          message,
          (data ?? null) as T,
          null,
        );
      }),
    );
  }

  private getResponseMessage(
    context: ExecutionContext,
    statusCode: number,
  ): string {
    const message = this.reflector.getAllAndOverride<ResponseMessageValue>(
      RESPONSE_MESSAGE_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (typeof message === 'string') {
      return message;
    }

    return message?.[statusCode] ?? 'Request completed successfully';
  }
}
