import { PipeTransform } from '@nestjs/common';
import { ZodType } from 'zod';
import { APIException } from '../exceptions/api.exception.js';

export class ZodValidationPipe<T> implements PipeTransform {
  constructor(private schema: ZodType<T>) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value);

    if (!result.success) {
      const errors = result.error.issues.map((issue) => ({
        code: 'VALIDATION_ERROR',
        field: issue.path.join('.'),
        message: issue.message,
      }));

      throw new APIException(400, 'Validation Error', errors);
    }

    return result.data;
  }
}
