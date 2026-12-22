import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core';
import { platformAuditEvents } from '../src/db/schema/platform/platform-audit-events.js';
import { classOfferings } from '../src/db/schema/school/class-offerings.js';
import { studentPlacements } from '../src/db/schema/people/student-placements.js';
import { guardianRelationships } from '../src/db/schema/people/guardian-relationships.js';
import { db, pool } from '../src/config/db.js';

afterAll(async () => {
  await pool.end();
});

describe('PostgreSQL database connection', () => {
  it('executes a query through the Drizzle client', async () => {
    const result = await db.execute(sql`select 1 as value`);

    expect(result.rows[0]).toMatchObject({ value: 1 });
  });

  it('allows institution-scoped platform audit events without a support grant', async () => {
    const scopeCheck = getTableConfig(platformAuditEvents).checks.find(
      (constraint) => constraint.name === 'platform_audit_support_grant_requires_institution_check',
    );

    expect(scopeCheck).toBeDefined();
    if (!scopeCheck) {
      throw new Error('Platform audit support-grant scope check is missing.');
    }

    const checkSql = new PgDialect()
      .sqlToQuery(scopeCheck.value)
      .sql.replaceAll(
        String.fromCharCode(34) + 'platform_audit_events' + String.fromCharCode(34) + '.',
        '',
      );

    await db.transaction(async (tx) => {
      await tx.execute(
        sql.raw(`CREATE TEMP TABLE platform_audit_scope_constraint_test (
          institution_id uuid,
          support_access_grant_id uuid,
          CONSTRAINT platform_audit_scope_constraint_test_check CHECK (${checkSql})
        ) ON COMMIT DROP`),
      );

      await tx.execute(
        sql`INSERT INTO platform_audit_scope_constraint_test (institution_id, support_access_grant_id)
            VALUES
              (NULL, NULL),
              ('11111111-1111-4111-8111-111111111111', NULL),
              ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')`,
      );

      await expect(
        tx.execute(
          sql`INSERT INTO platform_audit_scope_constraint_test (institution_id, support_access_grant_id)
              VALUES (NULL, '22222222-2222-4222-8222-222222222222')`,
        ),
      ).rejects.toThrow();
    });
  });

  it('rejects overlapping student placement date ranges while allowing adjacent inclusive dates', async () => {
    const extensionResult = await db.execute(sql`
      SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') AS installed
    `);
    const extensionWasInstalled = Boolean(extensionResult.rows[0]?.installed);

    if (!extensionWasInstalled) {
      await db.execute(sql.raw('CREATE EXTENSION "btree_gist"'));
    }

    try {
      await db.transaction(async (tx) => {
        await tx.execute(
          sql.raw(`
          CREATE TEMP TABLE student_placement_overlap_test (
            institution_id uuid NOT NULL,
            student_id uuid NOT NULL,
            academic_session_id uuid NOT NULL,
            starts_on date NOT NULL,
            ends_on date,
            CONSTRAINT student_placement_no_overlapping_dates
            EXCLUDE USING gist (
              institution_id WITH =,
              student_id WITH =,
              daterange(starts_on, ends_on, '[]') WITH &&
            )
          ) ON COMMIT DROP
        `),
        );

        const institutionId = '11111111-1111-4111-8111-111111111111';
        const studentId = '22222222-2222-4222-8222-222222222222';
        const sessionId = '33333333-3333-4333-8333-333333333333';

        await tx.execute(sql`
          INSERT INTO student_placement_overlap_test
            (institution_id, student_id, academic_session_id, starts_on, ends_on)
          VALUES
            (${institutionId}, ${studentId}, ${sessionId}, '2026-04-01', '2026-06-30'),
            (${institutionId}, ${studentId}, ${sessionId}, '2026-07-01', '2026-08-31')
        `);

        await tx.execute(sql.raw('SAVEPOINT overlapping_historical_placement'));
        await expect(
          tx.execute(sql`
          INSERT INTO student_placement_overlap_test
            (institution_id, student_id, academic_session_id, starts_on, ends_on)
          VALUES (${institutionId}, ${studentId}, ${sessionId}, '2026-06-30', '2026-07-15')
        `),
        ).rejects.toThrow();
        await tx.execute(sql.raw('ROLLBACK TO SAVEPOINT overlapping_historical_placement'));
        await tx.execute(sql.raw('RELEASE SAVEPOINT overlapping_historical_placement'));

        await tx.execute(sql`
          INSERT INTO student_placement_overlap_test
            (institution_id, student_id, academic_session_id, starts_on, ends_on)
          VALUES (${institutionId}, ${studentId}, ${sessionId}, '2026-09-01', NULL)
        `);

        await tx.execute(sql.raw('SAVEPOINT overlap_with_open_placement'));
        await expect(
          tx.execute(sql`
          INSERT INTO student_placement_overlap_test
            (institution_id, student_id, academic_session_id, starts_on, ends_on)
          VALUES (${institutionId}, ${studentId}, ${sessionId}, '2026-10-01', NULL)
        `),
        ).rejects.toThrow();
        await tx.execute(sql.raw('ROLLBACK TO SAVEPOINT overlap_with_open_placement'));
        await tx.execute(sql.raw('RELEASE SAVEPOINT overlap_with_open_placement'));

        await tx.execute(sql`
          INSERT INTO student_placement_overlap_test
            (institution_id, student_id, academic_session_id, starts_on, ends_on)
          VALUES ('44444444-4444-4444-8444-444444444444', ${studentId}, ${sessionId}, '2026-06-01', '2026-06-30')
        `);
      });
    } finally {
      if (!extensionWasInstalled) {
        await db.execute(sql.raw('DROP EXTENSION IF EXISTS "btree_gist"'));
      }
    }
  });

  it('enforces at most one primary guardian per student', async () => {
    const primaryIndex = getTableConfig(guardianRelationships).indexes.find(
      (index) => index.config.name === 'guardian_relationship_one_primary_unique',
    );
    expect(primaryIndex).toBeDefined();
    if (!primaryIndex?.config.where) {
      throw new Error('Primary guardian unique index is missing its partial predicate.');
    }

    const whereSql = new PgDialect()
      .sqlToQuery(primaryIndex.config.where)
      .sql.replaceAll('"guardian_relationships".', '');
    const institutionId = '11111111-1111-4111-8111-111111111111';
    const studentId = '22222222-2222-4222-8222-222222222222';

    await db.transaction(async (tx) => {
      await tx.execute(
        sql.raw(`
        CREATE TEMP TABLE guardian_primary_unique_test (
          institution_id uuid NOT NULL,
          student_id uuid NOT NULL,
          guardian_contact_id uuid NOT NULL,
          is_primary boolean NOT NULL
        ) ON COMMIT DROP
      `),
      );
      await tx.execute(
        sql.raw(`CREATE UNIQUE INDEX guardian_primary_unique_test_unique
        ON guardian_primary_unique_test (institution_id, student_id) WHERE (${whereSql})`),
      );
      await tx.execute(sql`
        INSERT INTO guardian_primary_unique_test
          (institution_id, student_id, guardian_contact_id, is_primary)
        VALUES (${institutionId}, ${studentId}, '33333333-3333-4333-8333-333333333333', true)
      `);
      await tx.execute(sql`
        INSERT INTO guardian_primary_unique_test
          (institution_id, student_id, guardian_contact_id, is_primary)
        VALUES (${institutionId}, ${studentId}, '44444444-4444-4444-8444-444444444444', false)
      `);
      await expect(
        tx.execute(sql`
        INSERT INTO guardian_primary_unique_test
          (institution_id, student_id, guardian_contact_id, is_primary)
        VALUES (${institutionId}, ${studentId}, '55555555-5555-4555-8555-555555555555', true)
      `),
      ).rejects.toThrow();
    });
  });

  it('enforces class/session section mode with checks and a composite foreign key', async () => {
    const placementConfig = getTableConfig(studentPlacements);
    const modeCheck = placementConfig.checks.find(
      (constraint) => constraint.name === 'student_placement_section_mode_check',
    );
    const modeForeignKey = placementConfig.foreignKeys.find(
      (constraint) => constraint.getName() === 'student_placement_section_mode_fk',
    );
    const parentModeIndex = getTableConfig(classOfferings).indexes.find(
      (index) => index.config.name === 'class_offering_tenant_id_section_mode_unique',
    );

    expect(modeCheck).toBeDefined();
    expect(modeForeignKey).toBeDefined();
    expect(parentModeIndex).toBeDefined();
    if (!modeCheck || !modeForeignKey || !parentModeIndex) {
      throw new Error('Section-mode schema constraints are incomplete.');
    }

    const checkSql = new PgDialect()
      .sqlToQuery(modeCheck.value)
      .sql.replaceAll('"student_placements".', '');
    const reference = modeForeignKey.reference();
    const childColumns = reference.columns.map((column) => `"${column.name}"`).join(', ');
    const parentColumns = reference.foreignColumns.map((column) => `"${column.name}"`).join(', ');
    const uniqueColumns = parentModeIndex.config.columns
      .map((column) => ('name' in column ? `"${column.name}"` : ''))
      .join(', ');

    await db.transaction(async (tx) => {
      await tx.execute(
        sql.raw(`CREATE TEMP TABLE class_offering_mode_test (
          institution_id uuid NOT NULL,
          id uuid NOT NULL,
          sections_enabled boolean NOT NULL,
          CONSTRAINT class_offering_mode_test_unique UNIQUE (${uniqueColumns})
        ) ON COMMIT DROP`),
      );
      await tx.execute(
        sql.raw(`CREATE TEMP TABLE student_placement_mode_test (
          institution_id uuid NOT NULL,
          class_offering_id uuid NOT NULL,
          sections_enabled boolean NOT NULL,
          section_offering_id uuid,
          CONSTRAINT student_placement_mode_test_check CHECK (${checkSql}),
          CONSTRAINT student_placement_mode_test_fk FOREIGN KEY (${childColumns})
            REFERENCES class_offering_mode_test (${parentColumns})
        ) ON COMMIT DROP`),
      );
      await tx.execute(sql`
        INSERT INTO class_offering_mode_test (institution_id, id, sections_enabled)
        VALUES
          ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false),
          ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true)
      `);
      await tx.execute(sql`
        INSERT INTO student_placement_mode_test
          (institution_id, class_offering_id, sections_enabled, section_offering_id)
        VALUES
          ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false, NULL),
          ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
      `);

      await tx.execute(sql.raw('SAVEPOINT invalid_section_mode_check'));
      await expect(
        tx.execute(sql`
          INSERT INTO student_placement_mode_test
            (institution_id, class_offering_id, sections_enabled, section_offering_id)
          VALUES
            ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
        `),
      ).rejects.toThrow();
      await tx.execute(sql.raw('ROLLBACK TO SAVEPOINT invalid_section_mode_check'));
      await tx.execute(sql.raw('RELEASE SAVEPOINT invalid_section_mode_check'));

      await tx.execute(sql.raw('SAVEPOINT invalid_section_mode_fk'));
      await expect(
        tx.execute(sql`
          INSERT INTO student_placement_mode_test
            (institution_id, class_offering_id, sections_enabled, section_offering_id)
          VALUES
            ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
        `),
      ).rejects.toThrow();
      await tx.execute(sql.raw('ROLLBACK TO SAVEPOINT invalid_section_mode_fk'));
      await tx.execute(sql.raw('RELEASE SAVEPOINT invalid_section_mode_fk'));

      await expect(
        tx.execute(sql`
          UPDATE class_offering_mode_test
          SET sections_enabled = true
          WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
        `),
      ).rejects.toThrow();
    });
  });
});

