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
