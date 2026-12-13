import { z } from 'zod';
import { createSchemaValidationPipe } from './schema-validation.js';

describe('createSchemaValidationPipe', () => {
  it('should convert schema issues to detailed API errors', async () => {
    const schema = z.object({
      email: z.email('Invalid email'),
      password: z.string().min(8, 'Password is too short'),
    });
    const pipe = createSchemaValidationPipe();

    await expect(
      pipe.transform(
        { email: 'invalid', password: 'short' },
        { type: 'body', schema },
      ),
    ).rejects.toMatchObject({
      code: 400,
      message: 'Validation Error',
      errors: [
        {
          code: 'VALIDATION_ERROR',
          field: 'email',
          message: 'Invalid email',
        },
        {
          code: 'VALIDATION_ERROR',
          field: 'password',
          message: 'Password is too short',
        },
      ],
    });
  });
});
