import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { and, count, eq, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db, pool } from '../../config/db.js';
import { hashPassword } from '../../modules/auth/password.js';
import {
  platformAuditEvents,
  platformRoleAssignments,
  platformRolePermissions,
  users,
} from '../schema.js';
import {
  assertLocalPlatformOwnerBootstrapTarget,
  validatePlatformOwnerInput,
} from './platform-owner-bootstrap-guards.js';

const OWNER_EMAIL = 'akhtarrazamirza111@gmail.com';
const OWNER_NAME = 'Akhtar Raza';
const CONFIRMATION = 'CREATE_PLATFORM_OWNER';

function ask(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  return terminal.question(question).finally(() => terminal.close());
}

async function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Run this command in an interactive terminal so the password can be hidden.');
  }

  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.resume();

  return new Promise((resolve, reject) => {
    let value = '';
    const cleanup = () => {
      process.stdin.off('data', onData);
      process.stdin.setRawMode(false);
      process.stdout.write('\n');
    };
    const onData = (chunk: Buffer) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') {
          cleanup();
          reject(new Error('Password entry cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = Array.from(value).slice(0, -1).join('');
          continue;
        }
        if (character >= ' ' && character !== '\u007f') value += character;
      }
    };
    process.stdin.on('data', onData);
  });
}

async function bootstrapPlatformOwner(): Promise<void> {
  assertLocalPlatformOwnerBootstrapTarget(env.NODE_ENV, env.DATABASE_URL);

  const confirmation = await ask(
    `This creates the permanent Platform Owner in local schoovanta_dev. Type ${CONFIRMATION} to continue: `,
  );
  if (confirmation.trim() !== CONFIRMATION) {
    throw new Error('Confirmation did not match; no account was created.');
  }

  const emailConfirmation = await ask(`Confirm owner email [${OWNER_EMAIL}]: `);
  if (emailConfirmation.trim().toLowerCase() !== OWNER_EMAIL) {
    throw new Error('Email confirmation did not match; no account was created.');
  }
  const nameConfirmation = await ask(`Confirm owner name [${OWNER_NAME}]: `);
  if (nameConfirmation.trim() !== OWNER_NAME) {
    throw new Error('Name confirmation did not match; no account was created.');
  }

  const password = await askHidden('Create a unique password (16+ characters; input hidden): ');
  const passwordConfirmation = await askHidden('Confirm password: ');
  if (password !== passwordConfirmation) {
    throw new Error('Passwords do not match; no account was created.');
  }

  const input = validatePlatformOwnerInput({
    email: OWNER_EMAIL,
    fullName: OWNER_NAME,
    password,
  });

  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${input.email}`)
    .limit(1);
  if (existingUser) {
    throw new Error('An account already exists for this email; refusing to reuse or modify it.');
  }

  const [existingOwner] = await db
    .select({ id: platformRoleAssignments.id })
    .from(platformRoleAssignments)
    .innerJoin(users, eq(users.id, platformRoleAssignments.userId))
    .where(and(eq(platformRoleAssignments.role, 'platform_owner'), eq(users.isActive, true)))
    .limit(1);
  if (existingOwner) {
    throw new Error('An active Platform Owner already exists; refusing to create another owner.');
  }

  const [permissionCount] = await db
    .select({ value: count() })
    .from(platformRolePermissions)
    .where(eq(platformRolePermissions.role, 'platform_owner'));
  if (!permissionCount || permissionCount.value === 0) {
    throw new Error('Platform Owner permissions are not seeded. Run db:seed:permissions first.');
  }

  const passwordHash = await hashPassword(input.password);
  const userId = await db.transaction(async (transaction) => {
    const [user] = await transaction
      .insert(users)
      .values({
        email: input.email,
        fullName: input.fullName,
        passwordHash,
        isActive: true,
        mfaEnabled: false,
      })
      .returning({ id: users.id });

    await transaction.insert(platformRoleAssignments).values({
      userId: user.id,
      role: 'platform_owner',
      assignedByUserId: null,
    });

    await transaction.insert(platformAuditEvents).values({
      actorUserId: user.id,
      action: 'platform.owner.bootstrap_created',
      targetType: 'user',
      targetId: user.id,
      metadata: {
        email: input.email,
        provisioningMethod: 'one_time_local_cli',
        mfaEnrollmentRequired: true,
      },
    });

    return user.id;
  });

  process.stdout.write(
    `Platform Owner created successfully. Email: ${input.email}. User ID: ${userId}.\n`,
  );
  process.stdout.write(
    'Next: sign in without an institution slug, enroll an authenticator app at /api/v1/platform/mfa/totp/enroll, verify the TOTP code, and securely store the one-time backup codes.\n',
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  bootstrapPlatformOwner()
    .catch((error: unknown) => {
      process.stderr.write(
        `Platform Owner bootstrap failed: ${error instanceof Error ? error.message : 'Unexpected error'}.\n`,
      );
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}
