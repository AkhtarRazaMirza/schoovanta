import { z } from 'zod';

const platformOwnerInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  fullName: z.string().trim().min(2).max(160),
  password: z.string().min(16).max(1024),
});

export function validatePlatformOwnerInput(input: {
  email: string;
  fullName: string;
  password: string;
}) {
  return platformOwnerInputSchema.parse(input);
}

export function assertLocalPlatformOwnerBootstrapTarget(
  nodeEnvironment: string,
  databaseUrl: string,
): void {
  if (nodeEnvironment !== 'development') {
    throw new Error('Platform Owner bootstrap is restricted to NODE_ENV=development.');
  }

  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL URL.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('Platform Owner bootstrap requires PostgreSQL.');
  }

  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    throw new Error('Platform Owner bootstrap only allows a loopback database host.');
  }

  if (url.pathname !== '/schoovanta_dev') {
    throw new Error('Platform Owner bootstrap only allows the schoovanta_dev database.');
  }
}
