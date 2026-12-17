import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, pool } from '../../config/db.js';
import { hashPassword } from '../../modules/auth/password.js';
import {
  auditEvents,
  institutionMemberships,
  institutionSettings,
  institutions,
  membershipRoles,
  users,
} from '../schema.js';
import { seedPermissions } from './permissions.js';

function requiredEnvironmentValue(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} must be set before bootstrapping a school.`);
  return value;
}

async function bootstrapSchool() {
  if (requiredEnvironmentValue('BOOTSTRAP_CONFIRMATION') !== 'CREATE_SCHOOL_OWNER') {
    throw new Error('Set BOOTSTRAP_CONFIRMATION=CREATE_SCHOOL_OWNER to confirm this operation.');
  }

  const institutionName = z
    .string()
    .trim()
    .min(2)
    .max(180)
    .parse(requiredEnvironmentValue('BOOTSTRAP_INSTITUTION_NAME'));
  const institutionSlug = z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(100)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .parse(requiredEnvironmentValue('BOOTSTRAP_INSTITUTION_SLUG'));
  const ownerEmail = z
    .string()
    .trim()
    .toLowerCase()
    .email()
    .max(254)
    .parse(requiredEnvironmentValue('BOOTSTRAP_OWNER_EMAIL'));
  const ownerName = z
    .string()
    .trim()
    .min(2)
    .max(160)
    .parse(requiredEnvironmentValue('BOOTSTRAP_OWNER_NAME'));
  const ownerPassword = requiredEnvironmentValue('BOOTSTRAP_OWNER_PASSWORD');
  if (ownerPassword.length < 12 || ownerPassword.length > 1024)
    throw new Error('BOOTSTRAP_OWNER_PASSWORD must contain between 12 and 1024 characters.');

  await seedPermissions();
  const passwordHash = await hashPassword(ownerPassword);
  let bootstrappedSlug = institutionSlug;
  let bootstrappedEmail = ownerEmail;
  await db.transaction(async (transaction) => {
    let [institution] = await transaction
      .select()
      .from(institutions)
      .where(sql`lower(${institutions.slug}) = ${institutionSlug}`)
      .limit(1);
    if (!institution) {
      [institution] = await transaction
        .insert(institutions)
        .values({ name: institutionName, slug: institutionSlug })
        .returning();
    }
    if (institution.status !== 'active')
      throw new Error('The existing institution is not active; refusing to change its status.');

    let [user] = await transaction
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${ownerEmail}`)
      .limit(1);
    if (!user) {
      [user] = await transaction
        .insert(users)
        .values({ email: ownerEmail, fullName: ownerName, passwordHash })
        .returning();
    } else {
      if (!user.isActive)
        throw new Error('The existing owner account is inactive; refusing to reactivate it.');
      if (!user.passwordHash) {
        await transaction
          .update(users)
          .set({ passwordHash, updatedAt: new Date() })
          .where(eq(users.id, user.id));
      }
    }

    let [membership] = await transaction
      .select()
      .from(institutionMemberships)
      .where(
        and(
          eq(institutionMemberships.institutionId, institution.id),
          eq(institutionMemberships.userId, user.id),
        ),
      )
      .limit(1);
    if (!membership) {
      [membership] = await transaction
        .insert(institutionMemberships)
        .values({
          institutionId: institution.id,
          userId: user.id,
          status: 'active',
          joinedAt: new Date(),
        })
        .returning();
    } else if (membership.status !== 'active' || membership.revokedAt) {
      throw new Error(
        'The existing school membership is not active; refusing to restore revoked access.',
      );
    }

    await transaction
      .insert(membershipRoles)
      .values({
        institutionId: institution.id,
        membershipId: membership.id,
        role: 'school_owner',
      })
      .onConflictDoNothing();
    await transaction
      .insert(institutionSettings)
      .values({ institutionId: institution.id })
      .onConflictDoNothing();
    await transaction.insert(auditEvents).values({
      institutionId: institution.id,
      actorUserId: user.id,
      action: 'school.bootstrap',
      resourceType: 'institution',
      resourceId: institution.id,
      metadata: { ownerUserId: user.id, bootstrapSource: 'controlled_cli' },
    });

    bootstrappedSlug = institution.slug;
    bootstrappedEmail = user.email;
  });
  process.stdout.write(`School owner bootstrap complete for ${bootstrappedSlug}.\n`);
  process.stdout.write(`Owner email: ${bootstrappedEmail}\n`);
  process.stdout.write('No password or session token was written to the console.\n');
}

bootstrapSchool()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
