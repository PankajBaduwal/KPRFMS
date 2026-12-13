import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.string().default('5055').transform(Number),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  JWT_SECRET: z.string().min(1, 'JWT_SECRET is required'),
  // Idle session lifetime; active sessions are renewed automatically (see refreshSessionIfStale)
  JWT_EXPIRES_IN: z.string().default('12h'),
  COOKIE_SECRET: z.string().min(1, 'COOKIE_SECRET is required'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).optional(),
  CLIENT_URL: z.string().default('http://localhost:5180'),
  // Set when running behind a reverse proxy (nginx / load balancer) so client IPs are correct
  TRUST_PROXY: z.string().optional(),
  // Public base URL of the API (used in calendar feed links). Defaults to http://localhost:PORT/api
  PUBLIC_API_URL: z.string().optional(),
  // Encrypts two-factor secrets at rest. Keep it stable: changing it turns off everyone's two-factor
  TWO_FACTOR_KEY: z.string().optional(),
  // Encrypts uploaded files at rest. Falls back to a key derived from TWO_FACTOR_KEY. Keep it
  // stable and backed up: files saved under one key cannot be opened with another
  FILE_ENCRYPTION_KEY: z.string().optional(),
  // One-click sign-in to accounts tagged isDemo. Off unless set to true (only for demonstration sites)
  DEMO_LOGIN_ENABLED: z
    .string()
    .default('false')
    .transform((v) => ['true', '1', 'yes'].includes(String(v).trim().toLowerCase())),
  // One-click sign-in to the demo platform operator (superadmin@facultycore.test). Separate from
  // DEMO_LOGIN_ENABLED and off unless set to true: it opens the console above every institution,
  // so never turn it on for a site on the public internet
  DEMO_PLATFORM_LOGIN_ENABLED: z
    .string()
    .default('false')
    .transform((v) => ['true', '1', 'yes'].includes(String(v).trim().toLowerCase())),
  // Which institutions the one-click demo picker offers, as comma-separated codes (e.g. "demo").
  // Empty = every active institution that has accounts tagged isDemo
  DEMO_INSTITUTIONS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((c) => c.trim().toLowerCase()).filter(Boolean)),
  // Google Gemini for the AI assistant features (disabled when the key is missing)
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-flash-latest'),
  // Used when the main model is overloaded or slow
  GEMINI_FALLBACK_MODEL: z.string().default('gemini-flash-lite-latest'),
  // Outgoing email: through Resend when RESEND_API_KEY is set, else through SMTP_HOST, else written
  // to MAIL_OUTBOX_DIR instead of being sent. MAIL_FROM must be on a domain verified in Resend
  RESEND_API_KEY: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.string().default('587').transform(Number),
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('FacultyCore <no-reply@college.edu>'),
  MAIL_OUTBOX_DIR: z.string().default('mail-outbox'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  console.error(parsed.error.format());
  process.exit(1);
}

// In production, refuse to boot with weak or placeholder secrets (copied from .env.example)
if (parsed.data.NODE_ENV === 'production') {
  const MIN_SECRET_LENGTH = 32;
  const problems: string[] = [];
  for (const key of ['JWT_SECRET', 'COOKIE_SECRET'] as const) {
    const value = parsed.data[key];
    if (value.length < MIN_SECRET_LENGTH) {
      problems.push(`${key} must be at least ${MIN_SECRET_LENGTH} characters long.`);
    }
    if (/change-in-production|your-.*-secret|secret123|changeme/i.test(value)) {
      problems.push(`${key} is still set to a placeholder value.`);
    }
  }
  const tfKey = parsed.data.TWO_FACTOR_KEY;
  if (!tfKey || tfKey.length < MIN_SECRET_LENGTH || /change|your-|placeholder/i.test(tfKey)) {
    problems.push(`TWO_FACTOR_KEY must be set to a random value of at least ${MIN_SECRET_LENGTH} characters.`);
  } else if (tfKey === parsed.data.JWT_SECRET || tfKey === parsed.data.COOKIE_SECRET) {
    problems.push('TWO_FACTOR_KEY must be different from JWT_SECRET and COOKIE_SECRET.');
  }
  if (!parsed.data.SMTP_HOST && !parsed.data.RESEND_API_KEY) {
    console.warn('Warning: neither RESEND_API_KEY nor SMTP_HOST is set, so emails (invitations, password reset, registration codes) are NOT sent — they are written to MAIL_OUTBOX_DIR.');
  }
  if (parsed.data.JWT_SECRET === parsed.data.COOKIE_SECRET) {
    problems.push('JWT_SECRET and COOKIE_SECRET must be different.');
  }
  if (problems.length > 0) {
    console.error('Insecure production configuration:');
    for (const p of problems) console.error(`  - ${p}`);
    console.error("Generate secrets with: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"");
    process.exit(1);
  }
}

export const env = parsed.data;

export type Env = z.infer<typeof envSchema>;