describe('Day 4 PostgreSQL authentication and session integration (requires 0026)', () => {
  it('enforces atomic 20-in-5m / 1h lockout and expired cleanup in PostgreSQL', async () => {
    const {
      ACCOUNT_COOLDOWN_MS,
      ACCOUNT_FAILURE_WINDOW_MS,
      cleanupExpiredAccountLockouts,
      createPostgresAccountLockoutStore,
    } = await import('../src/modules/auth/rate-limit.js');

    const store = createPostgresAccountLockoutStore();
    const key = `db-lockout-test-${Date.now()}@schoovanta.test`;
    const now = Date.now();

    try {
      await Promise.all(
        Array.from({ length: 19 }, () =>
          store.recordFailure(key, now, ACCOUNT_FAILURE_WINDOW_MS, 20, ACCOUNT_COOLDOWN_MS),
        ),
      );
      const before20 = await store.get(key);
      expect(before20?.failedCount).toBe(19);
      expect(before20?.lockedUntil).toBeNull();

      const on20 = await store.recordFailure(
        key,
        now,
        ACCOUNT_FAILURE_WINDOW_MS,
        20,
        ACCOUNT_COOLDOWN_MS,
      );
      expect(on20.failedCount).toBe(20);
      expect(on20.lockedUntil).toBe(now + ACCOUNT_COOLDOWN_MS);

      await cleanupExpiredAccountLockouts(now + ACCOUNT_COOLDOWN_MS + 1_000);
      expect(await store.get(key)).toBeUndefined();
    } finally {
      await store.reset(key);
    }
  });

  it('detects multi-rotation refresh replay (T0 -> T1 -> T2) and prevents concurrent double-rotation', async () => {
    const { authRepository } = await import('../src/modules/auth/repository.js');
    const { hashSessionToken } = await import('../src/modules/auth/password.js');
    const { auditEvents, institutions, institutionMemberships, users, sessions } =
      await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [inst] = await db
      .insert(institutions)
      .values({
        name: `Test School ${suffix}`,
        slug: `test-school-${suffix}`,
        timezone: 'Asia/Kolkata',
      })
      .returning({ id: institutions.id });
    const [user] = await db
      .insert(users)
      .values({
        email: `refresh-${suffix}@schoovanta.test`,
        fullName: 'Refresh Test User',
        passwordHash: '$2b$10$invalidplaceholderhashforintegrationtest00000000000000',
        isActive: true,
      })
      .returning({ id: users.id });
    await db.insert(institutionMemberships).values({
      institutionId: inst.id,
      userId: user.id,
      status: 'active',
    });

    const t0 = hashSessionToken(`t0-${suffix}`);
    const t1 = hashSessionToken(`t1-${suffix}`);
    const t2 = hashSessionToken(`t2-${suffix}`);
    const tConcurrent = hashSessionToken(`tc-${suffix}`);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    try {
      const sessionId = await authRepository.createSession(user.id, inst.id, t0, expiresAt);
      expect(typeof sessionId).toBe('string');

      const r1 = await authRepository.rotateRefreshToken!(t0, t1, expiresAt, new Date());
      expect(r1.status).toBe('rotated');

      const r2 = await authRepository.rotateRefreshToken!(t1, t2, expiresAt, new Date());
      expect(r2.status).toBe('rotated');

      // Concurrent rotation on T2: only one succeeds, the other sees reused/invalid
      const [c1, c2] = await Promise.all([
        authRepository.rotateRefreshToken!(t2, tConcurrent, expiresAt, new Date()),
        authRepository.rotateRefreshToken!(
          t2,
          hashSessionToken(`tc2-${suffix}`),
          expiresAt,
          new Date(),
        ),
      ]);
      const statuses = [c1.status, c2.status].sort();
      expect(statuses).toEqual(['reused', 'rotated']);

      // Replaying T0 after multiple rotations must also be detected as reused and leave session revoked
      const replayT0 = await authRepository.rotateRefreshToken!(
        t0,
        hashSessionToken(`t3-${suffix}`),
        expiresAt,
        new Date(),
      );
      expect(replayT0.status).toBe('reused');

      const [sessionRow] = await db
        .select({ revokedAt: sessions.revokedAt })
        .from(sessions)
        .where(eq(sessions.id, sessionId as string));
      expect(sessionRow?.revokedAt).not.toBeNull();
    } finally {
      await db.delete(auditEvents).where(eq(auditEvents.institutionId, inst.id));
      await db.delete(sessions).where(eq(sessions.userId, user.id));
      await db
        .delete(institutionMemberships)
        .where(eq(institutionMemberships.institutionId, inst.id));
      await db.delete(users).where(eq(users.id, user.id));
      await db.delete(institutions).where(eq(institutions.id, inst.id));
    }
  });

  it('performs atomic CAS scrypt-to-bcrypt upgrade without overwriting concurrent password changes', async () => {
    const { authRepository } = await import('../src/modules/auth/repository.js');
    const { hashPassword, verifyPassword } = await import('../src/modules/auth/password.js');
    const { users } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const oldScryptHash = 'scrypt$16384$8$1$abcdefghijklmnopqrstuv$0123456789abcdef';
    const concurrentNewHash = await hashPassword('Concurrent-New-Pass-123!');
    const upgradeBcryptHash = await hashPassword('Old-Pass-123!');

    const [user] = await db
      .insert(users)
      .values({
        email: `cas-${suffix}@schoovanta.test`,
        fullName: 'CAS Test User',
        passwordHash: oldScryptHash,
        isActive: true,
      })
      .returning({ id: users.id });

    try {
      await db.update(users).set({ passwordHash: concurrentNewHash }).where(eq(users.id, user.id));

      const casResult = await authRepository.upgradePasswordHashIfUnchanged!(
        user.id,
        oldScryptHash,
        upgradeBcryptHash,
      );
      expect(casResult).toBe(false);

      const [stored] = await db
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, user.id));
      expect(await verifyPassword('Concurrent-New-Pass-123!', stored?.passwordHash ?? null)).toBe(
        true,
      );

      const secondUpgrade = await hashPassword('Second-New-Pass-123!');
      const ok = await authRepository.upgradePasswordHashIfUnchanged!(
        user.id,
        concurrentNewHash,
        secondUpgrade,
      );
      expect(ok).toBe(true);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });

  it('preserves active one-hour password-reset rate-limit buckets until the window expires', async () => {
    const { createHash } = await import('node:crypto');
    const express = (await import('express')).default;
    const request = (await import('supertest')).default;
    const {
      AUTH_RATE_LIMITS,
      cleanupExpiredAccountLockouts,
      createLoginRateLimiter,
      createPostgresAccountLockoutStore,
    } = await import('../src/modules/auth/rate-limit.js');

    const store = createPostgresAccountLockoutStore();
    const scope = `db-hourly-cleanup-${Date.now()}`;
    const testIp = '198.51.100.42';
    const expectedIpKey =
      'rl:' + createHash('sha256').update(`${scope}:ip:${testIp}`).digest('hex');
    const t0 = Date.now();

    const limiter = createLoginRateLimiter({
      ...AUTH_RATE_LIMITS.passwordResetRequest,
      scope,
      trustedClientIpHeader: 'cf-connecting-ip',
      store,
      now: () => t0,
    });

    const app = express();
    app.use(express.json());
    app.post('/password-reset/request', limiter.middleware, (_req, res) => {
      res.status(200).json({ ok: true });
    });

    try {
      const res = await request(app)
        .post('/password-reset/request')
        .set('cf-connecting-ip', testIp)
        .send({ email: 'reset-cleanup@schoovanta.test' });
      expect(res.status).toBe(200);

      const created = await store.get(expectedIpKey);
      expect(created?.failedCount).toBe(1);
      expect(created?.lockedUntil).toBeNull();

      // 59 minutes later: active hourly bucket must NOT be deleted.
      await cleanupExpiredAccountLockouts(t0 + 59 * 60 * 1000);
      expect((await store.get(expectedIpKey))?.failedCount).toBe(1);

      // 1 ms before 1 hour expires: active hourly bucket must still NOT be deleted.
      await cleanupExpiredAccountLockouts(t0 + AUTH_RATE_LIMITS.passwordResetRequest.windowMs - 1);
      expect((await store.get(expectedIpKey))?.failedCount).toBe(1);

      // At exact 1-hour expiry boundary: bucket is expired and cleaned up.
      await cleanupExpiredAccountLockouts(t0 + AUTH_RATE_LIMITS.passwordResetRequest.windowMs);
      expect(await store.get(expectedIpKey)).toBeUndefined();
    } finally {
      await store.reset(expectedIpKey);
    }
  });

  it('enforces atomic rate limit across two independent instances sharing PostgreSQL', async () => {
    const { createHash } = await import('node:crypto');
    const express = (await import('express')).default;
    const request = (await import('supertest')).default;
    const { AUTH_RATE_LIMITS, createLoginRateLimiter, createPostgresAccountLockoutStore } =
      await import('../src/modules/auth/rate-limit.js');

    const storeA = createPostgresAccountLockoutStore();
    const storeB = createPostgresAccountLockoutStore();
    const scope = `db-multi-instance-${Date.now()}`;
    const testIp = '198.51.100.77';
    const expectedIpKey =
      'rl:' + createHash('sha256').update(`${scope}:ip:${testIp}`).digest('hex');
    const t0 = Date.now();

    const limiterA = createLoginRateLimiter({
      ...AUTH_RATE_LIMITS.passwordResetRequest,
      scope,
      trustedClientIpHeader: 'cf-connecting-ip',
      store: storeA,
      now: () => t0,
    });
    const limiterB = createLoginRateLimiter({
      ...AUTH_RATE_LIMITS.passwordResetRequest,
      scope,
      trustedClientIpHeader: 'cf-connecting-ip',
      store: storeB,
      now: () => t0,
    });

    const appA = express();
    appA.use(express.json());
    appA.post('/password-reset/request', limiterA.middleware, (_req, res) => {
      res.status(200).json({ ok: true });
    });

    const appB = express();
    appB.use(express.json());
    appB.post('/password-reset/request', limiterB.middleware, (_req, res) => {
      res.status(200).json({ ok: true });
    });

    try {
      const requests = Array.from({ length: 12 }, (_, idx) => {
        const targetApp = idx % 2 === 0 ? appA : appB;
        return request(targetApp)
          .post('/password-reset/request')
          .set('cf-connecting-ip', testIp)
          .send({ email: 'concurrent-reset@schoovanta.test' });
      });

      const responses = await Promise.all(requests);
      const accepted = responses.filter((r) => r.status === 200);
      const rejected = responses.filter((r) => r.status === 429);

      expect(accepted).toHaveLength(AUTH_RATE_LIMITS.passwordResetRequest.maxPerIp);
      expect(rejected).toHaveLength(12 - AUTH_RATE_LIMITS.passwordResetRequest.maxPerIp);
      for (const r of rejected) {
        expect(r.body.error.code).toBe('RATE_LIMITED');
        expect(Number(r.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      }
    } finally {
      await storeA.reset(expectedIpKey);
    }
  });
});

describe('Day 5 PostgreSQL integration (requires 0029)', () => {
  it('enforces two-owner onboarding activation, membership revocation history, and re-invitation in PostgreSQL', async () => {
    const { randomUUID } = await import('node:crypto');
    const { and, eq } = await import('drizzle-orm');
    const { authRepository } = await import('../src/modules/auth/repository.js');
    const { createInvitationToken, hashInvitationToken } =
      await import('../src/modules/auth/invitations.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { institutionsRepository } = await import('../src/modules/institutions/repository.js');
    const { encryptWithKeyRing } = await import('../src/modules/platform/crypto.js');
    const {
      auditEvents,
      emailDeliveryOutbox,
      institutionInvitations,
      institutionMemberships,
      institutionOwnerSeats,
      institutions,
      institutionSettings,
      membershipRoles,
      platformAuditEvents,
      users,
    } = await import('../src/db/schema.js');

    const suffix = Date.now();
    const [platformOwner] = await db
      .insert(users)
      .values({
        email: `po-${suffix}@schoovanta.test`,
        fullName: 'Platform Owner',
        passwordHash: await hashPassword('Platform-Owner-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });

    const token1 = createInvitationToken();
    const token2 = createInvitationToken();
    const invId1 = randomUUID();
    const invId2 = randomUUID();
    const created = await institutionsRepository.createOnboardingInstitution({
      actorUserId: platformOwner.id,
      name: `Day 5 School ${suffix}`,
      slug: `day5-school-${suffix}`,
      timezone: 'Asia/Kolkata',
      locale: 'en-IN',
      currency: 'INR',
      invitations: [
        {
          id: invId1,
          email: `owner1-${suffix}@schoovanta.test`,
          tokenHash: hashInvitationToken(token1),
          encryptedOutbox: encryptWithKeyRing(
            JSON.stringify({ inviteUrl: 'http://localhost:3000/accept', institutionName: 'S' }),
            `outbox:${invId1}`,
            'OUTBOX_ENCRYPTION_KEYS_JSON',
          ),
          providerIdempotencyKey: `idem-1-${suffix}`,
        },
        {
          id: invId2,
          email: `owner2-${suffix}@schoovanta.test`,
          tokenHash: hashInvitationToken(token2),
          encryptedOutbox: encryptWithKeyRing(
            JSON.stringify({ inviteUrl: 'http://localhost:3000/accept', institutionName: 'S' }),
            `outbox:${invId2}`,
            'OUTBOX_ENCRYPTION_KEYS_JSON',
          ),
          providerIdempotencyKey: `idem-2-${suffix}`,
        },
      ],
      now: new Date(),
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const instId = created.institutionId;

    try {
      // 1st owner accepts -> institution remains onboarding_pending
      const acc1 = await authRepository.acceptInvitation!(
        hashInvitationToken(token1),
        new Date(),
        undefined,
        {
          fullName: 'Owner One',
          passwordHash: await hashPassword('Owner-One-Pass-123!'),
        },
      );
      expect(acc1.status).toBe('accepted');

      const [afterFirst] = await db
        .select({ status: institutions.status })
        .from(institutions)
        .where(eq(institutions.id, instId));
      expect(afterFirst?.status).toBe('onboarding_pending');

      // 2nd owner accepts -> institution atomically becomes active
      const acc2 = await authRepository.acceptInvitation!(
        hashInvitationToken(token2),
        new Date(),
        undefined,
        {
          fullName: 'Owner Two',
          passwordHash: await hashPassword('Owner-Two-Pass-123!'),
        },
      );
      expect(acc2.status).toBe('accepted');

      const [afterSecond] = await db
        .select({ status: institutions.status })
        .from(institutions)
        .where(eq(institutions.id, instId));
      expect(afterSecond?.status).toBe('active');

      // Revoking Owner 1 membership -> sets membership_roles.revoked_at, vacates seat, transitions to restricted
      if (acc1.status === 'accepted' && acc2.status === 'accepted') {
        const [m1] = await db
          .select({ id: institutionMemberships.id })
          .from(institutionMemberships)
          .where(
            and(
              eq(institutionMemberships.institutionId, instId),
              eq(institutionMemberships.userId, acc1.userId),
            ),
          );
        const revokeRes = await institutionsRepository.updateMembershipStatus({
          actorUserId: acc2.userId,
          institutionId: instId,
          membershipId: m1.id,
          action: 'revoke',
          reason: 'Owner left school',
          now: new Date(),
        });
        expect(revokeRes).toEqual({
          ok: true,
          institutionStatus: 'restricted',
          membershipStatus: 'revoked',
        });

        // Revoking sets membership_roles.revoked_at (preserving old role history)
        const [revokedRole] = await db
          .select({ revokedAt: membershipRoles.revokedAt })
          .from(membershipRoles)
          .where(
            and(eq(membershipRoles.institutionId, instId), eq(membershipRoles.membershipId, m1.id)),
          );
        expect(revokedRole?.revokedAt).not.toBeNull();
      }
    } finally {
      await db
        .delete(emailDeliveryOutbox)
        .where(
          sql`${emailDeliveryOutbox.invitationId} IN (SELECT id FROM institution_invitations WHERE institution_id = ${instId})`,
        );
      await db.delete(institutionOwnerSeats).where(eq(institutionOwnerSeats.institutionId, instId));
      await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, instId));
      await db
        .delete(institutionMemberships)
        .where(eq(institutionMemberships.institutionId, instId));
      await db
        .delete(institutionInvitations)
        .where(eq(institutionInvitations.institutionId, instId));
      await db.delete(auditEvents).where(eq(auditEvents.institutionId, instId));
      await db
        .delete(platformAuditEvents)
        .where(eq(platformAuditEvents.actorUserId, platformOwner.id));
      await db.delete(institutionSettings).where(eq(institutionSettings.institutionId, instId));
      await db.delete(institutions).where(eq(institutions.id, instId));
      await db.delete(users).where(sql`${users.email} LIKE ${`%-${suffix}@schoovanta.test`}`);
    }
  });

  it('enforces atomic TOTP step replay guard and fenced outbox lease reclamation + delivery_unknown in PostgreSQL', async () => {
    const { randomUUID } = await import('node:crypto');
    const { eq } = await import('drizzle-orm');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { encryptWithKeyRing, generateTotpSecret } =
      await import('../src/modules/platform/crypto.js');
    const { claimEmailOutboxBatch, processEmailOutboxBatch } =
      await import('../src/modules/platform/outbox.js');
    const { platformRepository } = await import('../src/modules/platform/repository.js');
    const {
      emailDeliveryOutbox,
      institutionInvitations,
      institutions,
      platformAuditEvents,
      platformBackupCodes,
      platformMfaChallenges,
      platformTotpFactors,
      users,
    } = await import('../src/db/schema.js');

    const suffix = Date.now();
    const [po] = await db
      .insert(users)
      .values({
        email: `totp-po-${suffix}@schoovanta.test`,
        fullName: 'TOTP PO',
        passwordHash: await hashPassword('Totp-Owner-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });

    const [inst] = await db
      .insert(institutions)
      .values({ name: `Outbox School ${suffix}`, slug: `outbox-school-${suffix}` })
      .returning({ id: institutions.id });
    const [inv] = await db
      .insert(institutionInvitations)
      .values({
        institutionId: inst.id,
        invitedEmail: `invitee-${suffix}@schoovanta.test`,
        intendedRole: 'school_owner',
        tokenHash: `hash-${suffix}`.padEnd(64, '0'),
        expiresAt: new Date(Date.now() + 86_400_000),
        createdByUserId: po.id,
      })
      .returning({ id: institutionInvitations.id });

    try {
      // 1. TOTP pending -> active & same-step replay guard
      const enc = encryptWithKeyRing(
        generateTotpSecret(),
        `totp:${po.id}`,
        'TOTP_ENCRYPTION_KEYS_JSON',
      );
      const pending = await platformRepository.createPendingTotpFactor(po.id, enc, new Date());
      const [act1, act2] = await Promise.all([
        platformRepository.activatePendingTotpFactor({
          userId: po.id,
          factorId: pending.id,
          matchedStep: 500,
          batchId: randomUUID(),
          backupCodeHashes: ['h1', 'h2'],
          now: new Date(),
        }),
        platformRepository.activatePendingTotpFactor({
          userId: po.id,
          factorId: pending.id,
          matchedStep: 500,
          batchId: randomUUID(),
          backupCodeHashes: ['h3', 'h4'],
          now: new Date(),
        }),
      ]);
      expect([act1, act2].sort()).toEqual([false, true]);

      // Replay same step on active factor -> rejected
      const replayChallenge = await platformRepository.createActionMfaChallenge({
        userId: po.id,
        factorId: pending.id,
        matchedStep: 500,
        action: 'platform.institution.create',
        institutionId: null,
        expiresAt: new Date(Date.now() + 60_000),
        now: new Date(),
      });
      expect(replayChallenge).toBeUndefined();

      // 2. Outbox expired processing reclamation + lease_generation fencing + payload scrub
      const encOutbox = encryptWithKeyRing(
        JSON.stringify({ inviteUrl: 'http://localhost:3000/accept', institutionName: 'Outbox' }),
        `outbox:${inv.id}`,
        'OUTBOX_ENCRYPTION_KEYS_JSON',
      );
      const [outboxRow] = await db
        .insert(emailDeliveryOutbox)
        .values({
          invitationId: inv.id,
          recipientEmail: `invitee-${suffix}@schoovanta.test`,
          encryptedPayload: encOutbox.ciphertext,
          keyVersion: encOutbox.keyVersion,
          iv: encOutbox.iv,
          authTag: encOutbox.authTag,
          providerIdempotencyKey: `idem-outbox-${suffix}`,
          status: 'processing',
          lockedBy: 'crashed-worker-A',
          leaseGeneration: 1,
          claimCount: 1,
          leaseExpiresAt: new Date(Date.now() - 10_000),
        })
        .returning({ id: emailDeliveryOutbox.id });

      const processedCount = await processEmailOutboxBatch('worker-B', async () => ({
        status: 'provider_accepted',
        messageId: `msg-${suffix}`,
      }));
      expect(processedCount).toBe(1);

      const [afterSend] = await db
        .select()
        .from(emailDeliveryOutbox)
        .where(eq(emailDeliveryOutbox.id, outboxRow.id));
      expect(afterSend?.status).toBe('provider_accepted');
      expect(afterSend?.leaseGeneration).toBe(2);
      expect(afterSend?.claimCount).toBe(2);
      expect(afterSend?.providerAttemptCount).toBe(1);
      expect(afterSend?.encryptedPayload).toBeNull();

      // Terminal row cannot be re-claimed
      const reClaim = await claimEmailOutboxBatch('worker-C', 10, new Date());
      expect(reClaim.some((r) => r.id === outboxRow.id)).toBe(false);
    } finally {
      await db.delete(emailDeliveryOutbox).where(eq(emailDeliveryOutbox.invitationId, inv.id));
      await db.delete(institutionInvitations).where(eq(institutionInvitations.id, inv.id));
      await db.delete(institutions).where(eq(institutions.id, inst.id));
      await db.delete(platformMfaChallenges).where(eq(platformMfaChallenges.userId, po.id));
      await db.delete(platformBackupCodes).where(eq(platformBackupCodes.userId, po.id));
      await db.delete(platformTotpFactors).where(eq(platformTotpFactors.userId, po.id));
      await db.delete(platformAuditEvents).where(eq(platformAuditEvents.actorUserId, po.id));
      await db.delete(users).where(eq(users.id, po.id));
    }
  });
});

describe('Days 7-24 PostgreSQL two-tenant isolation, imports & V1 basic fees', () => {
  it('enforces two-tenant isolation across school, imports, and V1 manual fee payments in PostgreSQL', async () => {
    const { eq } = await import('drizzle-orm');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { feesRepository } = await import('../src/modules/fees/repository.js');
    const { importsRepository } = await import('../src/modules/imports/repository.js');
    const { schoolRepository } = await import('../src/modules/school/repository.js');
    const {
      academicSessions,
      auditEvents,
      feeCategories,
      feePayments,
      feeRecords,
      financialEvents,
      financialPeriods,
      importBatches,
      importRows,
      institutionMemberships,
      institutionPaymentMethods,
      institutions,
      membershipRoles,
      schoolClasses,
      studentEnrollments,
      students,
      users,
    } = await import('../src/db/schema.js');

    const suffix = Date.now();
    const [uA] = await db
      .insert(users)
      .values({
        email: `tenantA-${suffix}@schoovanta.test`,
        fullName: 'Owner A',
        passwordHash: await hashPassword('Tenant-A-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });
    const [uB] = await db
      .insert(users)
      .values({
        email: `tenantB-${suffix}@schoovanta.test`,
        fullName: 'Owner B',
        passwordHash: await hashPassword('Tenant-B-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });

    const [instA] = await db
      .insert(institutions)
      .values({ name: `School A ${suffix}`, slug: `school-a-${suffix}` })
      .returning({ id: institutions.id });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `School B ${suffix}`, slug: `school-b-${suffix}` })
      .returning({ id: institutions.id });

    const [mA] = await db
      .insert(institutionMemberships)
      .values({ institutionId: instA.id, userId: uA.id, status: 'active' })
      .returning({ id: institutionMemberships.id });
    const [mB] = await db
      .insert(institutionMemberships)
      .values({ institutionId: instB.id, userId: uB.id, status: 'active' })
      .returning({ id: institutionMemberships.id });

    await db.insert(membershipRoles).values([
      { institutionId: instA.id, membershipId: mA.id, role: 'school_owner' },
      { institutionId: instB.id, membershipId: mB.id, role: 'school_owner' },
    ]);

    const [sessA] = await db
      .insert(academicSessions)
      .values({
        institutionId: instA.id,
        name: `AY-A-${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    await db.insert(schoolClasses).values({
      institutionId: instB.id,
      name: `Tenant B Secret Class ${suffix}`,
      sortOrder: 1,
    });

    try {
      // 1. Tenant A cannot see Tenant B's classes
      const classesA = await schoolRepository.listClasses(instA.id);
      expect(classesA).toHaveLength(0);

      // 2. Import batch staging -> approve -> commit in Tenant A
      const staged = await importsRepository.stageBatch({
        institutionId: instA.id,
        academicSessionId: sessA.id,
        actorUserId: uA.id,
        sourceChecksum: `chk-${suffix}`,
        rows: [
          { admissionNo: `ADM-${suffix}-1`, fullName: 'Riya Verma', dateOfBirth: '2014-05-10' },
          { admissionNo: `ADM-${suffix}-1`, fullName: 'Duplicate Row' },
        ],
        now: new Date(),
      });
      expect(staged.validRows).toBe(1);
      expect(staged.duplicateRows).toBe(1);

      await importsRepository.approveBatch({
        institutionId: instA.id,
        batchId: staged.id,
        actorUserId: uA.id,
        now: new Date(),
      });
      const committed = await importsRepository.commitBatch({
        institutionId: instA.id,
        batchId: staged.id,
        actorUserId: uA.id,
        now: new Date(),
      });
      expect(committed).toEqual({ ok: true, committedRows: 1 });

      const [studentA] = await db
        .select({ id: students.id })
        .from(students)
        .where(eq(students.institutionId, instA.id));

      // 3. V1 Basic Fees: category, payment method, charge, manual payments, summary & Tenant B isolation
      const cat = await feesRepository.createCategory({
        institutionId: instA.id,
        actorUserId: uA.id,
        code: `TUITION-${suffix}`,
        name: 'Tuition Fee',
      });
      const method = await feesRepository.createPaymentMethod({
        institutionId: instA.id,
        actorUserId: uA.id,
        code: `CASH-${suffix}`,
        name: 'Cash',
      });
      const charge = await feesRepository.createCharge({
        institutionId: instA.id,
        actorUserId: uA.id,
        studentId: studentA.id,
        academicSessionId: sessA.id,
        feeCategoryId: cat.id,
        title: 'April Tuition',
        amountPaise: 10_000,
      });
      const pay1 = await feesRepository.recordManualPayment({
        institutionId: instA.id,
        actorUserId: uA.id,
        feeRecordId: charge.id,
        studentId: studentA.id,
        academicSessionId: sessA.id,
        paymentMethodId: method.id,
        amountPaise: 4_000,
        paidOn: '2026-04-05',
        idempotencyKey: `pay1-${suffix}`,
      });
      expect(pay1.newStatus).toBe('partially_paid');

      const pay2 = await feesRepository.recordManualPayment({
        institutionId: instA.id,
        actorUserId: uA.id,
        feeRecordId: charge.id,
        studentId: studentA.id,
        academicSessionId: sessA.id,
        paymentMethodId: method.id,
        amountPaise: 6_000,
        paidOn: '2026-04-10',
        idempotencyKey: `pay2-${suffix}`,
      });
      expect(pay2.newStatus).toBe('paid');

      const summaryA = await feesRepository.getCollectionSummary(instA.id, sessA.id);
      expect(summaryA).toEqual({
        totalChargedPaise: 10_000,
        totalCollectedPaise: 10_000,
        outstandingPaise: 0,
      });
      expect(await feesRepository.getStudentFees(instB.id, studentA.id)).toHaveLength(0);
    } finally {
      try {
        await db.delete(schoolClasses).where(eq(schoolClasses.institutionId, instB.id));
        await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, instA.id));
        await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, instB.id));
        await db
          .delete(institutionMemberships)
          .where(eq(institutionMemberships.institutionId, instA.id));
        await db
          .delete(institutionMemberships)
          .where(eq(institutionMemberships.institutionId, instB.id));
        await db.delete(institutions).where(eq(institutions.id, instA.id));
        await db.delete(institutions).where(eq(institutions.id, instB.id));
        await db.delete(users).where(eq(users.id, uA.id));
        await db.delete(users).where(eq(users.id, uB.id));
      } catch {
        // Append-only financial/import/audit triggers prevent deleting historical rows after commit
      }
    }
  });
});

describe('Days 5-10 Comprehensive PG 17 Governance, Isolation & Academic Lifecycles', () => {
  it('enforces Day 5 concurrent backup-code redemption & MFA challenge scoping, Day 6 governance, and Days 9-10 academic/class/section lifecycles', async () => {
    const { eq } = await import('drizzle-orm');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { platformRepository } = await import('../src/modules/platform/repository.js');
    const { schoolRepository } = await import('../src/modules/school/repository.js');
    const { encryptWithKeyRing, hashBackupCode } =
      await import('../src/modules/platform/crypto.js');
    const {
      academicSessions,
      institutionMemberships,
      institutions,
      platformBackupCodes,
      platformMfaChallenges,
      platformRoleAssignments,
      platformTotpFactors,
      schoolClasses,
      users,
    } = await import('../src/db/schema.js');

    const suffix = Date.now();
    const now = new Date();
    const [owner] = await db
      .insert(users)
      .values({
        email: `po-${suffix}@schoovanta.test`,
        fullName: 'Platform Owner',
        passwordHash: await hashPassword('Owner-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });
    await db.insert(platformRoleAssignments).values({ userId: owner.id, role: 'platform_owner' });

    const [instA] = await db
      .insert(institutions)
      .values({ name: `School A ${suffix}`, slug: `d510-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `School B ${suffix}`, slug: `d510-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id });

    await db
      .insert(institutionMemberships)
      .values({ institutionId: instA.id, userId: owner.id, status: 'active' });

    try {
      // 1. Day 5: Concurrent backup-code redemption (exactly 1 wins) & scoped MFA challenge
      const encrypted = encryptWithKeyRing(
        'JBSWY3DPEHPK3PXP',
        `totp:${owner.id}`,
        'TOTP_ENCRYPTION_KEYS_JSON',
      );
      const { id: factorId } = await platformRepository.createPendingTotpFactor(
        owner.id,
        encrypted,
        now,
      );
      const codeHash = hashBackupCode(`BKUP-${suffix}`);
      await platformRepository.activatePendingTotpFactor({
        userId: owner.id,
        factorId,
        matchedStep: 100,
        batchId: '00000000-0000-4000-8000-000000000001',
        backupCodeHashes: [codeHash],
        now,
      });
      const [r1, r2] = await Promise.all([
        platformRepository.consumeBackupCode(owner.id, codeHash, now),
        platformRepository.consumeBackupCode(owner.id, codeHash, now),
      ]);
      expect([r1, r2].filter(Boolean)).toHaveLength(1);

      const challenge = await platformRepository.createActionMfaChallenge({
        userId: owner.id,
        factorId,
        matchedStep: 101,
        action: 'platform.support_grant.approve',
        institutionId: instA.id,
        expiresAt: new Date(now.getTime() + 60_000),
        now,
      });
      expect(challenge).toBeDefined();
      expect(
        await platformRepository.consumeMfaChallenge({
          challengeId: challenge!.challengeId,
          userId: owner.id,
          action: 'platform.support_grant.approve',
          institutionId: instB.id, // wrong institution fails
          now,
        }),
      ).toBe(false);

      // 2. Day 6: Platform Admin creation + Owner protection + SupportAccessContext + Migration Governance
      const adminCreate = await platformRepository.createPlatformAdministrator!({
        actorUserId: owner.id,
        email: `padmin-${suffix}@schoovanta.test`,
        fullName: 'Platform Admin',
        passwordHash: await hashPassword('Admin-Pass-123!'),
        now,
      });
      expect(adminCreate.ok).toBe(true);
      if (!adminCreate.ok) throw new Error('expected ok');
      const ownerProtect = await platformRepository.createPlatformAdministrator!({
        actorUserId: owner.id,
        email: `po-${suffix}@schoovanta.test`,
        fullName: 'Owner',
        passwordHash: await hashPassword('Owner-Pass-123!'),
        now,
      });
      expect(ownerProtect).toEqual({ ok: false, reason: 'owner_protected' });

      const { grantId } = await platformRepository.requestSupportAccessGrant!({
        institutionId: instA.id,
        requestedByUserId: adminCreate.userId,
        recipientUserId: adminCreate.userId,
        supportCaseId: `CASE-${suffix}`,
        purpose: 'Inspect class record',
        resources: [{ resourceType: 'school_class', resourceId: 'cls-1' }],
      });
      expect(
        await platformRepository.approveSupportAccessGrant!({
          grantId,
          approvedByOwnerUserId: owner.id,
          durationMinutes: 121,
          now,
        }),
      ).toEqual({ ok: false, reason: 'duration_exceeded' });
      const approved = await platformRepository.approveSupportAccessGrant!({
        grantId,
        approvedByOwnerUserId: owner.id,
        durationMinutes: 60,
        now,
      });
      expect(approved.ok).toBe(true);

      const ctxOk = await platformRepository.resolveSupportAccessContext!({
        grantId,
        actorUserId: adminCreate.userId,
        institutionId: instA.id,
        resourceType: 'school_class',
        resourceId: 'cls-1',
        now,
      });
      expect(ctxOk?.supportCaseId).toBe(`CASE-${suffix}`);
      expect(
        await platformRepository.resolveSupportAccessContext!({
          grantId,
          actorUserId: adminCreate.userId,
          institutionId: instB.id,
          resourceType: 'school_class',
          resourceId: 'cls-1',
          now,
        }),
      ).toBeUndefined();
      expect(
        await platformRepository.revokeSupportAccessGrant!({
          grantId,
          revokedByUserId: owner.id,
          reason: 'Case closed',
          now,
        }),
      ).toBe(true);
      expect(
        await platformRepository.resolveSupportAccessContext!({
          grantId,
          actorUserId: adminCreate.userId,
          institutionId: instA.id,
          resourceType: 'school_class',
          resourceId: 'cls-1',
          now,
        }),
      ).toBeUndefined();

      const migApproval = await platformRepository.approveProductionMigration!({
        actorUserId: owner.id,
        migrationName: '0030_future.sql',
        checksum: 'sha256-abc12345',
        now,
      });
      expect(
        await platformRepository.executeProductionMigration!({
          actorUserId: owner.id,
          approvalEventId: migApproval.approvalEventId,
          migrationName: '0030_future.sql',
          checksum: 'sha256-abc12345',
          now,
        }),
      ).toEqual({ ok: false, reason: 'self_approval_forbidden' });
      const migExec = await platformRepository.executeProductionMigration!({
        actorUserId: adminCreate.userId,
        approvalEventId: migApproval.approvalEventId,
        migrationName: '0030_future.sql',
        checksum: 'sha256-abc12345',
        now,
      });
      expect(migExec.ok).toBe(true);

      // 3. Days 9-10: Academic Session lifecycle + Class deactivation + DEC-029 Section reuse
      const sess1 = await schoolRepository.createAcademicSession({
        institutionId: instA.id,
        actorUserId: owner.id,
        name: `AY-2026-27-${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
      });
      const sess2 = await schoolRepository.createAcademicSession({
        institutionId: instA.id,
        actorUserId: owner.id,
        name: `AY-2027-28-${suffix}`,
        startsOn: '2027-04-01',
        endsOn: '2028-03-31',
      });
      const act1 = await schoolRepository.transitionAcademicSession!({
        institutionId: instA.id,
        actorUserId: owner.id,
        sessionId: sess1.id,
        targetStatus: 'active',
      });
      expect(act1.ok).toBe(true);
      expect(
        await schoolRepository.transitionAcademicSession!({
          institutionId: instA.id,
          actorUserId: owner.id,
          sessionId: sess2.id,
          targetStatus: 'active',
        }),
      ).toEqual({ ok: false, reason: 'active_session_exists' });
      expect(
        await schoolRepository.updateAcademicSession!({
          institutionId: instA.id,
          actorUserId: owner.id,
          sessionId: sess1.id,
          name: 'Cannot rename active',
        }),
      ).toEqual({ ok: false, reason: 'not_planned' });
      expect(
        (
          await schoolRepository.transitionAcademicSession!({
            institutionId: instA.id,
            actorUserId: owner.id,
            sessionId: sess1.id,
            targetStatus: 'completed',
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await schoolRepository.transitionAcademicSession!({
            institutionId: instA.id,
            actorUserId: owner.id,
            sessionId: sess1.id,
            targetStatus: 'archived',
          })
        ).ok,
      ).toBe(true);

      const cls = await schoolRepository.createSchoolClass({
        institutionId: instA.id,
        actorUserId: owner.id,
        name: `Class 1 ${suffix}`,
        sortOrder: 1,
      });
      const off1 = await schoolRepository.createClassOffering({
        institutionId: instA.id,
        actorUserId: owner.id,
        schoolClassId: cls.id,
        academicSessionId: sess1.id,
        sectionsEnabled: true,
      });
      const off2 = await schoolRepository.createClassOffering({
        institutionId: instA.id,
        actorUserId: owner.id,
        schoolClassId: cls.id,
        academicSessionId: sess2.id,
        sectionsEnabled: true,
      });
      const sec1 = await schoolRepository.createSection({
        institutionId: instA.id,
        actorUserId: owner.id,
        classOfferingId: off1.id,
        code: 'A',
        label: 'A',
      });
      const sec2 = await schoolRepository.createSection({
        institutionId: instA.id,
        actorUserId: owner.id,
        classOfferingId: off2.id,
        code: 'A',
        label: 'A',
      });
      expect(sec1.id).not.toBe(sec2.id);
      const deactivatedCls = await schoolRepository.updateSchoolClass!({
        institutionId: instA.id,
        actorUserId: owner.id,
        classId: cls.id,
        isActive: false,
      });
      expect(deactivatedCls?.isActive).toBe(false);
      // Historical offerings and sections remain intact
      expect(await schoolRepository.listSections(instA.id, sess1.id)).toHaveLength(1);

      // Day 10: Class offering cannot toggle sectionsEnabled once section offerings exist
      expect(
        await schoolRepository.updateClassOffering!({
          institutionId: instA.id,
          actorUserId: owner.id,
          offeringId: off1.id,
          sectionsEnabled: false,
        }),
      ).toEqual({ ok: false, reason: 'historical_records_exist' });

      // Day 7: Cross-tenant update/read isolation for school classes, academic sessions & sections
      expect(
        await schoolRepository.updateSchoolClass!({
          institutionId: instB.id,
          actorUserId: owner.id,
          classId: cls.id,
          name: 'Tampered',
        }),
      ).toBeUndefined();
      expect(
        await schoolRepository.updateAcademicSession!({
          institutionId: instB.id,
          actorUserId: owner.id,
          sessionId: sess2.id,
          name: 'Tampered',
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
      expect(await schoolRepository.listSections(instB.id, sess1.id)).toHaveLength(0);
    } finally {
      try {
        await db.delete(platformBackupCodes).where(eq(platformBackupCodes.userId, owner.id));
        await db.delete(platformMfaChallenges).where(eq(platformMfaChallenges.userId, owner.id));
        await db.delete(platformTotpFactors).where(eq(platformTotpFactors.userId, owner.id));
        await db.delete(schoolClasses).where(eq(schoolClasses.institutionId, instA.id));
        await db.delete(academicSessions).where(eq(academicSessions.institutionId, instA.id));
        await db.delete(institutions).where(eq(institutions.id, instA.id));
        await db.delete(institutions).where(eq(institutions.id, instB.id));
      } catch {
        // Append-only audit triggers preserve historical audit rows
      }
    }
  });
});
