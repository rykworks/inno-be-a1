import { StandardSchemaValidationPipe } from '@nestjs/common';
import { APIException } from '../common/exceptions/api.exception.js';

export const createSchemaValidationPipe = () =>
  new StandardSchemaValidationPipe({
    exceptionFactory: (issues) =>
      new APIException(
        400,
        'Validation Error',
        issues.map((issue) => ({
          code: 'VALIDATION_ERROR',
          field:
            issue.path
              ?.map((segment) =>
                typeof segment === 'object' ? segment.key : segment,
              )
              .join('.') ?? '',
          message: issue.message,
        })),
      ),
  });
