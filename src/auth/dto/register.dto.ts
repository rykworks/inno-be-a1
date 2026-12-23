import { z } from 'zod';

export const registerSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, 'Email is too long')
    .check(z.email('Invalid email')),
  password: z
    .string()
    .min(8, 'Password must contain at least 8 characters')
    .max(128, 'Password is too long')
    .regex(/\p{L}/u, 'Password must contain at least one letter')
    .regex(/\d/, 'Password must contain at least one digit'),
});

export type RegisterDto = z.infer<typeof registerSchema>;

const confirmOtpSchema = z.object({
  attemptId: z.uuid(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Code must be 6 digits'),
});

const confirmMagicLinkSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/i, 'Invalid confirmation token'),
});

export const confirmRegistrationSchema = z.union([
  confirmOtpSchema,
  confirmMagicLinkSchema,
]);

export type ConfirmRegistrationDto = z.infer<typeof confirmRegistrationSchema>;

export const resendConfirmationSchema = registerSchema.pick({ email: true });

export type ResendConfirmationDto = z.infer<typeof resendConfirmationSchema>;
