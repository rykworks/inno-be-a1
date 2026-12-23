import z from 'zod';

const envSchema = z.object({
  OBSERVE_APP_KEY: z.string(),
  OBSERVE_APP_SECRET: z.string(),
  PORT: z.coerce.number().int().default(3000),
  DATABASE_URL: z.string().min(1),
  REGISTRATION_CONFIRMATION_REQUIRED: z.stringbool({
    truthy: ['true'],
    falsy: ['false'],
  }),
  REGISTRATION_CONFIRMATION_METHOD: z.enum(['otp', 'magic_link']),
  REGISTRATION_RATE_LIMIT: z.coerce.number().int().min(1),
  RATE_LIMIT_MAX: z.coerce.number().int().positive(),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1),
  SMTP_FROM: z.email(),
  RATE_LIMIT_TTL_SECONDS: z.coerce.number().int().positive(),
  APP_URL: z.url(),
  HMAC_SECRET: z.string().min(64),
});

export const validate = (config: Record<string, unknown>) => {
  const result = envSchema.safeParse(config);

  if (result.success === false) {
    throw new Error(z.prettifyError(result.error));
  }

  return result.data;
};
