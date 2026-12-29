import z from 'zod';
import {
  confirmRegistrationSchema,
  registerSchema,
  resendConfirmationSchema,
} from './register.dto.js';

describe('Auth Zod schemas', () => {
  describe('registerSchema', () => {
    it('normalizes and validates email', () => {
      const validUserData = {
        email: '   TeSt@ExaMple.com    ',
        password: 'Password1',
      };
      const result = registerSchema.safeParse(validUserData);

      expect(result.success).toBe(true);

      if (result.success) {
        expect(result.data?.email).toBe('test@example.com');
      }
    });

    it.for([
      { reason: 'shorter than 8 charactes', password: 'Pass1' },
      { reason: 'longer than 128 characters', password: `${'a'.repeat(128)}1` },
      { reason: 'missing digits', password: 'onlyletters' },
      { reason: 'missing letters', password: '12345678' },
    ])('rejects password with $reason', ({ password }) => {
      const result = registerSchema.safeParse({
        email: 'test@example.com',
        password,
      });

      expect(result.success).toBe(false);
    });
  });

  describe('confirmRegistrationSchema', () => {
    let attemptId = '550e8400-e29b-41d4-a716-446655440000';

    it('trim OTP and validates', () => {
      const validUserData = { attemptId, code: '   345677   ' };
      const result = confirmRegistrationSchema.safeParse(validUserData);

      expect(result.success).toBe(true);
      if (result.success && 'code' in result.data) {
        expect(result.data.code).toBe('345677');
      }
    });

    it('validates 64-char magic link token', () => {
      const validUserData = { token: 'a1b2c3d4'.repeat(8) };

      const result = confirmRegistrationSchema.safeParse(validUserData);

      expect(result.success).toBe(true);
    });

    it.for([
      {
        reason: 'OTP is less than 6 digits',
        payload: { attemptId, code: '12345' },
      },
      {
        reason: 'OTP contains non-digit characters',
        payload: { attemptId, code: '12345q' },
      },
      {
        reason: 'AttemptId is not valid UUID',
        payload: { attemptId: 'invalid-uuid', code: '123456' },
      },
      {
        reason: 'magic link token is not 64 hex chars',
        payload: { token: 'invalid_token' },
      },
      {
        reason: 'payload is empty',
        payload: {},
      },
    ])(
      'rejects malformed OTP or invalid token with reason: $reason',
      ({ payload }) => {
        const result = confirmRegistrationSchema.safeParse(payload);

        expect(result.success).toBe(false);
      },
    );
  });

  describe('resendConfirmationSchema', () => {
    it('trim and validates email', () => {
      const validUserData = { email: '    test@example.com  ' };

      const result = resendConfirmationSchema.safeParse(validUserData);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.email).toBe('test@example.com');
      }
    });

    it('rejects with invalid email', () => {
      const invalidUserData = { email: 'invalid_email' };

      const result = resendConfirmationSchema.safeParse(invalidUserData);

      expect(result.success).toBe(false);
      if (result.error) {
        expect(result.error).toBeInstanceOf(z.ZodError);
        expect(result.error.issues[0].message).toBe('Invalid email');
      }
    });
  });
});
