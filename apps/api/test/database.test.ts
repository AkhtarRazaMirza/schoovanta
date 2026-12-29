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

  it('installs cancellation-aware teacher assignment history and overlap protection', async () => {
    const result = await db.execute(sql`
      SELECT
        pg_get_constraintdef(c.oid) AS definition,
        EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'teacher_assignments'
            AND column_name = 'cancelled_at'
        ) AS has_cancelled_at,
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'teacher_assignments' AND column_name = 'archived_at'
        ) AS has_archived_at,
        EXISTS (
          SELECT 1
          FROM pg_trigger
          WHERE tgname = 'teacher_assignment_canceller_membership_guard'
            AND NOT tgisinternal
        ) AS has_canceller_membership_guard,
        EXISTS (
          SELECT 1 FROM pg_trigger WHERE tgname = 'teacher_assignment_archiver_membership_guard' AND NOT tgisinternal
        ) AS has_archiver_membership_guard
      FROM pg_constraint c
      WHERE c.conname = 'teacher_assignment_no_overlapping_same_teacher_scope'
    `);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      has_cancelled_at: true,
      has_canceller_membership_guard: true,
      has_archived_at: true,
      has_archiver_membership_guard: true,
    });
    expect(String(result.rows[0]?.definition)).toContain('cancelled_at IS NULL');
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
    const { and, eq } = await import('drizzle-orm');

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
    const { and, eq } = await import('drizzle-orm');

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
      // 1st owner accepts -> institution becomes active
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
      expect(afterFirst?.status).toBe('active');

      // Optional 2nd owner can accept after activation without changing institution status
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

      // Revoking Owner 1 membership leaves the other active owner in place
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
          institutionStatus: 'active',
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
      // A single School Owner invitation is sufficient to activate a new institution.
      const singleOwnerSuffix = `${suffix}-single`;
      const singleOwnerToken = createInvitationToken();
      const singleOwnerInvitationId = randomUUID();
      const singleOwner = await institutionsRepository.createOnboardingInstitution({
        actorUserId: platformOwner.id,
        name: `Single Owner School ${suffix}`,
        slug: `single-owner-school-${suffix}`,
        timezone: 'Asia/Kolkata',
        locale: 'en-IN',
        currency: 'INR',
        invitations: [
          {
            id: singleOwnerInvitationId,
            email: `single-owner-${singleOwnerSuffix}@schoovanta.test`,
            tokenHash: hashInvitationToken(singleOwnerToken),
            encryptedOutbox: encryptWithKeyRing(
              JSON.stringify({ inviteUrl: 'http://localhost:3000/accept', institutionName: 'S' }),
              `outbox:${singleOwnerInvitationId}`,
              'OUTBOX_ENCRYPTION_KEYS_JSON',
            ),
            providerIdempotencyKey: `idem-single-${suffix}`,
          },
        ],
        now: new Date(),
      });
      expect(singleOwner.ok).toBe(true);
      if (singleOwner.ok) {
        const acceptedSingleOwner = await authRepository.acceptInvitation!(
          hashInvitationToken(singleOwnerToken),
          new Date(),
          undefined,
          {
            fullName: 'Single Owner',
            passwordHash: await hashPassword('Single-Owner-Pass-123!'),
          },
        );
        expect(acceptedSingleOwner.status).toBe('accepted');
        const [singleOwnerInstitution] = await db
          .select({ status: institutions.status })
          .from(institutions)
          .where(eq(institutions.id, singleOwner.institutionId));
        expect(singleOwnerInstitution?.status).toBe('active');
        await db
          .delete(emailDeliveryOutbox)
          .where(
            sql`${emailDeliveryOutbox.invitationId} IN (SELECT id FROM institution_invitations WHERE institution_id = ${singleOwner.institutionId})`,
          );
        await db
          .delete(institutionOwnerSeats)
          .where(eq(institutionOwnerSeats.institutionId, singleOwner.institutionId));
        await db
          .delete(membershipRoles)
          .where(eq(membershipRoles.institutionId, singleOwner.institutionId));
        await db
          .delete(institutionMemberships)
          .where(eq(institutionMemberships.institutionId, singleOwner.institutionId));
        await db
          .delete(institutionInvitations)
          .where(eq(institutionInvitations.institutionId, singleOwner.institutionId));
        await db
          .delete(auditEvents)
          .where(eq(auditEvents.institutionId, singleOwner.institutionId));
        await db
          .delete(platformAuditEvents)
          .where(eq(platformAuditEvents.institutionId, singleOwner.institutionId));
        await db
          .delete(institutionSettings)
          .where(eq(institutionSettings.institutionId, singleOwner.institutionId));
        await db.delete(institutions).where(eq(institutions.id, singleOwner.institutionId));
        await db
          .delete(users)
          .where(eq(users.email, `single-owner-${singleOwnerSuffix}@schoovanta.test`));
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

  it('rejects a School Owner invitation without its matching owner seat before creating an account', async () => {
    const { randomUUID } = await import('node:crypto');
    const { eq } = await import('drizzle-orm');
    const { authRepository } = await import('../src/modules/auth/repository.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { institutionInvitations, institutions, users } = await import('../src/db/schema.js');

    const suffix = randomUUID();
    const ownerEmail = 'orphan-owner-' + suffix + '@schoovanta.test';
    const tokenHash = randomUUID().replaceAll('-', '').padEnd(64, '0');
    const [actor] = await db
      .insert(users)
      .values({
        email: 'orphan-actor-' + suffix + '@schoovanta.test',
        fullName: 'Test Platform Owner',
        passwordHash: await hashPassword('Orphan-Actor-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });
    const [institution] = await db
      .insert(institutions)
      .values({
        name: 'Orphan Owner School ' + suffix,
        slug: 'orphan-owner-school-' + suffix,
        status: 'onboarding_pending',
      })
      .returning({ id: institutions.id });
    const [invitation] = await db
      .insert(institutionInvitations)
      .values({
        institutionId: institution.id,
        invitedEmail: ownerEmail,
        intendedRole: 'school_owner',
        tokenHash,
        expiresAt: new Date(Date.now() + 60_000),
        createdByUserId: actor.id,
      })
      .returning({ id: institutionInvitations.id });

    try {
      const result = await authRepository.acceptInvitation!(tokenHash, new Date(), undefined, {
        fullName: 'Orphan Owner',
        passwordHash: await hashPassword('Orphan-Owner-Pass-123!'),
      });

      expect(result).toEqual({ status: 'owner_seat_conflict' });
      const [unexpectedUser] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, ownerEmail));
      expect(unexpectedUser).toBeUndefined();
    } finally {
      await db.delete(institutionInvitations).where(eq(institutionInvitations.id, invitation.id));
      await db.delete(institutions).where(eq(institutions.id, institution.id));
      await db.delete(users).where(eq(users.id, actor.id));
    }
  });

  it('enforces atomic TOTP step replay guard and fenced outbox lease reclamation + delivery_unknown in PostgreSQL', async () => {
    const { randomUUID } = await import('node:crypto');
    const { and, eq } = await import('drizzle-orm');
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
    const { and, eq } = await import('drizzle-orm');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { feesRepository } = await import('../src/modules/fees/repository.js');
    const { importsRepository } = await import('../src/modules/imports/repository.js');
    const { attendanceRepository } = await import('../src/modules/attendance/repository.js');
    const { institutionsRepository } = await import('../src/modules/institutions/repository.js');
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
    const { and, eq } = await import('drizzle-orm');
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

      // 2. Platform Owner-only V1 support access and migration governance.
      const [supportActor] = await db
        .insert(users)
        .values({
          email: `powner-support-${suffix}@schoovanta.test`,
          fullName: 'Platform Owner Support Operator',
          passwordHash: await hashPassword('Owner-Support-Pass-123!'),
          isActive: true,
        })
        .returning({ id: users.id });
      await db
        .insert(platformRoleAssignments)
        .values({ userId: supportActor.id, role: 'platform_owner' });

      const { grantId } = await platformRepository.requestSupportAccessGrant!({
        institutionId: instA.id,
        requestedByUserId: supportActor.id,
        recipientUserId: supportActor.id,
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
        actorUserId: supportActor.id,
        institutionId: instA.id,
        supportCaseId: `CASE-${suffix}`,
        resourceType: 'school_class',
        resourceId: 'cls-1',
        now,
      });
      expect(ctxOk?.supportCaseId).toBe(`CASE-${suffix}`);
      expect(
        await platformRepository.resolveSupportAccessContext!({
          grantId,
          actorUserId: supportActor.id,
          institutionId: instB.id,
          supportCaseId: `CASE-${suffix}`,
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
          actorUserId: supportActor.id,
          institutionId: instA.id,
          supportCaseId: `CASE-${suffix}`,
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
        actorUserId: supportActor.id,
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

describe('Day 6 PG 17 Seeded Platform RBAC, Emergency Suspension, SupportAccessContext & Migration Governance', () => {
  it('enforces seeded platform permissions, school-role separation, suspension notifications, immutable SupportAccessContext, and single-use migration governance', async () => {
    const { and, eq } = await import('drizzle-orm');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { platformRepository } = await import('../src/modules/platform/repository.js');
    const {
      institutionMemberships,
      institutions,
      membershipRoles,
      platformRoleAssignments,
      securityNotificationOutbox,
      users,
    } = await import('../src/db/schema.js');

    await seedPermissions();

    const suffix = Date.now();
    const now = new Date();
    const [owner] = await db
      .insert(users)
      .values({
        email: `d6-po-${suffix}@schoovanta.test`,
        fullName: 'Day 6 Platform Owner',
        passwordHash: await hashPassword('Owner-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });
    const [schoolUser] = await db
      .insert(users)
      .values({
        email: `d6-so-${suffix}@schoovanta.test`,
        fullName: 'Day 6 School Owner',
        passwordHash: await hashPassword('School-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });

    await db.insert(platformRoleAssignments).values({ userId: owner.id, role: 'platform_owner' });
    const [legacyAdministrator] = await db
      .insert(users)
      .values({
        email: `d6-legacy-admin-${suffix}@schoovanta.test`,
        fullName: 'Legacy Platform Role Record',
        passwordHash: await hashPassword('Legacy-Role-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });
    await db
      .insert(platformRoleAssignments)
      .values({ userId: legacyAdministrator.id, role: 'platform_administrator' });

    const platformOwnerId = owner.id;

    const [instA] = await db
      .insert(institutions)
      .values({ name: `D6 School A ${suffix}`, slug: `d6-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `D6 School B ${suffix}`, slug: `d6-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id });

    const [mem] = await db
      .insert(institutionMemberships)
      .values({ institutionId: instA.id, userId: schoolUser.id, status: 'active' })
      .returning({ id: institutionMemberships.id });
    await db
      .insert(membershipRoles)
      .values({ institutionId: instA.id, membershipId: mem.id, role: 'school_owner' });

    try {
      // 1. Seeded platform RBAC & separation from school membership
      expect(
        await platformRepository.hasPlatformPermission!(owner.id, 'platform.school.restore'),
      ).toBe(true);
      expect(
        await platformRepository.hasPlatformPermission!(platformOwnerId, 'platform.school.suspend'),
      ).toBe(true);
      expect(
        await platformRepository.hasPlatformPermission!(
          platformOwnerId,
          'platform.support.request',
        ),
      ).toBe(true);
      expect(
        await platformRepository.hasPlatformPermission!(
          platformOwnerId,
          'platform.migration.execute_approved',
        ),
      ).toBe(true);
      expect(
        await platformRepository.hasPlatformPermission!(platformOwnerId, 'platform.school.restore'),
      ).toBe(true);
      expect(
        await platformRepository.hasPlatformPermission!(schoolUser.id, 'platform.school.suspend'),
      ).toBe(false);
      expect(await platformRepository.hasPlatformRole(schoolUser.id, 'platform_owner')).toBe(false);
      expect(
        await platformRepository.hasPlatformPermission!(
          legacyAdministrator.id,
          'platform.school.suspend',
        ),
      ).toBe(false);

      // 2. Emergency suspension notifies Platform Owner & Owner restores
      expect(
        await platformRepository.suspendInstitution!({
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          reason: 'Suspected credential compromise',
          incidentRef: `INC-${suffix}`,
          now,
        }),
      ).toBe('suspended');
      const ownerAlerts = await db
        .select({ eventType: securityNotificationOutbox.eventType })
        .from(securityNotificationOutbox)
        .where(eq(securityNotificationOutbox.userId, owner.id));
      expect(ownerAlerts.some((a) => a.eventType === 'platform.school.emergency_suspended')).toBe(
        true,
      );
      expect(
        await platformRepository.restoreInstitution!({
          actorUserId: owner.id,
          institutionId: instA.id,
          reason: 'Containment verified',
          now,
        }),
      ).toEqual({ ok: true, status: 'restricted' });

      // 3. SupportAccessContext immutability, case/recipient/institution/expiry/revocation/write approval
      const { grantId } = await platformRepository.requestSupportAccessGrant!({
        institutionId: instA.id,
        requestedByUserId: platformOwnerId,
        recipientUserId: platformOwnerId,
        supportCaseId: `CASE-D6-${suffix}`,
        purpose: 'Investigate attendance discrepancy',
        resources: [{ resourceType: 'attendance_session', resourceId: 'att-1' }],
      });
      await platformRepository.approveSupportAccessGrant!({
        grantId,
        approvedByOwnerUserId: owner.id,
        durationMinutes: 60,
        now,
      });

      const ctx = await platformRepository.resolveSupportAccessContext!({
        grantId,
        actorUserId: platformOwnerId,
        institutionId: instA.id,
        supportCaseId: `CASE-D6-${suffix}`,
        resourceType: 'attendance_session',
        resourceId: 'att-1',
        now,
      });
      expect(ctx).toBeDefined();
      expect(Object.isFrozen(ctx)).toBe(true);

      // Fails closed on missing/empty case, wrong case, wrong recipient, wrong institution, and expiry
      expect(
        await platformRepository.resolveSupportAccessContext!({
          grantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: '',
          resourceType: 'attendance_session',
          resourceId: 'att-1',
          now,
        }),
      ).toBeUndefined();
      expect(
        await platformRepository.resolveSupportAccessContext!({
          grantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: 'WRONG-CASE',
          resourceType: 'attendance_session',
          resourceId: 'att-1',
          now,
        }),
      ).toBeUndefined();
      expect(
        await platformRepository.resolveSupportAccessContext!({
          grantId,
          actorUserId: schoolUser.id,
          institutionId: instA.id,
          supportCaseId: `CASE-D6-${suffix}`,
          resourceType: 'attendance_session',
          resourceId: 'att-1',
          now,
        }),
      ).toBeUndefined();
      expect(
        await platformRepository.resolveSupportAccessContext!({
          grantId,
          actorUserId: platformOwnerId,
          institutionId: instB.id,
          supportCaseId: `CASE-D6-${suffix}`,
          resourceType: 'attendance_session',
          resourceId: 'att-1',
          now,
        }),
      ).toBeUndefined();
      expect(
        await platformRepository.resolveSupportAccessContext!({
          grantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: `CASE-D6-${suffix}`,
          resourceType: 'attendance_session',
          resourceId: 'att-1',
          now: new Date(now.getTime() + 61 * 60_000),
        }),
      ).toBeUndefined();

      // Approve write rejects recipient mismatch and out-of-scope resource
      expect(
        await platformRepository.approveSupportWriteAction!({
          grantId,
          institutionId: instA.id,
          resourceType: 'attendance_session',
          resourceId: 'att-1',
          actionCode: 'attendance.reopen',
          requestedByUserId: schoolUser.id,
          approvedByOwnerUserId: owner.id,
          requestReason: 'Mismatch recipient',
          decisionReason: 'Should fail',
          now,
        }),
      ).toBeUndefined();

      // Runtime support-enabled service boundary: read attendance_session & write institution_settings
      const {
        academicSessions: acSessionsTable,
        attendanceSessions: attSessionsTable,
        classOfferings: classOffTable,
        institutionSettings: instSettingsTable,
        schoolClasses: schoolClassesTable,
      } = await import('../src/db/schema.js');
      await db.insert(instSettingsTable).values({ institutionId: instA.id });
      const [sessRow] = await db
        .insert(acSessionsTable)
        .values({
          institutionId: instA.id,
          name: `AY-D6-${suffix}`,
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          status: 'active',
        })
        .returning({ id: acSessionsTable.id });
      const [clsRow] = await db
        .insert(schoolClassesTable)
        .values({ institutionId: instA.id, name: `D6 Class ${suffix}`, sortOrder: 1 })
        .returning({ id: schoolClassesTable.id });
      const [offRow] = await db
        .insert(classOffTable)
        .values({
          institutionId: instA.id,
          schoolClassId: clsRow.id,
          academicSessionId: sessRow.id,
          sectionsEnabled: false,
        })
        .returning({ id: classOffTable.id });
      const [attRow] = await db
        .insert(attSessionsTable)
        .values({
          institutionId: instA.id,
          classOfferingId: offRow.id,
          schoolClassId: clsRow.id,
          academicSessionId: sessRow.id,
          sectionsEnabled: false,
          attendanceDate: '2026-04-15',
          status: 'draft',
        })
        .returning({ id: attSessionsTable.id });
      await db
        .update(attSessionsTable)
        .set({
          status: 'submitted',
          submittedByUserId: schoolUser.id,
          submittedAt: now,
        })
        .where(eq(attSessionsTable.id, attRow.id));

      const { grantId: svcGrantId } = await platformRepository.requestSupportAccessGrant!({
        institutionId: instA.id,
        requestedByUserId: platformOwnerId,
        recipientUserId: platformOwnerId,
        supportCaseId: `CASE-SVC-${suffix}`,
        purpose: 'Support read attendance session and patch institution settings',
        resources: [
          { resourceType: 'attendance_session', resourceId: attRow.id },
          { resourceType: 'institution_settings', resourceId: instA.id },
        ],
      });
      await platformRepository.approveSupportAccessGrant!({
        grantId: svcGrantId,
        approvedByOwnerUserId: owner.id,
        durationMinutes: 30,
        now,
      });

      // Service denies wrong case and unapproved write
      expect(
        await platformRepository.readAttendanceSessionWithSupportContext!({
          grantId: svcGrantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: 'WRONG-CASE',
          sessionId: attRow.id,
          requestId: `req-${suffix}-1`,
          now,
        }),
      ).toEqual({ ok: false, reason: 'support_access_denied' });
      expect(
        await platformRepository.updateInstitutionSettingsWithSupportContext!({
          grantId: svcGrantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: `CASE-SVC-${suffix}`,
          excusedEnabled: true,
          reason: 'Unapproved write attempt',
          requestId: `req-${suffix}-2`,
          now,
        }),
      ).toEqual({ ok: false, reason: 'write_approval_required' });

      // Valid support read succeeds and propagates server requestId into SupportAccessContext & audit
      const readOk = await platformRepository.readAttendanceSessionWithSupportContext!({
        grantId: svcGrantId,
        actorUserId: platformOwnerId,
        institutionId: instA.id,
        supportCaseId: `CASE-SVC-${suffix}`,
        sessionId: attRow.id,
        requestId: `req-${suffix}-3`,
        now,
      });
      expect(readOk.ok).toBe(true);
      if (readOk.ok) {
        expect(readOk.supportContext.requestId).toBe(`req-${suffix}-3`);
        expect(Object.isFrozen(readOk.supportContext)).toBe(true);
      }

      // Owner approves write -> service atomically consumes approval, propagates requestId, and updates settings; replay denied
      await platformRepository.approveSupportWriteAction!({
        grantId: svcGrantId,
        institutionId: instA.id,
        resourceType: 'institution_settings',
        resourceId: instA.id,
        actionCode: 'institution.settings.support_patch',
        requestedByUserId: platformOwnerId,
        approvedByOwnerUserId: owner.id,
        requestReason: 'Enable excused status for school',
        decisionReason: 'Approved one-time settings patch',
        now,
      });
      const writeOk = await platformRepository.updateInstitutionSettingsWithSupportContext!({
        grantId: svcGrantId,
        actorUserId: platformOwnerId,
        institutionId: instA.id,
        supportCaseId: `CASE-SVC-${suffix}`,
        excusedEnabled: true,
        reason: 'Approved support settings patch',
        requestId: `req-${suffix}-4`,
        now,
      });
      expect(writeOk.ok).toBe(true);
      if (writeOk.ok) {
        expect(writeOk.supportContext.requestId).toBe(`req-${suffix}-4`);
        expect(Object.isFrozen(writeOk.supportContext)).toBe(true);
      }
      const { auditEvents: instAuditTable, platformAuditEvents: platAuditTable } =
        await import('../src/db/schema.js');
      const svcAuditRows = await db
        .select({
          action: platAuditTable.action,
          institutionId: platAuditTable.institutionId,
          supportAccessGrantId: platAuditTable.supportAccessGrantId,
          metadata: platAuditTable.metadata,
        })
        .from(platAuditTable)
        .where(eq(platAuditTable.supportAccessGrantId, svcGrantId));
      expect(
        svcAuditRows.some(
          (r) =>
            r.action === 'platform.support_read.attendance_session' &&
            r.institutionId === instA.id &&
            r.supportAccessGrantId === svcGrantId &&
            (r.metadata as { requestId?: string }).requestId === `req-${suffix}-3`,
        ),
      ).toBe(true);
      expect(
        svcAuditRows.some(
          (r) =>
            r.action === 'platform.support_write.institution_settings' &&
            r.institutionId === instA.id &&
            r.supportAccessGrantId === svcGrantId &&
            (r.metadata as { requestId?: string }).requestId === `req-${suffix}-4`,
        ),
      ).toBe(true);

      const instAuditRows = await db
        .select({
          actorUserId: instAuditTable.actorUserId,
          institutionId: instAuditTable.institutionId,
          action: instAuditTable.action,
          metadata: instAuditTable.metadata,
        })
        .from(instAuditTable)
        .where(eq(instAuditTable.institutionId, instA.id));
      const supportPatchAudit = instAuditRows.find(
        (r) =>
          r.action === 'institution.settings.support_patch' &&
          (r.metadata as { requestId?: string }).requestId === `req-${suffix}-4`,
      );
      expect(supportPatchAudit).toBeDefined();
      expect(supportPatchAudit?.actorUserId).toBeNull();
      expect(
        (supportPatchAudit?.metadata as { supportActorUserId?: string }).supportActorUserId,
      ).toBe(platformOwnerId);
      expect(
        (supportPatchAudit?.metadata as { supportAccessGrantId?: string }).supportAccessGrantId,
      ).toBe(svcGrantId);

      // Generated requestId fallback when requestId is omitted/empty: identical in context & both audit tables
      await platformRepository.approveSupportWriteAction!({
        grantId: svcGrantId,
        institutionId: instA.id,
        resourceType: 'institution_settings',
        resourceId: instA.id,
        actionCode: 'institution.settings.support_patch',
        requestedByUserId: platformOwnerId,
        approvedByOwnerUserId: owner.id,
        requestReason: 'Verify generated requestId propagation',
        decisionReason: 'Approved generated requestId test',
        now,
      });
      const generatedReqWrite =
        await platformRepository.updateInstitutionSettingsWithSupportContext!({
          grantId: svcGrantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: `CASE-SVC-${suffix}`,
          excusedEnabled: false,
          reason: 'Write without caller requestId',
          requestId: '',
          now,
        });
      expect(generatedReqWrite.ok).toBe(true);
      if (generatedReqWrite.ok) {
        const genId = generatedReqWrite.supportContext.requestId;
        expect(genId).toMatch(/^[0-9a-f-]{36}$/i);
        const [genInstAudit] = await db
          .select({ metadata: instAuditTable.metadata })
          .from(instAuditTable)
          .where(eq(instAuditTable.institutionId, instA.id))
          .then((rows) =>
            rows.filter((r) => (r.metadata as { requestId?: string }).requestId === genId),
          );
        const [genPlatAudit] = await db
          .select({ metadata: platAuditTable.metadata })
          .from(platAuditTable)
          .where(eq(platAuditTable.supportAccessGrantId, svcGrantId))
          .then((rows) =>
            rows.filter((r) => (r.metadata as { requestId?: string }).requestId === genId),
          );
        expect((genInstAudit?.metadata as { requestId?: string } | undefined)?.requestId).toBe(
          genId,
        );
        expect((genPlatAudit?.metadata as { requestId?: string } | undefined)?.requestId).toBe(
          genId,
        );
      }
      expect(
        await platformRepository.updateInstitutionSettingsWithSupportContext!({
          grantId: svcGrantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: `CASE-SVC-${suffix}`,
          excusedEnabled: false,
          reason: 'Replay write attempt',
          requestId: `req-${suffix}-5`,
          now,
        }),
      ).toEqual({ ok: false, reason: 'write_approval_required' });

      // Grant-revocation / read & write race: revoked grant cannot complete read or write
      await platformRepository.approveSupportWriteAction!({
        grantId: svcGrantId,
        institutionId: instA.id,
        resourceType: 'institution_settings',
        resourceId: instA.id,
        actionCode: 'institution.settings.support_patch',
        requestedByUserId: platformOwnerId,
        approvedByOwnerUserId: owner.id,
        requestReason: 'Prepare write before revocation race',
        decisionReason: 'Approved before revocation',
        now,
      });
      await Promise.all([
        platformRepository.revokeSupportAccessGrant!({
          grantId: svcGrantId,
          revokedByUserId: owner.id,
          reason: 'Revoked during read/write race',
          now,
        }),
        platformRepository.readAttendanceSessionWithSupportContext!({
          grantId: svcGrantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: `CASE-SVC-${suffix}`,
          sessionId: attRow.id,
          requestId: `req-${suffix}-6a`,
          now,
        }),
        platformRepository.updateInstitutionSettingsWithSupportContext!({
          grantId: svcGrantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: `CASE-SVC-${suffix}`,
          excusedEnabled: false,
          reason: 'Concurrent write during revocation',
          requestId: `req-${suffix}-6b`,
          now,
        }),
      ]);
      expect(
        await platformRepository.readAttendanceSessionWithSupportContext!({
          grantId: svcGrantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: `CASE-SVC-${suffix}`,
          sessionId: attRow.id,
          requestId: `req-${suffix}-7a`,
          now,
        }),
      ).toEqual({ ok: false, reason: 'support_access_denied' });
      expect(
        await platformRepository.updateInstitutionSettingsWithSupportContext!({
          grantId: svcGrantId,
          actorUserId: platformOwnerId,
          institutionId: instA.id,
          supportCaseId: `CASE-SVC-${suffix}`,
          excusedEnabled: false,
          reason: 'Post-revocation write must fail closed',
          requestId: `req-${suffix}-7b`,
          now,
        }),
      ).toEqual({ ok: false, reason: 'support_access_denied' });

      // 4. Migration approval is single-use and concurrent execution allows exactly 1 winner
      const migApproval = await platformRepository.approveProductionMigration!({
        actorUserId: owner.id,
        migrationName: `0030_d6_${suffix}.sql`,
        checksum: 'sha256-d6-checksum',
        now,
      });
      const [migrationExecutor] = await db
        .insert(users)
        .values({
          email: `d6-powner-exec-${suffix}@schoovanta.test`,
          fullName: 'Day 6 Platform Owner Executor',
          passwordHash: await hashPassword('Owner-Executor-Pass-123!'),
          isActive: true,
        })
        .returning({ id: users.id });
      await db
        .insert(platformRoleAssignments)
        .values({ userId: migrationExecutor.id, role: 'platform_owner' });
      const [m1, m2] = await Promise.all([
        platformRepository.executeProductionMigration!({
          actorUserId: migrationExecutor.id,
          approvalEventId: migApproval.approvalEventId,
          migrationName: `0030_d6_${suffix}.sql`,
          checksum: 'sha256-d6-checksum',
          now,
        }),
        platformRepository.executeProductionMigration!({
          actorUserId: migrationExecutor.id,
          approvalEventId: migApproval.approvalEventId,
          migrationName: `0030_d6_${suffix}.sql`,
          checksum: 'sha256-d6-checksum',
          now,
        }),
      ]);
      expect([m1.ok, m2.ok].filter(Boolean)).toHaveLength(1);
      const failedMig = m1.ok ? m2 : m1;
      expect(failedMig).toEqual({ ok: false, reason: 'already_executed' });
    } finally {
      try {
        await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, instA.id));
        await db
          .delete(institutionMemberships)
          .where(eq(institutionMemberships.institutionId, instA.id));
        await db.delete(institutions).where(eq(institutions.id, instA.id));
        await db.delete(institutions).where(eq(institutions.id, instB.id));
      } catch {
        // Append-only audit triggers preserve historical rows
      }
    }
  });
});

describe('Day 7 Comprehensive PG 17 Two-Institution Adversarial Tenant-Isolation Matrix', () => {
  it('enforces full HTTP + PostgreSQL two-tenant isolation, selector-tampering defence, revoked/suspended context fail-closed, and composite FK constraints', async () => {
    const request = (await import('supertest')).default;
    const { and, eq } = await import('drizzle-orm');
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');
    const { importsRepository } = await import('../src/modules/imports/repository.js');
    const { attendanceRepository } = await import('../src/modules/attendance/repository.js');
    const { institutionsRepository } = await import('../src/modules/institutions/repository.js');
    const {
      academicSessions,
      attendanceRecords,
      attendanceSessions,
      auditEvents,
      classOfferings,
      feeCategories,
      feeRecords,
      financialEvents,
      financialLedgerEntries,
      financialPeriods,
      guardianContacts,
      guardianRelationships,
      importBatches,
      importRows,
      institutionInvitations,
      emailDeliveryOutbox,
      institutionMemberships,
      institutionPaymentMethods,
      institutionSettings,
      institutions,
      membershipRoles,
      schoolClasses,
      sectionOfferings,
      sections,
      sessions,
      staff,
      studentEnrollments,
      studentPlacements,
      students,
      teacherAssignments,
      users,
    } = await import('../src/db/schema.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = Date.now();
    const now = new Date();
    const csrf = `d7-csrf-${suffix}`;

    const [ownerA] = await db
      .insert(users)
      .values({
        email: `d7-a-${suffix}@schoovanta.test`,
        fullName: 'Owner A',
        passwordHash: await hashPassword('OwnerA-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });
    const [ownerB] = await db
      .insert(users)
      .values({
        email: `d7-b-${suffix}@schoovanta.test`,
        fullName: 'Owner B',
        passwordHash: await hashPassword('OwnerB-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });
    const [principalA] = await db
      .insert(users)
      .values({
        email: `d7-pa-${suffix}@schoovanta.test`,
        fullName: 'Principal A',
        passwordHash: await hashPassword('PrincipalA-Pass-123!'),
        isActive: true,
      })
      .returning({ id: users.id });

    const [instA] = await db
      .insert(institutions)
      .values({ name: `D7 School A ${suffix}`, slug: `d7-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `D7 School B ${suffix}`, slug: `d7-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });

    await db
      .insert(institutionSettings)
      .values([{ institutionId: instA.id }, { institutionId: instB.id }]);

    const [memA] = await db
      .insert(institutionMemberships)
      .values({ institutionId: instA.id, userId: ownerA.id, status: 'active' })
      .returning({ id: institutionMemberships.id });
    const [memB] = await db
      .insert(institutionMemberships)
      .values({ institutionId: instB.id, userId: ownerB.id, status: 'active' })
      .returning({ id: institutionMemberships.id });
    const [memPrincipalA] = await db
      .insert(institutionMemberships)
      .values({ institutionId: instA.id, userId: principalA.id, status: 'active' })
      .returning({ id: institutionMemberships.id });
    await db.insert(membershipRoles).values([
      { institutionId: instA.id, membershipId: memA.id, role: 'school_owner' },
      { institutionId: instA.id, membershipId: memPrincipalA.id, role: 'principal' },
      { institutionId: instB.id, membershipId: memB.id, role: 'school_owner' },
    ]);

    const [sessA] = await db
      .insert(sessions)
      .values({
        userId: ownerA.id,
        activeInstitutionId: instA.id,
        tokenHash: `d7-tok-a-${suffix}`,
        expiresAt: new Date(now.getTime() + 3600_000),
      })
      .returning({ id: sessions.id });
    const [sessB] = await db
      .insert(sessions)
      .values({
        userId: ownerB.id,
        activeInstitutionId: instB.id,
        tokenHash: `d7-tok-b-${suffix}`,
        expiresAt: new Date(now.getTime() + 3600_000),
      })
      .returning({ id: sessions.id });
    const [unboundSessA] = await db
      .insert(sessions)
      .values({
        userId: ownerA.id,
        activeInstitutionId: null,
        tokenHash: `d7-tok-u-${suffix}`,
        expiresAt: new Date(now.getTime() + 3600_000),
      })
      .returning({ id: sessions.id });
    const [sessPrincipalA] = await db
      .insert(sessions)
      .values({
        userId: principalA.id,
        activeInstitutionId: instA.id,
        tokenHash: `d7-tok-pa-${suffix}`,
        expiresAt: new Date(now.getTime() + 3600_000),
      })
      .returning({ id: sessions.id });
    const [expiredSessA] = await db
      .insert(sessions)
      .values({
        userId: ownerA.id,
        activeInstitutionId: instA.id,
        tokenHash: `d7-tok-exp-${suffix}`,
        expiresAt: new Date(now.getTime() - 60_000),
      })
      .returning({ id: sessions.id });

    const cookieA = `schoovanta_access=${signAccessToken(ownerA.id, sessA.id)}; schoovanta_csrf=${csrf}`;
    const cookiePrincipalA = `schoovanta_access=${signAccessToken(principalA.id, sessPrincipalA.id)}; schoovanta_csrf=${csrf}`;
    const expiredCookieA = `schoovanta_access=${signAccessToken(ownerA.id, expiredSessA.id)}; schoovanta_csrf=${csrf}`;
    const cookieB = `schoovanta_access=${signAccessToken(ownerB.id, sessB.id)}; schoovanta_csrf=${csrf}`;
    const unboundCookieA = `schoovanta_access=${signAccessToken(ownerA.id, unboundSessA.id)}; schoovanta_csrf=${csrf}`;

    const [ayA] = await db
      .insert(academicSessions)
      .values({
        institutionId: instA.id,
        name: `AY-A-${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    const [ayB] = await db
      .insert(academicSessions)
      .values({
        institutionId: instB.id,
        name: `AY-B-${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });

    const [clsA] = await db
      .insert(schoolClasses)
      .values({ institutionId: instA.id, name: `Class A ${suffix}`, sortOrder: 1 })
      .returning({ id: schoolClasses.id });
    const [clsB] = await db
      .insert(schoolClasses)
      .values({ institutionId: instB.id, name: `Class B Secret ${suffix}`, sortOrder: 1 })
      .returning({ id: schoolClasses.id });

    const [offA] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: clsA.id,
        academicSessionId: ayA.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });
    const [offB] = await db
      .insert(classOfferings)
      .values({
        institutionId: instB.id,
        schoolClassId: clsB.id,
        academicSessionId: ayB.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });

    const [secB] = await db
      .insert(sections)
      .values({ institutionId: instB.id, schoolClassId: clsB.id, code: 'B1' })
      .returning({ id: sections.id });
    const [secOffB] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: instB.id,
        classOfferingId: offB.id,
        sectionId: secB.id,
        schoolClassId: clsB.id,
        academicSessionId: ayB.id,
        sectionsEnabled: true,
        label: 'B-Secret',
      })
      .returning({ id: sectionOfferings.id });

    const [stuA] = await db
      .insert(students)
      .values({
        institutionId: instA.id,
        admissionNumber: `ADM-A-${suffix}`,
        fullName: 'Student Alpha',
        admissionDate: '2026-04-01',
      })
      .returning({ id: students.id });
    const [stuB] = await db
      .insert(students)
      .values({
        institutionId: instB.id,
        admissionNumber: `ADM-B-${suffix}`,
        fullName: 'Student Bravo Secret',
        admissionDate: '2026-04-01',
      })
      .returning({ id: students.id });

    const [staffB] = await db
      .insert(staff)
      .values({
        institutionId: instB.id,
        userId: ownerB.id,
        fullName: 'Teacher Bravo Secret',
        designation: 'Teacher',
      })
      .returning({ id: staff.id });
    const [assignB] = await db
      .insert(teacherAssignments)
      .values({
        institutionId: instB.id,
        staffId: staffB.id,
        classOfferingId: offB.id,
        sectionOfferingId: secOffB.id,
        sectionsEnabled: true,
        startsOn: '2026-04-01',
        createdByUserId: ownerB.id,
      })
      .returning({ id: teacherAssignments.id });

    const [guardB] = await db
      .insert(guardianContacts)
      .values({
        institutionId: instB.id,
        fullName: 'Parent Bravo Secret',
        phone: '9876543210',
      })
      .returning({ id: guardianContacts.id });
    await db.insert(guardianRelationships).values({
      institutionId: instB.id,
      studentId: stuB.id,
      guardianContactId: guardB.id,
      relationship: 'mother',
      isPrimary: true,
    });

    const [enrB] = await db
      .insert(studentEnrollments)
      .values({
        institutionId: instB.id,
        studentId: stuB.id,
        classOfferingId: offB.id,
        schoolClassId: clsB.id,
        academicSessionId: ayB.id,
        startsOn: '2026-04-01',
      })
      .returning({ id: studentEnrollments.id });
    const [plcB] = await db
      .insert(studentPlacements)
      .values({
        institutionId: instB.id,
        studentEnrollmentId: enrB.id,
        studentId: stuB.id,
        classOfferingId: offB.id,
        schoolClassId: clsB.id,
        academicSessionId: ayB.id,
        sectionOfferingId: secOffB.id,
        sectionsEnabled: true,
        startsOn: '2026-04-01',
      })
      .returning({ id: studentPlacements.id });

    const [attB] = await db
      .insert(attendanceSessions)
      .values({
        institutionId: instB.id,
        classOfferingId: offB.id,
        sectionOfferingId: secOffB.id,
        schoolClassId: clsB.id,
        academicSessionId: ayB.id,
        sectionsEnabled: true,
        attendanceDate: '2026-04-10',
        status: 'draft',
      })
      .returning({ id: attendanceSessions.id });
    const [attRecB] = await db
      .insert(attendanceRecords)
      .values({
        institutionId: instB.id,
        attendanceSessionId: attB.id,
        studentPlacementId: plcB.id,
        studentId: stuB.id,
        classOfferingId: offB.id,
        academicSessionId: ayB.id,
        sectionOfferingId: secOffB.id,
        status: 'present',
        isLate: false,
        markedByUserId: ownerB.id,
      })
      .returning({ id: attendanceRecords.id });

    const [batchB] = await db
      .insert(importBatches)
      .values({
        institutionId: instB.id,
        academicSessionId: ayB.id,
        uploadedByUserId: ownerB.id,
        totalRows: 1,
      })
      .returning({ id: importBatches.id });
    await db.insert(importRows).values({
      institutionId: instB.id,
      importBatchId: batchB.id,
      rowNumber: 1,
      rawData: { fullName: 'Secret Import Student' },
    });

    await db
      .insert(feeCategories)
      .values({ institutionId: instA.id, code: `CATA-${suffix}`, name: 'Inst A Fee' });
    const [catB] = await db
      .insert(feeCategories)
      .values({ institutionId: instB.id, code: `CATB-${suffix}`, name: 'Secret B Fee' })
      .returning({ id: feeCategories.id });
    const [methodB] = await db
      .insert(institutionPaymentMethods)
      .values({ institutionId: instB.id, code: `CASHB-${suffix}`, name: 'Cash' })
      .returning({ id: institutionPaymentMethods.id });
    const [periodB] = await db
      .insert(financialPeriods)
      .values({
        institutionId: instB.id,
        code: 'FY-B',
        name: 'FY B',
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'open',
      })
      .returning({ id: financialPeriods.id });
    const chargeBId = crypto.randomUUID();
    await db.transaction(async (tx) => {
      const [evtB] = await tx
        .insert(financialEvents)
        .values({
          institutionId: instB.id,
          studentId: stuB.id,
          academicSessionId: ayB.id,
          financialPeriodId: periodB.id,
          eventType: 'charge_posted',
          amountPaise: 5_000,
          effectiveDate: '2026-04-01',
          sourceResourceType: 'fee_record',
          sourceResourceId: chargeBId,
          actorUserId: ownerB.id,
          idempotencyKey: `d7-evt-b-${suffix}`,
        })
        .returning({ id: financialEvents.id });
      await tx.insert(financialLedgerEntries).values({
        institutionId: instB.id,
        studentId: stuB.id,
        academicSessionId: ayB.id,
        financialEventId: evtB.id,
        effectiveDate: '2026-04-01',
        currency: 'INR',
        amountPaise: 5_000,
        direction: 'debit',
        actorUserId: ownerB.id,
      });
      await tx.insert(feeRecords).values({
        id: chargeBId,
        institutionId: instB.id,
        studentId: stuB.id,
        academicSessionId: ayB.id,
        financialEventId: evtB.id,
        feeCategoryId: catB.id,
        title: 'Secret Tuition B',
        amountPaise: 5_000,
        status: 'due',
      });
    });

    let staffInvitationId: string | undefined;
    try {
      const origin = 'http://localhost:3000';
      const mutHeaders = { Origin: origin, 'x-csrf-token': csrf };

      // Day 7 creation-route tenant binding: the authenticated session, not a forged selector,
      // determines the institution written by both academic-session and class creation.
      const createAcademicSessionA = await request(app)
        .post('/api/v1/school/academic-sessions')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .set('x-institution-slug', instB.slug)
        .send({
          name: `HTTP Tenant A AY ${suffix}`,
          startsOn: '2027-04-01',
          endsOn: '2028-03-31',
        });
      expect(createAcademicSessionA.status).toBe(201);
      expect(createAcademicSessionA.body.data.id).toBeTruthy();
      const createdAcademicSessionId = createAcademicSessionA.body.data.id as string;
      const [createdAcademicSessionRow] = await db
        .select({ institutionId: academicSessions.institutionId })
        .from(academicSessions)
        .where(eq(academicSessions.id, createdAcademicSessionId));
      expect(createdAcademicSessionRow.institutionId).toBe(instA.id);
      expect(
        await db
          .select({ id: academicSessions.id })
          .from(academicSessions)
          .where(
            and(
              eq(academicSessions.id, createdAcademicSessionId),
              eq(academicSessions.institutionId, instB.id),
            ),
          ),
      ).toHaveLength(0);
      const academicSessionsBAfterCreate = await request(app)
        .get('/api/v1/school/academic-sessions')
        .set('Cookie', cookieB);
      expect(academicSessionsBAfterCreate.status).toBe(200);
      expect(
        academicSessionsBAfterCreate.body.data.map((row: { id: string }) => row.id),
      ).not.toContain(createdAcademicSessionId);
      const academicSessionsAAfterCreate = await request(app)
        .get('/api/v1/school/academic-sessions')
        .set('Cookie', cookieA);
      expect(academicSessionsAAfterCreate.body.data.map((row: { id: string }) => row.id)).toContain(
        createdAcademicSessionId,
      );

      const createClassA = await request(app)
        .post('/api/v1/school/classes')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .set('x-institution-slug', instB.slug)
        .send({ name: `HTTP Tenant A Class ${suffix}`, sortOrder: 20 });
      expect(createClassA.status).toBe(201);
      expect(createClassA.body.data.id).toBeTruthy();
      const createdClassId = createClassA.body.data.id as string;
      const [createdClassRow] = await db
        .select({ institutionId: schoolClasses.institutionId })
        .from(schoolClasses)
        .where(eq(schoolClasses.id, createdClassId));
      expect(createdClassRow.institutionId).toBe(instA.id);
      expect(
        await db
          .select({ id: schoolClasses.id })
          .from(schoolClasses)
          .where(
            and(eq(schoolClasses.id, createdClassId), eq(schoolClasses.institutionId, instB.id)),
          ),
      ).toHaveLength(0);
      const classesBAfterCreate = await request(app)
        .get('/api/v1/school/classes')
        .set('Cookie', cookieB);
      expect(classesBAfterCreate.status).toBe(200);
      expect(classesBAfterCreate.body.data.map((row: { id: string }) => row.id)).not.toContain(
        createdClassId,
      );
      const classesAAfterCreate = await request(app)
        .get('/api/v1/school/classes')
        .set('Cookie', cookieA);
      expect(classesAAfterCreate.body.data.map((row: { id: string }) => row.id)).toContain(
        createdClassId,
      );

      // Staff invitation creation is tenant-bound too. The outbox is joined through its invitation,
      // while the audit event carries the institution scope directly.
      const createStaffInvitationA = await request(app)
        .post('/api/v1/people/invitations')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .set('x-institution-slug', instB.slug)
        .send({ invitedEmail: `d7-invite-${suffix}@schoovanta.test`, intendedRole: 'teacher' });
      expect(createStaffInvitationA.status).toBe(201);
      staffInvitationId = createStaffInvitationA.body.data.invitationId as string;
      expect(staffInvitationId).toBeTruthy();
      const [createdInvitationRow] = await db
        .select({ institutionId: institutionInvitations.institutionId })
        .from(institutionInvitations)
        .where(eq(institutionInvitations.id, staffInvitationId));
      expect(createdInvitationRow.institutionId).toBe(instA.id);
      expect(
        await db
          .select({ id: institutionInvitations.id })
          .from(institutionInvitations)
          .where(
            and(
              eq(institutionInvitations.id, staffInvitationId),
              eq(institutionInvitations.institutionId, instB.id),
            ),
          ),
      ).toHaveLength(0);
      const [outboxRow] = await db
        .select({ invitationId: emailDeliveryOutbox.invitationId })
        .from(emailDeliveryOutbox)
        .where(eq(emailDeliveryOutbox.invitationId, staffInvitationId));
      expect(outboxRow.invitationId).toBe(staffInvitationId);
      const invitationAuditA = await db
        .select({ institutionId: auditEvents.institutionId, resourceId: auditEvents.resourceId })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.institutionId, instA.id),
            eq(auditEvents.action, 'people.staff.invited'),
            eq(auditEvents.resourceId, staffInvitationId),
          ),
        );
      expect(invitationAuditA).toHaveLength(1);
      expect(
        await db
          .select({ id: auditEvents.id })
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.institutionId, instB.id),
              eq(auditEvents.action, 'people.staff.invited'),
              eq(auditEvents.resourceId, staffInvitationId),
            ),
          ),
      ).toHaveLength(0);
      // A. Positive access
      const ownStudentsA = await request(app).get('/api/v1/people/students').set('Cookie', cookieA);
      expect(ownStudentsA.status).toBe(200);
      expect(ownStudentsA.body.data.map((s: { id: string }) => s.id)).toEqual([stuA.id]);

      const ownFeeB = await request(app)
        .get(`/api/v1/fees/students/${stuB.id}`)
        .set('Cookie', cookieB);
      expect(ownFeeB.status).toBe(200);
      expect(ownFeeB.body.data).toHaveLength(1);

      // B. Cross-tenant reads & aggregates (Owner A -> Inst B)
      expect(
        (await request(app).get(`/api/v1/people/students/${stuB.id}`).set('Cookie', cookieA))
          .status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(`/api/v1/people/students/${stuB.id}/guardians`)
            .set('Cookie', cookieA)
        ).status,
      ).toBe(404);
      expect(
        (await request(app).get('/api/v1/people/staff').set('Cookie', cookieA)).body.data,
      ).toHaveLength(0);
      expect(
        (await request(app).get('/api/v1/school/sections').set('Cookie', cookieA)).body.data,
      ).toHaveLength(0);
      expect(
        (await request(app).get(`/api/v1/attendance/sessions/${attB.id}`).set('Cookie', cookieA))
          .status,
      ).toBe(404);
      expect(
        (await request(app).get(`/api/v1/fees/students/${stuB.id}`).set('Cookie', cookieA)).body
          .data,
      ).toHaveLength(0);
      const summaryA = await request(app).get('/api/v1/fees/summary').set('Cookie', cookieA);
      expect(summaryA.status).toBe(200);
      expect(summaryA.body.data).toEqual({
        totalChargedPaise: 0,
        totalCollectedPaise: 0,
        outstandingPaise: 0,
      });

      // C. Cross-tenant writes & ID substitution (Owner A -> Inst B)
      expect(
        (
          await request(app)
            .patch(`/api/v1/school/classes/${clsB.id}`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ name: 'Hacked B' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/school/classes/${clsB.id}/deactivate`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({})
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .patch(`/api/v1/people/students/${stuB.id}`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ fullName: 'Hacked Student' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/people/students/${stuB.id}/archive`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ effectiveDate: '2026-04-15', reason: 'family_decision' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .patch(`/api/v1/people/staff/${staffB.id}`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ fullName: 'Hacked Staff' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/fees/payments`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({
              feeRecordId: chargeBId,
              studentId: stuB.id,
              academicSessionId: ayB.id,
              paymentMethodId: methodB.id,
              amountPaise: 1_000,
              paidOn: '2026-04-10',
              idempotencyKey: `cross-pay-${suffix}`,
            })
        ).status,
      ).toBe(404);

      // Verify Inst B records remain untouched
      const [stuBAfter] = await db
        .select({ fullName: students.fullName })
        .from(students)
        .where(eq(students.id, stuB.id));
      expect(stuBAfter.fullName).toBe('Student Bravo Secret');

      // C2. Import routes enforce validation (400) and cross-tenant isolation (404 on foreign batchB.id).
      const stageImportInvalid = await request(app)
        .post('/api/v1/imports/batches')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({});
      expect(stageImportInvalid.status).toBe(400);
      expect(
        (await request(app).get(`/api/v1/imports/batches/${batchB.id}`).set('Cookie', cookieA))
          .status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/imports/batches/${batchB.id}/approve`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({})
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/imports/batches/${batchB.id}/commit`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({})
        ).status,
      ).toBe(404);
      expect(await importsRepository.getBatch(instA.id, batchB.id)).toBeUndefined();
      expect(
        await importsRepository.approveBatch({
          institutionId: instA.id,
          batchId: batchB.id,
          actorUserId: ownerA.id,
          now,
        }),
      ).toBe('not_found');
      expect(
        await importsRepository.commitBatch({
          institutionId: instA.id,
          batchId: batchB.id,
          actorUserId: ownerA.id,
          now,
        }),
      ).toEqual({ ok: false, reason: 'not_found' });

      // C3. Cross-tenant attendance repository isolation (HTTP authorized mutations via Principal A are tested in C4b -> 404)
      const crossAttCreateRes = await request(app)
        .post('/api/v1/attendance/sessions')
        .set('Cookie', cookiePrincipalA)
        .set(mutHeaders)
        .send({
          academicSessionId: ayB.id,
          classOfferingId: offB.id,
          sectionOfferingId: secOffB.id,
          attendanceDate: '2026-04-11',
        });
      expect(crossAttCreateRes.status).toBe(404);
      expect(crossAttCreateRes.body.error?.code).toBe('CLASS_OFFERING_NOT_FOUND');
      await expect(
        attendanceRepository.markRecords({
          institutionId: instA.id,
          actorUserId: ownerA.id,
          sessionId: attB.id,
          assignedClassOnly: false,
          records: [{ studentPlacementId: plcB.id, status: 'absent', isLate: false }],
        }),
      ).rejects.toThrow();
      await expect(
        attendanceRepository.submitSession({
          institutionId: instA.id,
          actorUserId: ownerA.id,
          sessionId: attB.id,
          assignedClassOnly: false,
        }),
      ).rejects.toThrow();
      await expect(
        attendanceRepository.correctRecord({
          institutionId: instA.id,
          actorUserId: ownerA.id,
          recordId: attRecB.id,
          newStatus: 'absent',
          reason: 'Cross-tenant hijack attempt',
          assignedClassOnly: false,
        }),
      ).rejects.toThrow();

      // C4. Class-offering & section ID substitution (real registered routes)
      expect(
        (
          await request(app)
            .patch(`/api/v1/school/sections/${secOffB.id}`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ label: 'Hacked-B' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/school/classes/${clsB.id}/archive`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({})
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .patch(`/api/v1/school/class-offerings/${offB.id}`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ sectionsEnabled: false })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post('/api/v1/school/class-offerings')
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({
              schoolClassId: clsB.id,
              academicSessionId: ayA.id,
              sectionsEnabled: false,
            })
        ).status,
      ).toBe(404);
      const crossSecCreateRes = await request(app)
        .post('/api/v1/school/sections')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ classOfferingId: offB.id, code: 'HACK', label: 'Hacked' });
      expect(crossSecCreateRes.status).toBe(404);
      expect(crossSecCreateRes.body.error?.code).toBe('CLASS_OFFERING_NOT_FOUND');

      const crossStuCreateRes = await request(app)
        .post('/api/v1/people/students')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({
          admissionNumber: `HACK-${suffix}`,
          fullName: 'Injected Cross-Tenant Student',
          admissionDate: '2026-04-01',
          academicSessionId: ayB.id,
          classOfferingId: offB.id,
          placementStartsOn: '2026-04-01',
        });
      expect(crossStuCreateRes.status).toBe(404);
      expect(crossStuCreateRes.body.error?.code).toBe('CLASS_OFFERING_NOT_FOUND');

      // C4b. Remaining route-matrix closure across institutions, school, people, attendance, imports & fees
      // Institutions & platform-authority boundaries
      const mineA = await request(app).get('/api/v1/institutions/mine').set('Cookie', cookieA);
      expect(mineA.status).toBe(200);
      expect(mineA.body.data.workspaces.map((w: { id: string }) => w.id)).toEqual([instA.id]);
      const onboardingA = await request(app)
        .get('/api/v1/institutions/current/onboarding')
        .set('Cookie', cookieA);
      expect(onboardingA.status).toBe(403);
      expect(onboardingA.body.error?.code).toBe('ONBOARDING_WORKSPACE_UNAVAILABLE');
      expect(
        (
          await request(app)
            .post('/api/v1/platform/institutions')
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({
              name: 'Unauthorized School',
              slug: `unauth-${suffix}`,
              ownerEmails: [`u1-${suffix}@schoovanta.test`, `u2-${suffix}@schoovanta.test`],
            })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/v1/platform/institutions/${instB.id}/recovery-invitations`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ invitedEmail: `rec-${suffix}@schoovanta.test` })
        ).status,
      ).toBe(403);
      // Restricted-mode lifecycle denial, not a cross-tenant isolation proof.
      const recoveryA = await request(app)
        .get('/api/v1/institutions/current/recovery')
        .set('Cookie', cookieA);
      expect(recoveryA.status).toBe(403);
      expect(recoveryA.body.error?.code).toBe('RECOVERY_WORKSPACE_UNAVAILABLE');
      const crossTenantMembershipStatus = await request(app)
        .post(`/api/v1/institutions/memberships/${memB.id}/status`)
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ action: 'suspend', reason: 'Cross-tenant test' });
      expect(crossTenantMembershipStatus.status).toBe(404);
      expect(crossTenantMembershipStatus.body.error?.code).toBe('MEMBERSHIP_NOT_FOUND');
      expect(
        await institutionsRepository.updateMembershipStatus({
          actorUserId: ownerA.id,
          institutionId: instA.id,
          membershipId: memB.id,
          action: 'suspend',
          reason: 'Cross-tenant test',
          now,
        }),
      ).toEqual({ ok: false, reason: 'not_found' });

      // School institution, settings, and academic sessions
      const instARes = await request(app)
        .get('/api/v1/school/institution')
        .set('Cookie', cookieA)
        .set('x-institution-slug', instB.slug);
      expect(instARes.status).toBe(200);
      expect(instARes.body.data.institution.id).toBe(instA.id);

      // The router now uses the existing institution.update permission seeded for school_owner.
      // A forged Tenant B selector must not redirect this mutation away from Tenant A.
      const patchSettingsA = await request(app)
        .patch('/api/v1/school/settings')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .set('x-institution-slug', instB.slug)
        .send({ attendancePolicy: { excusedEnabled: false } });
      expect(patchSettingsA.status).toBe(200);
      const [settingsAAfter] = await db
        .select({ attendancePolicy: institutionSettings.attendancePolicy })
        .from(institutionSettings)
        .where(eq(institutionSettings.institutionId, instA.id));
      expect(settingsAAfter.attendancePolicy).toMatchObject({ excusedEnabled: false });
      const [settingsBAfter] = await db
        .select({ attendancePolicy: institutionSettings.attendancePolicy })
        .from(institutionSettings)
        .where(eq(institutionSettings.institutionId, instB.id));
      expect(settingsBAfter.attendancePolicy).not.toMatchObject({ excusedEnabled: false });

      const ayListA = await request(app)
        .get('/api/v1/school/academic-sessions')
        .set('Cookie', cookieA);
      expect(ayListA.status).toBe(200);
      const academicSessionIdsA = ayListA.body.data.map((s: { id: string }) => s.id);
      expect(academicSessionIdsA).toEqual(
        expect.arrayContaining([ayA.id, createdAcademicSessionId]),
      );
      expect(academicSessionIdsA).toHaveLength(2);

      expect(
        (
          await request(app)
            .patch(`/api/v1/school/academic-sessions/${ayB.id}`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ name: 'Hacked AY' })
        ).status,
      ).toBe(404);
      for (const action of ['activate', 'deactivate', 'archive']) {
        expect(
          (
            await request(app)
              .post(`/api/v1/school/academic-sessions/${ayB.id}/${action}`)
              .set('Cookie', cookieA)
              .set(mutHeaders)
              .send({})
          ).status,
        ).toBe(404);
      }

      // People: available-staff-users, foreign user staff creation, staff archive, teacher assignments, student filter
      const availStaffRes = await request(app)
        .get('/api/v1/people/available-staff-users')
        .set('Cookie', cookieA);
      expect(availStaffRes.status).toBe(200);
      expect(availStaffRes.body.data.map((u: { id: string }) => u.id)).not.toContain(ownerB.id);

      const crossStaffCreateRes = await request(app)
        .post('/api/v1/people/staff')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({
          userId: ownerB.id,
          fullName: 'Foreign User Staff',
          designation: 'Teacher',
        });
      expect(crossStaffCreateRes.status).toBe(422);
      expect(crossStaffCreateRes.body.error?.code).toBe('STAFF_USER_MEMBERSHIP_REQUIRED');
      expect(
        (
          await request(app)
            .post(`/api/v1/people/staff/${staffB.id}/archive`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ effectiveDate: '2026-04-15' })
        ).status,
      ).toBe(404);
      const taListA = await request(app)
        .get(`/api/v1/people/teacher-assignments?staffId=${staffB.id}`)
        .set('Cookie', cookieA);
      expect(taListA.status).toBe(200);
      expect(taListA.body.data).toEqual([]);
      expect(
        (
          await request(app)
            .post('/api/v1/people/teacher-assignments')
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({
              staffId: staffB.id,
              classOfferingId: offB.id,
              startsOn: '2026-04-01',
            })
        ).status,
      ).toBe(422);
      expect(
        (
          await request(app)
            .post(`/api/v1/people/teacher-assignments/${assignB.id}/end`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ endsOn: '2026-04-20' })
        ).status,
      ).toBe(404);
      const stuFilterA = await request(app)
        .get(`/api/v1/people/students?classOfferingId=${offB.id}`)
        .set('Cookie', cookieA);
      expect(stuFilterA.status).toBe(200);
      expect(stuFilterA.body.data).toEqual([]);

      // Attendance: read lists + permission-aware HTTP mutations via Principal A (reaches repo -> 404)
      const attAyA = await request(app)
        .get('/api/v1/attendance/academic-sessions')
        .set('Cookie', cookiePrincipalA);
      expect(attAyA.status).toBe(200);
      expect(attAyA.body.data.map((s: { id: string }) => s.id)).toEqual([ayA.id]);
      expect(
        (
          await request(app)
            .get(`/api/v1/attendance/available-classes?academicSessionId=${ayB.id}&date=2026-04-10`)
            .set('Cookie', cookiePrincipalA)
        ).body.data,
      ).toEqual([]);
      expect(
        (
          await request(app)
            .get(
              `/api/v1/attendance/available-sections?academicSessionId=${ayB.id}&date=2026-04-10`,
            )
            .set('Cookie', cookiePrincipalA)
        ).body.data,
      ).toEqual([]);
      expect(
        (
          await request(app)
            .get('/api/v1/attendance/sessions?date=2026-04-10')
            .set('Cookie', cookiePrincipalA)
        ).body.data,
      ).toEqual([]);
      expect(
        (
          await request(app)
            .post(`/api/v1/attendance/sessions/${attB.id}/records`)
            .set('Cookie', cookiePrincipalA)
            .set(mutHeaders)
            .send({ records: [{ studentPlacementId: plcB.id, status: 'absent', isLate: false }] })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/attendance/sessions/${attB.id}/submit`)
            .set('Cookie', cookiePrincipalA)
            .set(mutHeaders)
            .send({})
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/attendance/sessions/${attB.id}/reopen`)
            .set('Cookie', cookiePrincipalA)
            .set(mutHeaders)
            .send({ reason: 'Cross-tenant reopen attempt' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/attendance/sessions/${attB.id}/cancel`)
            .set('Cookie', cookiePrincipalA)
            .set(mutHeaders)
            .send({ reason: 'Cross-tenant cancel attempt' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/attendance/records/${attRecB.id}/corrections`)
            .set('Cookie', cookiePrincipalA)
            .set(mutHeaders)
            .send({ newStatus: 'absent', reason: 'Cross-tenant correction attempt' })
        ).status,
      ).toBe(404);

      // Imports: stageBatch with foreign academicSessionId fails closed (404)
      expect(
        (
          await request(app)
            .post('/api/v1/imports/batches')
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({
              academicSessionId: ayB.id,
              rows: [{ admissionNo: `IMP-${suffix}`, fullName: 'Import Hack' }],
            })
        ).status,
      ).toBe(404);
      await expect(
        importsRepository.stageBatch({
          institutionId: instA.id,
          academicSessionId: ayB.id,
          actorUserId: ownerA.id,
          sourceChecksum: 'a'.repeat(64),
          rows: [{ admissionNo: `IMP-${suffix}`, fullName: 'Import Hack' }],
          now,
        }),
      ).rejects.toThrow();

      // Fees: categories, payment-methods, cross-tenant charge creation, summary filtering
      const feeCatsA = await request(app).get('/api/v1/fees/categories').set('Cookie', cookieA);
      expect(feeCatsA.status).toBe(200);
      expect(feeCatsA.body.data.map((c: { id: string }) => c.id)).not.toContain(catB.id);
      const createCatARes = await request(app)
        .post('/api/v1/fees/categories')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ code: `CATA2-${suffix}`, name: 'Inst A Created Fee' });
      expect(createCatARes.status).toBe(201);
      const feeCatsBAfter = await request(app)
        .get('/api/v1/fees/categories')
        .set('Cookie', cookieB);
      expect(feeCatsBAfter.status).toBe(200);
      expect(feeCatsBAfter.body.data.map((c: { id: string }) => c.id)).not.toContain(
        createCatARes.body.data.id,
      );

      const feeMethodsA = await request(app)
        .get('/api/v1/fees/payment-methods')
        .set('Cookie', cookieA);
      expect(feeMethodsA.status).toBe(200);
      expect(feeMethodsA.body.data.map((m: { id: string }) => m.id)).not.toContain(methodB.id);
      const createMethodARes = await request(app)
        .post('/api/v1/fees/payment-methods')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ code: `PMA2-${suffix}`, name: 'Inst A UPI' });
      expect(createMethodARes.status).toBe(201);
      const feeMethodsBAfter = await request(app)
        .get('/api/v1/fees/payment-methods')
        .set('Cookie', cookieB);
      expect(feeMethodsBAfter.status).toBe(200);
      expect(feeMethodsBAfter.body.data.map((m: { id: string }) => m.id)).not.toContain(
        createMethodARes.body.data.id,
      );
      const crossChargeAllB = await request(app)
        .post('/api/v1/fees/charges')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({
          studentId: stuB.id,
          academicSessionId: ayB.id,
          feeCategoryId: catB.id,
          title: 'Cross-Tenant Charge',
          amountPaise: 1000,
        });
      expect(crossChargeAllB.status).not.toBe(500);
      expect(crossChargeAllB.status).toBe(404);
      expect(crossChargeAllB.body.error?.code).toBe('STUDENT_NOT_FOUND');

      const crossChargeAyB = await request(app)
        .post('/api/v1/fees/charges')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({
          studentId: stuA.id,
          academicSessionId: ayB.id,
          feeCategoryId: catB.id,
          title: 'Cross-Tenant AY Charge',
          amountPaise: 1000,
        });
      expect(crossChargeAyB.status).toBe(404);
      expect(crossChargeAyB.body.error?.code).toBe('ACADEMIC_SESSION_NOT_FOUND');

      const crossChargeCatB = await request(app)
        .post('/api/v1/fees/charges')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({
          studentId: stuA.id,
          academicSessionId: ayA.id,
          feeCategoryId: catB.id,
          title: 'Cross-Tenant Category Charge',
          amountPaise: 1000,
        });
      expect(crossChargeCatB.status).toBe(404);
      expect(crossChargeCatB.body.error?.code).toBe('FEE_CATEGORY_NOT_FOUND');

      // Verify zero partial financial or audit rows were created for Inst A
      expect(
        await db
          .select({ id: feeRecords.id })
          .from(feeRecords)
          .where(eq(feeRecords.institutionId, instA.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ id: financialEvents.id })
          .from(financialEvents)
          .where(eq(financialEvents.institutionId, instA.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ id: financialLedgerEntries.id })
          .from(financialLedgerEntries)
          .where(eq(financialLedgerEntries.institutionId, instA.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ id: auditEvents.id })
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.institutionId, instA.id),
              eq(auditEvents.action, 'fees.charge.created'),
            ),
          ),
      ).toHaveLength(0);
      const feeSummaryFilteredA = await request(app)
        .get(`/api/v1/fees/summary?academicSessionId=${ayB.id}`)
        .set('Cookie', cookieA);
      expect(feeSummaryFilteredA.status).toBe(200);
      expect(feeSummaryFilteredA.body.data).toEqual({
        totalChargedPaise: 0,
        totalCollectedPaise: 0,
        outstandingPaise: 0,
      });

      // C5. Report, search, pagination & count isolation
      const stuSearchBRes = await request(app)
        .get('/api/v1/people/students?q=Bravo&page=1&pageSize=10')
        .set('Cookie', cookieA);
      expect(stuSearchBRes.status).toBe(200);
      expect(stuSearchBRes.body.data).toEqual([]);
      expect(stuSearchBRes.body.meta?.total).toBe(0);

      const stuPageARes = await request(app)
        .get('/api/v1/people/students?page=1&pageSize=10')
        .set('Cookie', cookieA);
      expect(stuPageARes.status).toBe(200);
      expect(stuPageARes.body.data.map((s: { id: string }) => s.id)).toEqual([stuA.id]);
      expect(stuPageARes.body.meta?.total).toBe(1);

      const reportA = await request(app)
        .get(`/api/v1/attendance/reports/monthly?academicSessionId=${ayB.id}&month=2026-04`)
        .set('Cookie', cookieA);
      expect(reportA.status).toBe(200);
      expect(reportA.body.data.summary).toEqual([]);

      // C6. Cross-tenant parent references (API + DB composite FK)
      expect(
        (
          await request(app)
            .post(`/api/v1/people/students/${stuB.id}/guardians`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({
              fullName: 'Hacked Guardian',
              relationship: 'mother',
              phone: '9999999999',
              isPrimary: false,
            })
        ).status,
      ).toBe(404);

      // D. Tenant selector tampering: forged & invalid x-institution-slug / ?institutionId
      const tamperedClasses = await request(app)
        .get(`/api/v1/school/classes?institutionId=${instB.id}`)
        .set('Cookie', cookieA)
        .set('x-institution-slug', instB.slug);
      expect(tamperedClasses.status).toBe(200);
      const tamperedClassIds = tamperedClasses.body.data.map((c: { id: string }) => c.id);
      expect(tamperedClassIds).toEqual(expect.arrayContaining([clsA.id, createdClassId]));
      expect(tamperedClassIds).toHaveLength(2);

      const invalidSelectorClasses = await request(app)
        .get('/api/v1/school/classes?institutionId=00000000-0000-4000-8000-000000000000')
        .set('Cookie', cookieA)
        .set('x-institution-slug', 'nonexistent-school-slug');
      expect(invalidSelectorClasses.status).toBe(200);
      const invalidSelectorClassIds = invalidSelectorClasses.body.data.map(
        (c: { id: string }) => c.id,
      );
      expect(invalidSelectorClassIds).toEqual(expect.arrayContaining([clsA.id, createdClassId]));
      expect(invalidSelectorClassIds).toHaveLength(2);

      // E. Expired session / missing / revoked / suspended tenant context fails closed
      expect(
        (await request(app).get('/api/v1/school/classes').set('Cookie', expiredCookieA)).status,
      ).toBe(401);
      expect(
        (await request(app).get('/api/v1/school/classes').set('Cookie', unboundCookieA)).status,
      ).toBe(400);
      await db
        .update(institutions)
        .set({ status: 'suspended' })
        .where(eq(institutions.id, instB.id));
      expect((await request(app).get('/api/v1/school/classes').set('Cookie', cookieB)).status).toBe(
        403,
      );
      await db
        .update(institutionMemberships)
        .set({ status: 'revoked', revokedAt: now })
        .where(eq(institutionMemberships.id, memA.id));
      expect((await request(app).get('/api/v1/school/classes').set('Cookie', cookieA)).status).toBe(
        403,
      );
      // Valid user selecting an institution without membership fails closed (403)
      expect(
        (
          await request(app)
            .post('/api/v1/auth/active-institution')
            .set('Cookie', cookiePrincipalA)
            .set(mutHeaders)
            .send({ institutionId: instB.id })
        ).status,
      ).toBe(403);
      // Revoking a membership role denies subsequent requests (403)
      await db
        .update(membershipRoles)
        .set({ revokedAt: now })
        .where(eq(membershipRoles.membershipId, memPrincipalA.id));
      expect(
        (await request(app).get('/api/v1/school/classes').set('Cookie', cookiePrincipalA)).status,
      ).toBe(403);

      // F. DEC-028 Legacy finance endpoints remain contained (404)
      expect((await request(app).get('/api/v1/finance/plans').set('Cookie', cookieB)).status).toBe(
        404,
      );

      // G. Database-level composite FK isolation
      await expect(
        db.insert(classOfferings).values({
          institutionId: instA.id,
          schoolClassId: clsA.id,
          academicSessionId: ayB.id, // wrong institution's academic session
          sectionsEnabled: false,
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(studentEnrollments).values({
          institutionId: instA.id,
          studentId: stuB.id, // wrong institution's student
          classOfferingId: offA.id,
          schoolClassId: clsA.id,
          academicSessionId: ayA.id,
          startsOn: '2026-04-01',
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(guardianRelationships).values({
          institutionId: instA.id,
          studentId: stuA.id,
          guardianContactId: guardB.id, // wrong institution's guardian
          relationship: 'father',
          isPrimary: false,
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(sections).values({
          institutionId: instA.id,
          schoolClassId: clsB.id, // wrong institution's class
          code: 'X1',
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(teacherAssignments).values({
          institutionId: instA.id,
          staffId: staffB.id, // wrong institution's staff
          classOfferingId: offA.id,
          sectionsEnabled: false,
          startsOn: '2026-04-01',
          createdByUserId: ownerA.id,
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(attendanceSessions).values({
          institutionId: instA.id,
          classOfferingId: offB.id, // wrong institution's offering
          schoolClassId: clsA.id,
          academicSessionId: ayA.id,
          sectionsEnabled: false,
          attendanceDate: '2026-04-12',
          status: 'draft',
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(importBatches).values({
          institutionId: instA.id,
          academicSessionId: ayB.id, // wrong institution's academic session
          uploadedByUserId: ownerA.id,
          totalRows: 1,
        }),
      ).rejects.toThrow();
    } finally {
      if (staffInvitationId) {
        await db
          .delete(emailDeliveryOutbox)
          .where(eq(emailDeliveryOutbox.invitationId, staffInvitationId));
        await db
          .delete(institutionInvitations)
          .where(eq(institutionInvitations.id, staffInvitationId));
      }
      // Deterministic FK-ordered cleanup of all non-append-only fixture records.
      // Append-only trigger-protected tables (financial_events, financial_ledger_entries,
      // fee_records, attendance_sessions, attendance_records, import_batches, import_rows,
      // and audit_events) and their direct instB FK anchors are preserved by design.
      await db.delete(sessions).where(eq(sessions.userId, ownerA.id));
      await db.delete(sessions).where(eq(sessions.userId, principalA.id));
      await db.delete(sessions).where(eq(sessions.userId, ownerB.id));
      await db
        .delete(guardianRelationships)
        .where(eq(guardianRelationships.institutionId, instA.id));
      await db
        .delete(guardianRelationships)
        .where(eq(guardianRelationships.institutionId, instB.id));
      await db.delete(guardianContacts).where(eq(guardianContacts.institutionId, instA.id));
      await db.delete(guardianContacts).where(eq(guardianContacts.institutionId, instB.id));
      await db.delete(teacherAssignments).where(eq(teacherAssignments.institutionId, instA.id));
      await db.delete(teacherAssignments).where(eq(teacherAssignments.institutionId, instB.id));
      await db.delete(staff).where(eq(staff.institutionId, instA.id));
      await db.delete(staff).where(eq(staff.institutionId, instB.id));
      await db
        .delete(institutionPaymentMethods)
        .where(eq(institutionPaymentMethods.institutionId, instA.id));
      await db
        .delete(institutionPaymentMethods)
        .where(eq(institutionPaymentMethods.institutionId, instB.id));
      await db.delete(institutionSettings).where(eq(institutionSettings.institutionId, instA.id));
      await db.delete(institutionSettings).where(eq(institutionSettings.institutionId, instB.id));
      await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, instA.id));
      await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, instB.id));

      // Inst A has no append-only financial/attendance/import rows, so all remaining Inst A domain entities clean up deterministically
      // (instA itself is preserved only if audit_events references it via audit_event_institution_fk)
      await db.delete(studentPlacements).where(eq(studentPlacements.institutionId, instA.id));
      await db.delete(studentEnrollments).where(eq(studentEnrollments.institutionId, instA.id));
      await db.delete(sectionOfferings).where(eq(sectionOfferings.institutionId, instA.id));
      await db.delete(sections).where(eq(sections.institutionId, instA.id));
      await db.delete(classOfferings).where(eq(classOfferings.institutionId, instA.id));
      await db.delete(schoolClasses).where(eq(schoolClasses.institutionId, instA.id));
      await db.delete(feeCategories).where(eq(feeCategories.institutionId, instA.id));
      await db.delete(students).where(eq(students.institutionId, instA.id));
      await db.delete(academicSessions).where(eq(academicSessions.institutionId, instA.id));
      await db
        .delete(institutionMemberships)
        .where(eq(institutionMemberships.institutionId, instA.id));
      await db.delete(users).where(eq(users.id, principalA.id));
      await db.delete(users).where(eq(users.id, ownerA.id));

      // Verify zero non-append-only fixture records remain
      expect(
        await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, ownerA.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ id: sessions.id })
          .from(sessions)
          .where(eq(sessions.userId, principalA.id)),
      ).toHaveLength(0);
      expect(
        await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, ownerB.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ id: guardianContacts.id })
          .from(guardianContacts)
          .where(eq(guardianContacts.institutionId, instB.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ id: teacherAssignments.id })
          .from(teacherAssignments)
          .where(eq(teacherAssignments.institutionId, instB.id)),
      ).toHaveLength(0);
      expect(
        await db.select({ id: staff.id }).from(staff).where(eq(staff.institutionId, instB.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select({ id: schoolClasses.id })
          .from(schoolClasses)
          .where(eq(schoolClasses.institutionId, instA.id)),
      ).toHaveLength(0);
      expect(
        await db.select({ id: users.id }).from(users).where(eq(users.id, principalA.id)),
      ).toHaveLength(0);
      expect(
        await db.select({ id: users.id }).from(users).where(eq(users.id, ownerA.id)),
      ).toHaveLength(0);
    }
  });

  it('enforces owner_seat_invitation_tenant_fk with ON DELETE SET NULL (invitation_id) in PostgreSQL', async () => {
    const { eq } = await import('drizzle-orm');
    const { institutionInvitations, institutionOwnerSeats, institutions, users } =
      await import('../src/db/schema.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date();
    const [creator] = await db
      .insert(users)
      .values({
        email: `d7-seat-creator-${suffix}@schoovanta.test`,
        fullName: 'Seat Creator',
        passwordHash: await hashPassword('Seat-Creator-123!'),
        isActive: true,
      })
      .returning({ id: users.id });
    const [instA] = await db
      .insert(institutions)
      .values({ name: `D7 Seat A ${suffix}`, slug: `d7-seat-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `D7 Seat B ${suffix}`, slug: `d7-seat-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id });

    try {
      const [invB] = await db
        .insert(institutionInvitations)
        .values({
          institutionId: instB.id,
          invitedEmail: `owner-b-${suffix}@schoovanta.test`,
          intendedRole: 'school_owner',
          tokenHash: `d7-seat-hash-${suffix}`.padEnd(64, '0').slice(0, 64),
          expiresAt: new Date(now.getTime() + 3600_000),
          createdByUserId: creator.id,
        })
        .returning({ id: institutionInvitations.id });

      // Cross-tenant reference (Inst A seat -> Inst B invitation) must be rejected by PostgreSQL
      await expect(
        db.insert(institutionOwnerSeats).values({
          institutionId: instA.id,
          seatNumber: 1,
          invitationId: invB.id,
          status: 'pending',
        }),
      ).rejects.toThrow();

      // Same-tenant reference (Inst B seat -> Inst B invitation) succeeds
      const [seatB] = await db
        .insert(institutionOwnerSeats)
        .values({
          institutionId: instB.id,
          seatNumber: 1,
          invitationId: invB.id,
          status: 'pending',
        })
        .returning({ id: institutionOwnerSeats.id });
      expect(seatB.id).toBeTruthy();

      // Nullable invitation_id succeeds
      const [seatANull] = await db
        .insert(institutionOwnerSeats)
        .values({
          institutionId: instA.id,
          seatNumber: 2,
          invitationId: null,
          status: 'pending',
        })
        .returning({ id: institutionOwnerSeats.id });
      expect(seatANull.id).toBeTruthy();

      // Deleting invB sets ONLY invitation_id to NULL while preserving institution_id
      await db.delete(institutionInvitations).where(eq(institutionInvitations.id, invB.id));
      const [seatBAfterDelete] = await db
        .select({
          institutionId: institutionOwnerSeats.institutionId,
          invitationId: institutionOwnerSeats.invitationId,
        })
        .from(institutionOwnerSeats)
        .where(eq(institutionOwnerSeats.id, seatB.id));
      expect(seatBAfterDelete.institutionId).toBe(instB.id);
      expect(seatBAfterDelete.invitationId).toBeNull();
    } finally {
      await db
        .delete(institutionOwnerSeats)
        .where(eq(institutionOwnerSeats.institutionId, instA.id));
      await db
        .delete(institutionOwnerSeats)
        .where(eq(institutionOwnerSeats.institutionId, instB.id));
      await db
        .delete(institutionInvitations)
        .where(eq(institutionInvitations.institutionId, instA.id));
      await db
        .delete(institutionInvitations)
        .where(eq(institutionInvitations.institutionId, instB.id));
      await db.delete(institutions).where(eq(institutions.id, instA.id));
      await db.delete(institutions).where(eq(institutions.id, instB.id));
      await db.delete(users).where(eq(users.id, creator.id));
    }
  });
});

describe('Day 8 PG 17 Institution Onboarding & Settings Persistence', () => {
  it('persists regional/policy settings, enforces limited-role authority, and keeps onboarding_pending profile read-only', async () => {
    const { createHash, randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { eq } = await import('drizzle-orm');
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      institutionMemberships,
      institutionOwnerSeats,
      institutions,
      membershipRoles,
      sessions,
      users,
    } = await import('../src/db/schema.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = randomUUID().slice(0, 8);
    const ownerEmail = `d8-owner-${suffix}@schoovanta.test`;
    const principalEmail = `d8-principal-${suffix}@schoovanta.test`;
    const onboardingOwnerEmail = `d8-onboard-${suffix}@schoovanta.test`;
    const passwordHash = await hashPassword('Day8StrongPass!123');

    const [owner] = await db
      .insert(users)
      .values({ email: ownerEmail, fullName: 'Day8 Owner', passwordHash, isActive: true })
      .returning({ id: users.id });
    const [principal] = await db
      .insert(users)
      .values({ email: principalEmail, fullName: 'Day8 Principal', passwordHash, isActive: true })
      .returning({ id: users.id });
    const [onboardingOwner] = await db
      .insert(users)
      .values({
        email: onboardingOwnerEmail,
        fullName: 'Day8 Onboard Owner',
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });

    const [activeInst] = await db
      .insert(institutions)
      .values({
        name: `Day8 Active ${suffix}`,
        slug: `d8-active-${suffix}`,
        status: 'active',
        timezone: 'Asia/Kolkata',
        locale: 'en-IN',
        currency: 'INR',
      })
      .returning({ id: institutions.id, slug: institutions.slug });

    const [pendingInst] = await db
      .insert(institutions)
      .values({
        name: `Day8 Pending ${suffix}`,
        slug: `d8-pending-${suffix}`,
        status: 'onboarding_pending',
        timezone: 'Asia/Kolkata',
        locale: 'en-IN',
        currency: 'INR',
      })
      .returning({ id: institutions.id, slug: institutions.slug });

    const [ownerMem] = await db
      .insert(institutionMemberships)
      .values({
        institutionId: activeInst.id,
        userId: owner.id,
        status: 'active',
        joinedAt: new Date(),
      })
      .returning({ id: institutionMemberships.id });
    await db.insert(membershipRoles).values({
      institutionId: activeInst.id,
      membershipId: ownerMem.id,
      role: 'school_owner',
    });

    const [principalMem] = await db
      .insert(institutionMemberships)
      .values({
        institutionId: activeInst.id,
        userId: principal.id,
        status: 'active',
        joinedAt: new Date(),
      })
      .returning({ id: institutionMemberships.id });
    await db.insert(membershipRoles).values({
      institutionId: activeInst.id,
      membershipId: principalMem.id,
      role: 'principal',
    });

    const [onboardMem] = await db
      .insert(institutionMemberships)
      .values({
        institutionId: pendingInst.id,
        userId: onboardingOwner.id,
        status: 'active',
        joinedAt: new Date(),
      })
      .returning({ id: institutionMemberships.id });
    await db.insert(membershipRoles).values({
      institutionId: pendingInst.id,
      membershipId: onboardMem.id,
      role: 'school_owner',
    });

    await db.insert(institutionOwnerSeats).values([
      {
        institutionId: pendingInst.id,
        seatNumber: 1,
        userId: onboardingOwner.id,
        status: 'active',
      },
      {
        institutionId: pendingInst.id,
        seatNumber: 2,
        userId: null,
        status: 'pending',
      },
    ]);

    const ownerSessionId = randomUUID();
    const principalSessionId = randomUUID();
    const onboardSessionId = randomUUID();
    const expiresAt = new Date(Date.now() + 3600_000);
    const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');
    await db.insert(sessions).values([
      {
        id: ownerSessionId,
        userId: owner.id,
        activeInstitutionId: activeInst.id,
        tokenHash: hashToken(`d8-owner-${suffix}`),
        expiresAt,
      },
      {
        id: principalSessionId,
        userId: principal.id,
        activeInstitutionId: activeInst.id,
        tokenHash: hashToken(`d8-principal-${suffix}`),
        expiresAt,
      },
      {
        id: onboardSessionId,
        userId: onboardingOwner.id,
        activeInstitutionId: pendingInst.id,
        tokenHash: hashToken(`d8-onboard-${suffix}`),
        expiresAt,
      },
    ]);

    const csrf = `d8-csrf-${suffix}`;
    const mutHeaders = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const ownerCookie = `schoovanta_access=${signAccessToken(owner.id, ownerSessionId)}; schoovanta_csrf=${csrf}`;
    const principalCookie = `schoovanta_access=${signAccessToken(principal.id, principalSessionId)}; schoovanta_csrf=${csrf}`;
    const onboardCookie = `schoovanta_access=${signAccessToken(onboardingOwner.id, onboardSessionId)}; schoovanta_csrf=${csrf}`;

    try {
      // 1. Owner updates regional + attendance + calendar settings in PostgreSQL
      const patchRes = await request(app)
        .patch('/api/v1/school/settings')
        .set('Cookie', ownerCookie)
        .set(mutHeaders)
        .set('x-institution-slug', activeInst.slug)
        .send({
          timezone: 'America/New_York',
          locale: 'en-US',
          currency: 'USD',
          attendancePolicy: {
            markingWindow: { opensAt: '08:00', closesAt: '10:00' },
            lateCutoff: '08:20',
            holidays: { weekdays: [0, 6], dates: ['2026-12-25'] },
            leaveStatuses: ['sick', 'excused'],
            excusedEnabled: true,
            halfDayEnabled: false,
          },
          calendarPolicy: {
            workingDays: [1, 2, 3, 4, 5],
            holidays: [{ date: '2026-12-25', name: 'Winter Holiday' }],
          },
        });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.data.institution.currency).toBe('USD');

      const [persistedInst] = await db
        .select()
        .from(institutions)
        .where(eq(institutions.id, activeInst.id));
      expect(persistedInst.timezone).toBe('America/New_York');
      expect(persistedInst.locale).toBe('en-US');
      expect(persistedInst.currency).toBe('USD');

      // 2. Principal cannot mutate regional/identity fields, but CAN mutate attendance/calendar policies
      const principalDenied = await request(app)
        .patch('/api/v1/school/settings')
        .set('Cookie', principalCookie)
        .set(mutHeaders)
        .set('x-institution-slug', activeInst.slug)
        .send({ currency: 'EUR' });
      expect(principalDenied.status).toBe(403);
      expect(principalDenied.body.error.code).toBe('INSUFFICIENT_ROLE_AUTHORITY');

      const principalAllowed = await request(app)
        .patch('/api/v1/school/settings')
        .set('Cookie', principalCookie)
        .set(mutHeaders)
        .set('x-institution-slug', activeInst.slug)
        .send({ attendancePolicy: { halfDayEnabled: true } });
      expect(principalAllowed.status).toBe(200);

      // 3. Onboarding owner can view profile and owner-seat progress, but cannot mutate it.
      const onboardGet = await request(app)
        .get('/api/v1/institutions/current/onboarding')
        .set('Cookie', onboardCookie)
        .set('x-institution-slug', pendingInst.slug);
      expect(onboardGet.status).toBe(200);
      expect(onboardGet.body.data.institution.name).toBe('Day8 Pending ' + suffix);
      expect(onboardGet.body.data.institution.timezone).toBe('Asia/Kolkata');
      expect(onboardGet.body.data.institution.locale).toBe('en-IN');
      expect(onboardGet.body.data.institution.currency).toBe('INR');
      expect(onboardGet.body.data.seats).toHaveLength(2);

      const onboardPatch = await request(app)
        .patch('/api/v1/institutions/current/onboarding')
        .set('Cookie', onboardCookie)
        .set(mutHeaders)
        .set('x-institution-slug', pendingInst.slug)
        .send({ name: 'Unauthorized Day8 Change ' + suffix });
      expect(onboardPatch.status).toBe(404);

      const onboardGetAfterPatch = await request(app)
        .get('/api/v1/institutions/current/onboarding')
        .set('Cookie', onboardCookie)
        .set('x-institution-slug', pendingInst.slug);
      expect(onboardGetAfterPatch.status).toBe(200);
      expect(onboardGetAfterPatch.body.data.institution.name).toBe('Day8 Pending ' + suffix);
      expect(onboardGetAfterPatch.body.data.institution.status).toBe('onboarding_pending');

      // School operational settings remain blocked while onboarding_pending
      const blockedSettings = await request(app)
        .patch('/api/v1/school/settings')
        .set('Cookie', onboardCookie)
        .set(mutHeaders)
        .set('x-institution-slug', pendingInst.slug)
        .send({ currency: 'USD' });
      expect(blockedSettings.status).toBe(403);
      expect(blockedSettings.body.error.code).toBe('INSTITUTION_ACCESS_DENIED');
    } finally {
      await db.delete(sessions).where(eq(sessions.userId, owner.id));
      await db.delete(sessions).where(eq(sessions.userId, principal.id));
      await db.delete(sessions).where(eq(sessions.userId, onboardingOwner.id));
    }
  });
});

describe('Day 9 PG 17 Academic Years April–March Invariant & Lifecycle', () => {
  it('enforces academic_session_april_march_check, non-overlap, partial PATCH, lifecycle, and tenant isolation in PostgreSQL', async () => {
    const { createHash, randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { eq } = await import('drizzle-orm');
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      academicSessions,
      institutionMemberships,
      institutions,
      membershipRoles,
      sessions,
      users,
    } = await import('../src/db/schema.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = randomUUID().slice(0, 8);
    const passwordHash = await hashPassword('Day9StrongPass!123');

    const [ownerA] = await db
      .insert(users)
      .values({
        email: `d9-a-${suffix}@schoovanta.test`,
        fullName: 'D9 A',
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });
    const [ownerB] = await db
      .insert(users)
      .values({
        email: `d9-b-${suffix}@schoovanta.test`,
        fullName: 'D9 B',
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });
    const [instA] = await db
      .insert(institutions)
      .values({ name: `D9 Inst A ${suffix}`, slug: `d9-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `D9 Inst B ${suffix}`, slug: `d9-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });

    const [memA] = await db
      .insert(institutionMemberships)
      .values({
        institutionId: instA.id,
        userId: ownerA.id,
        status: 'active',
        joinedAt: new Date(),
      })
      .returning({ id: institutionMemberships.id });
    const [memB] = await db
      .insert(institutionMemberships)
      .values({
        institutionId: instB.id,
        userId: ownerB.id,
        status: 'active',
        joinedAt: new Date(),
      })
      .returning({ id: institutionMemberships.id });
    await db.insert(membershipRoles).values([
      { institutionId: instA.id, membershipId: memA.id, role: 'school_owner' },
      { institutionId: instB.id, membershipId: memB.id, role: 'school_owner' },
    ]);

    const sessAId = randomUUID();
    const sessBId = randomUUID();
    const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');
    await db.insert(sessions).values([
      {
        id: sessAId,
        userId: ownerA.id,
        activeInstitutionId: instA.id,
        tokenHash: hashToken(`d9-a-${suffix}`),
        expiresAt: new Date(Date.now() + 3600_000),
      },
      {
        id: sessBId,
        userId: ownerB.id,
        activeInstitutionId: instB.id,
        tokenHash: hashToken(`d9-b-${suffix}`),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    ]);

    const csrf = `d9-csrf-${suffix}`;
    const mutHeaders = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const cookieA = `schoovanta_access=${signAccessToken(ownerA.id, sessAId)}; schoovanta_csrf=${csrf}`;
    const cookieB = `schoovanta_access=${signAccessToken(ownerB.id, sessBId)}; schoovanta_csrf=${csrf}`;

    try {
      // 1. PostgreSQL rejects invalid April-March inserts directly
      await expect(
        db.insert(academicSessions).values({
          institutionId: instA.id,
          name: 'Invalid PG Insert',
          startsOn: '2027-04-02',
          endsOn: '2028-03-31',
        }),
      ).rejects.toThrow();

      // 2. HTTP create valid leap-year session (2027-04-01 -> 2028-03-31)
      const createA = await request(app)
        .post('/api/v1/school/academic-sessions')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({ name: '2027-28', startsOn: '2027-04-01', endsOn: '2028-03-31' });
      expect(createA.status).toBe(201);
      const idA = createA.body.data.id as string;

      // 3. Partial PATCH that breaks April-March is rejected (400)
      const badPartial = await request(app)
        .patch(`/api/v1/school/academic-sessions/${idA}`)
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ startsOn: '2028-04-01' });
      expect(badPartial.status).toBe(400);

      // 4. Direct PG update violating April-March is rejected
      await expect(
        db
          .update(academicSessions)
          .set({ endsOn: '2028-03-30' })
          .where(eq(academicSessions.id, idA)),
      ).rejects.toThrow();

      // 5. Same dates allowed in Tenant B, rejected as duplicate/overlap in Tenant A
      const dupA = await request(app)
        .post('/api/v1/school/academic-sessions')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ name: '2027-28-dup', startsOn: '2027-04-01', endsOn: '2028-03-31' });
      expect(dupA.status).toBe(409);
      const createB = await request(app)
        .post('/api/v1/school/academic-sessions')
        .set('Cookie', cookieB)
        .set(mutHeaders)
        .send({ name: '2027-28', startsOn: '2027-04-01', endsOn: '2028-03-31' });
      expect(createB.status).toBe(201);

      // 6. Tenant B cannot mutate Tenant A's session
      expect(
        (
          await request(app)
            .patch(`/api/v1/school/academic-sessions/${idA}`)
            .set('Cookie', cookieB)
            .set(mutHeaders)
            .set('x-institution-slug', instA.slug)
            .send({ name: 'Cross Tenant' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/v1/school/academic-sessions/${idA}/activate`)
            .set('Cookie', cookieB)
            .set(mutHeaders)
        ).status,
      ).toBe(404);

      // 7. Activate -> edit blocked -> deactivate -> archive
      expect(
        (
          await request(app)
            .post(`/api/v1/school/academic-sessions/${idA}/activate`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .patch(`/api/v1/school/academic-sessions/${idA}`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
            .send({ name: 'Cannot Edit Active' })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .post(`/api/v1/school/academic-sessions/${idA}/deactivate`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .post(`/api/v1/school/academic-sessions/${idA}/archive`)
            .set('Cookie', cookieA)
            .set(mutHeaders)
        ).status,
      ).toBe(200);
    } finally {
      await db.delete(sessions).where(eq(sessions.userId, ownerA.id));
      await db.delete(sessions).where(eq(sessions.userId, ownerB.id));
    }
  });
});

describe('Day 10 PG 17 Classes, Offerings, Sections & Historical Integrity', () => {
  it('enforces atomic class+offering creation, inactive-class guard, cross-year Section reuse, teacher-assignment historical integrity, and tenant isolation', async () => {
    const { createHash, randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { and, eq } = await import('drizzle-orm');
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      academicSessions,
      auditEvents,
      institutionMemberships,
      institutions,
      membershipRoles,
      schoolClasses,
      sections,
      sessions,
      staff,
      teacherAssignments,
      users,
    } = await import('../src/db/schema.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = randomUUID().slice(0, 8);
    const passwordHash = await hashPassword('Day10StrongPass!123');

    const [ownerA] = await db
      .insert(users)
      .values({
        email: `d10-a-${suffix}@schoovanta.test`,
        fullName: 'D10 A',
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });
    const [ownerB] = await db
      .insert(users)
      .values({
        email: `d10-b-${suffix}@schoovanta.test`,
        fullName: 'D10 B',
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });
    const [teacherAUser] = await db
      .insert(users)
      .values({
        email: `d10-t-${suffix}@schoovanta.test`,
        fullName: 'D10 Teacher',
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });

    const [instA] = await db
      .insert(institutions)
      .values({ name: `D10 Inst A ${suffix}`, slug: `d10-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `D10 Inst B ${suffix}`, slug: `d10-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });

    const [memA] = await db
      .insert(institutionMemberships)
      .values({
        institutionId: instA.id,
        userId: ownerA.id,
        status: 'active',
        joinedAt: new Date(),
      })
      .returning({ id: institutionMemberships.id });
    const [memB] = await db
      .insert(institutionMemberships)
      .values({
        institutionId: instB.id,
        userId: ownerB.id,
        status: 'active',
        joinedAt: new Date(),
      })
      .returning({ id: institutionMemberships.id });
    await db.insert(institutionMemberships).values({
      institutionId: instA.id,
      userId: teacherAUser.id,
      status: 'active',
      joinedAt: new Date(),
    });

    await db.insert(membershipRoles).values([
      { institutionId: instA.id, membershipId: memA.id, role: 'school_owner' },
      { institutionId: instB.id, membershipId: memB.id, role: 'school_owner' },
    ]);

    const [staffA] = await db
      .insert(staff)
      .values({
        institutionId: instA.id,
        userId: teacherAUser.id,
        fullName: 'D10 Teacher',
        designation: 'Teacher',
      })
      .returning({ id: staff.id });

    const [ayA1] = await db
      .insert(academicSessions)
      .values({
        institutionId: instA.id,
        name: '2027-28',
        startsOn: '2027-04-01',
        endsOn: '2028-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    const [ayA2] = await db
      .insert(academicSessions)
      .values({
        institutionId: instA.id,
        name: '2028-29',
        startsOn: '2028-04-01',
        endsOn: '2029-03-31',
        status: 'planned',
      })
      .returning({ id: academicSessions.id });

    const sessAId = randomUUID();
    const sessBId = randomUUID();
    const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');
    await db.insert(sessions).values([
      {
        id: sessAId,
        userId: ownerA.id,
        activeInstitutionId: instA.id,
        tokenHash: hashToken(`d10-a-${suffix}`),
        expiresAt: new Date(Date.now() + 3600_000),
      },
      {
        id: sessBId,
        userId: ownerB.id,
        activeInstitutionId: instB.id,
        tokenHash: hashToken(`d10-b-${suffix}`),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    ]);

    const csrf = `d10-csrf-${suffix}`;
    const mutHeaders = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const cookieA = `schoovanta_access=${signAccessToken(ownerA.id, sessAId)}; schoovanta_csrf=${csrf}`;
    const cookieB = `schoovanta_access=${signAccessToken(ownerB.id, sessBId)}; schoovanta_csrf=${csrf}`;

    try {
      // 1. Atomic rollback when combined class+offering fails on missing academicSessionId
      const rollbackName = `Rollback-${suffix}`;
      const rollbackRes = await request(app)
        .post('/api/v1/school/classes')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .set('x-institution-slug', instA.slug)
        .send({
          name: rollbackName,
          sortOrder: 1,
          academicSessionId: randomUUID(),
          sectionsEnabled: true,
        });
      expect(rollbackRes.status).toBe(404);
      const orphanClasses = await db
        .select({ id: schoolClasses.id })
        .from(schoolClasses)
        .where(
          and(eq(schoolClasses.institutionId, instA.id), eq(schoolClasses.name, rollbackName)),
        );
      expect(orphanClasses).toHaveLength(0);

      // 2. Atomic combined class+offering creation (sectioned) + unsectioned class (no fake sections)
      const createSectioned = await request(app)
        .post('/api/v1/school/classes')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({
          name: 'Class 1',
          sortOrder: 1,
          academicSessionId: ayA1.id,
          sectionsEnabled: true,
        });
      expect(createSectioned.status).toBe(201);
      const class1Id = createSectioned.body.data.id as string;
      const off1Y1Id = createSectioned.body.data.offering.id as string;

      const createUnsectioned = await request(app)
        .post('/api/v1/school/classes')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({
          name: 'Play Group (PG)',
          sortOrder: 0,
          academicSessionId: ayA1.id,
          sectionsEnabled: false,
        });
      expect(createUnsectioned.status).toBe(201);
      const pgSections = await db
        .select({ id: sections.id })
        .from(sections)
        .where(eq(sections.schoolClassId, createUnsectioned.body.data.id));
      expect(pgSections).toHaveLength(0);

      // 3. Stable Section identity across two academic years with separate SectionOfferings
      const secY1 = await request(app)
        .post('/api/v1/school/sections')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ classOfferingId: off1Y1Id, code: 'A', label: 'Section A' });
      expect(secY1.status).toBe(201);

      const off1Y2 = await request(app)
        .post('/api/v1/school/class-offerings')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ schoolClassId: class1Id, academicSessionId: ayA2.id, sectionsEnabled: true });
      expect(off1Y2.status).toBe(201);
      const off1Y2Id = off1Y2.body.data.id as string;

      const secY2 = await request(app)
        .post('/api/v1/school/sections')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ classOfferingId: off1Y2Id, code: 'A', label: 'Rose' });
      expect(secY2.status).toBe(201);
      expect(secY2.body.data.sectionId).toBe(secY1.body.data.sectionId);
      expect(secY2.body.data.id).not.toBe(secY1.body.data.id);

      // Duplicate section code in same year rejected (409)
      const dupSec = await request(app)
        .post('/api/v1/school/sections')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ classOfferingId: off1Y1Id, code: 'A', label: 'Other' });
      expect(dupSec.status).toBe(409);

      // 4. Teacher assignment historical integrity blocks section label edit and section-mode change
      const [upcomingAssignment] = await db
        .insert(teacherAssignments)
        .values({
          institutionId: instA.id,
          staffId: staffA.id,
          classOfferingId: off1Y1Id,
          sectionOfferingId: secY1.body.data.id,
          sectionsEnabled: true,
          startsOn: '2027-04-01',
          createdByUserId: ownerA.id,
        })
        .returning({ id: teacherAssignments.id });

      const cancellation = await request(app)
        .post(`/api/v1/people/teacher-assignments/${upcomingAssignment.id}/cancel`)
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ reason: 'Teacher schedule changed' });
      expect(cancellation.status).toBe(200);
      expect(cancellation.body.data).toMatchObject({
        id: upcomingAssignment.id,
        cancellationReason: 'Teacher schedule changed',
      });
      expect(cancellation.body.data.cancelledAt).toBeTruthy();

      const replacementAssignment = await request(app)
        .post('/api/v1/people/teacher-assignments')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({
          staffId: staffA.id,
          classOfferingId: off1Y1Id,
          sectionOfferingId: secY1.body.data.id,
          startsOn: '2027-04-01',
        });
      expect(replacementAssignment.status).toBe(201);

      const blockedSecEdit = await request(app)
        .patch(`/api/v1/school/sections/${secY1.body.data.id}`)
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ label: 'Tampered' });
      expect(blockedSecEdit.status).toBe(409);
      expect(blockedSecEdit.body.error.code).toBe('HISTORICAL_RECORDS_EXIST');

      const blockedModeToggle = await request(app)
        .patch(`/api/v1/school/class-offerings/${off1Y1Id}`)
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ sectionsEnabled: false });
      expect(blockedModeToggle.status).toBe(409);
      expect(blockedModeToggle.body.error.code).toBe('HISTORICAL_RECORDS_EXIST');

      // Year 2 offering (no historical records yet) can still update label
      const okSecY2Edit = await request(app)
        .patch(`/api/v1/school/sections/${secY2.body.data.id}`)
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ label: 'Lotus' });
      expect(okSecY2Edit.status).toBe(200);

      // 5. Class deactivate blocks new offerings (409 CLASS_INACTIVE), preserves historical offerings, reactivate works
      const deactRes = await request(app)
        .post(`/api/v1/school/classes/${class1Id}/deactivate`)
        .set('Cookie', cookieA)
        .set(mutHeaders);
      expect(deactRes.status).toBe(200);
      expect(deactRes.body.data.isActive).toBe(false);

      const [ayA3] = await db
        .insert(academicSessions)
        .values({
          institutionId: instA.id,
          name: '2029-30',
          startsOn: '2029-04-01',
          endsOn: '2030-03-31',
          status: 'planned',
        })
        .returning({ id: academicSessions.id });
      const inactiveOffer = await request(app)
        .post('/api/v1/school/class-offerings')
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ schoolClassId: class1Id, academicSessionId: ayA3.id, sectionsEnabled: true });
      expect(inactiveOffer.status).toBe(409);
      expect(inactiveOffer.body.error.code).toBe('CLASS_INACTIVE');

      const reactRes = await request(app)
        .patch(`/api/v1/school/classes/${class1Id}`)
        .set('Cookie', cookieA)
        .set(mutHeaders)
        .send({ name: 'Class 1 Primary', sortOrder: 10, isActive: true });
      expect(reactRes.status).toBe(200);
      expect(reactRes.body.data.isActive).toBe(true);

      const audits = await db
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(and(eq(auditEvents.institutionId, instA.id), eq(auditEvents.resourceId, class1Id)));
      expect(audits.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          'school_class.create',
          'school_class.deactivated',
          'school_class.reactivated',
        ]),
      );

      // 6. Cross-tenant isolation: Tenant B cannot read or mutate Tenant A's class, offering, or section
      expect(
        (
          await request(app)
            .get('/api/v1/school/classes')
            .set('Cookie', cookieB)
            .set('x-institution-slug', instA.slug)
        ).body.data,
      ).toHaveLength(0);
      expect(
        (
          await request(app)
            .get('/api/v1/school/sections')
            .set('Cookie', cookieB)
            .set('x-institution-slug', instA.slug)
        ).body.data,
      ).toHaveLength(0);
      expect(
        (
          await request(app)
            .patch(`/api/v1/school/classes/${class1Id}`)
            .set('Cookie', cookieB)
            .set(mutHeaders)
            .send({ name: 'Hijack' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .patch(`/api/v1/school/sections/${secY2.body.data.id}`)
            .set('Cookie', cookieB)
            .set(mutHeaders)
            .send({ label: 'Hijack' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post('/api/v1/school/sections')
            .set('Cookie', cookieB)
            .set(mutHeaders)
            .send({ classOfferingId: off1Y2Id, code: 'Z', label: 'Section Z' })
        ).status,
      ).toBe(404);
    } finally {
      await db.delete(sessions).where(eq(sessions.userId, ownerA.id));
      await db.delete(sessions).where(eq(sessions.userId, ownerB.id));
    }
  });
});

describe('Day 11 PostgreSQL staff invitation and membership lifecycle', () => {
  it('enforces invitation replacement/reissue, tenant-scoped membership listing, session invalidation, and safe staff archive', async () => {
    const { randomUUID } = await import('node:crypto');
    const { and, eq } = await import('drizzle-orm');
    const { peopleRepository } = await import('../src/modules/people/repository.js');
    const { institutionsRepository } = await import('../src/modules/institutions/repository.js');
    const {
      auditEvents,
      emailDeliveryOutbox,
      institutionInvitations,
      institutionMemberships,
      institutionOwnerSeats,
      institutions,
      membershipRoles,
      sessions,
      staff,
      users,
    } = await import('../src/db/schema.js');

    const suffix = Date.now();
    const now = new Date();
    const [owner, teacher, accountant, tenantBUser] = await db
      .insert(users)
      .values([
        {
          email: `d11-owner-${suffix}@schoovanta.test`,
          fullName: 'Day 11 Owner',
          passwordHash: 'test-hash',
        },
        {
          email: `d11-teacher-${suffix}@schoovanta.test`,
          fullName: 'Day 11 Teacher',
          passwordHash: 'test-hash',
        },
        {
          email: `d11-accountant-${suffix}@schoovanta.test`,
          fullName: 'Day 11 Accountant',
          passwordHash: 'test-hash',
        },
        {
          email: `d11-tenant-b-${suffix}@schoovanta.test`,
          fullName: 'Tenant B User',
          passwordHash: 'test-hash',
        },
      ])
      .returning({ id: users.id });
    const [institutionA, institutionB] = await db
      .insert(institutions)
      .values([
        { name: `Day 11 Institution A ${suffix}`, slug: `d11-a-${suffix}`, status: 'active' },
        { name: `Day 11 Institution B ${suffix}`, slug: `d11-b-${suffix}`, status: 'active' },
      ])
      .returning({ id: institutions.id });

    const [ownerMembership, teacherMembership, accountantMembership, tenantBMembership] = await db
      .insert(institutionMemberships)
      .values([
        { institutionId: institutionA.id, userId: owner.id, status: 'active', joinedAt: now },
        { institutionId: institutionA.id, userId: teacher.id, status: 'active', joinedAt: now },
        { institutionId: institutionA.id, userId: accountant.id, status: 'active', joinedAt: now },
        { institutionId: institutionB.id, userId: tenantBUser.id, status: 'active', joinedAt: now },
      ])
      .returning({
        id: institutionMemberships.id,
        institutionId: institutionMemberships.institutionId,
      });

    const ownerMembershipId = ownerMembership.id;
    const teacherMembershipId = teacherMembership.id;
    const accountantMembershipId = accountantMembership.id;
    const tenantBMembershipId = tenantBMembership.id;

    await db.insert(membershipRoles).values([
      { institutionId: institutionA.id, membershipId: ownerMembershipId, role: 'school_owner' },
      { institutionId: institutionA.id, membershipId: teacherMembershipId, role: 'teacher' },
      { institutionId: institutionA.id, membershipId: accountantMembershipId, role: 'accountant' },
      { institutionId: institutionB.id, membershipId: tenantBMembershipId, role: 'school_owner' },
    ]);
    await db.insert(institutionOwnerSeats).values({
      institutionId: institutionA.id,
      seatNumber: 1,
      userId: owner.id,
      membershipId: ownerMembershipId,
      status: 'active',
    });

    const [teacherSession] = await db
      .insert(sessions)
      .values({
        userId: teacher.id,
        activeInstitutionId: institutionA.id,
        tokenHash: `d11-teacher-session-${suffix}`,
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      })
      .returning({ id: sessions.id });
    const [accountantSession] = await db
      .insert(sessions)
      .values({
        userId: accountant.id,
        activeInstitutionId: institutionA.id,
        tokenHash: `d11-accountant-session-${suffix}`,
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      })
      .returning({ id: sessions.id });
    const [ownerSession] = await db
      .insert(sessions)
      .values({
        userId: owner.id,
        activeInstitutionId: institutionA.id,
        tokenHash: `d11-owner-session-${suffix}`,
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      })
      .returning({ id: sessions.id });

    const [teacherStaff] = await db
      .insert(staff)
      .values({
        institutionId: institutionA.id,
        userId: teacher.id,
        fullName: 'Day 11 Teacher',
        designation: 'Teacher',
      })
      .returning({ id: staff.id });
    const [ownerStaff] = await db
      .insert(staff)
      .values({
        institutionId: institutionA.id,
        userId: owner.id,
        fullName: 'Day 11 Owner',
        designation: 'School Owner',
      })
      .returning({ id: staff.id });

    const invitationId = randomUUID();
    const reissuedInvitationId = randomUUID();
    const encryptedOutbox = {
      keyVersion: 'test-v1',
      ciphertext: 'test-ciphertext',
      iv: 'test-iv',
      authTag: 'test-auth-tag',
    };

    try {
      const createdInvitation = await peopleRepository.inviteStaffMember!({
        institutionId: institutionA.id,
        actorUserId: owner.id,
        invitedEmail: `d11-invite-${suffix}@schoovanta.test`,
        intendedRole: 'teacher',
        invitationId,
        tokenHash: 'a'.repeat(64),
        encryptedOutbox,
        providerIdempotencyKey: `d11-invite-outbox-${suffix}`,
        now,
      });
      expect(createdInvitation.invitationId).toBe(invitationId);

      const listedInvitations = await peopleRepository.listStaffInvitations!(institutionA.id, now);
      expect(listedInvitations).toContainEqual(
        expect.objectContaining({ id: invitationId, status: 'pending', intendedRole: 'teacher' }),
      );
      expect(await peopleRepository.listStaffInvitations!(institutionB.id, now)).toHaveLength(0);

      expect(
        await peopleRepository.revokeStaffInvitation!({
          institutionId: institutionA.id,
          actorUserId: owner.id,
          invitationId,
          now,
        }),
      ).toBe('revoked');

      const reissued = await peopleRepository.reissueStaffInvitation!({
        institutionId: institutionA.id,
        actorUserId: owner.id,
        invitationId,
        newInvitationId: reissuedInvitationId,
        tokenHash: 'b'.repeat(64),
        encryptedOutbox: { ...encryptedOutbox, ciphertext: 'reissued-ciphertext' },
        providerIdempotencyKey: `d11-reissued-outbox-${suffix}`,
        now: new Date(now.getTime() + 1_000),
      });
      expect(reissued).toEqual({ ok: true, invitationId: reissuedInvitationId });

      const [oldInvitation] = await db
        .select({ revokedAt: institutionInvitations.revokedAt })
        .from(institutionInvitations)
        .where(eq(institutionInvitations.id, invitationId));
      expect(oldInvitation.revokedAt).not.toBeNull();
      const [newOutbox] = await db
        .select({ invitationId: emailDeliveryOutbox.invitationId })
        .from(emailDeliveryOutbox)
        .where(eq(emailDeliveryOutbox.invitationId, reissuedInvitationId));
      expect(newOutbox.invitationId).toBe(reissuedInvitationId);

      const membershipsA = await institutionsRepository.listMemberships(institutionA.id);
      const membershipsB = await institutionsRepository.listMemberships(institutionB.id);
      expect(membershipsA.map((row) => row.id)).toEqual(
        expect.arrayContaining([ownerMembershipId, teacherMembershipId, accountantMembershipId]),
      );
      expect(membershipsA.map((row) => row.id)).not.toContain(tenantBMembershipId);
      expect(membershipsB.map((row) => row.id)).toEqual([tenantBMembershipId]);

      const suspended = await institutionsRepository.updateMembershipStatus({
        actorUserId: owner.id,
        institutionId: institutionA.id,
        membershipId: accountantMembershipId,
        action: 'suspend',
        reason: 'Day 11 database integration test',
        now,
      });
      expect(suspended).toMatchObject({ ok: true, membershipStatus: 'suspended' });
      const [suspendedSession] = await db
        .select({ activeInstitutionId: sessions.activeInstitutionId })
        .from(sessions)
        .where(eq(sessions.id, accountantSession.id));
      expect(suspendedSession.activeInstitutionId).toBeNull();

      const reactivated = await institutionsRepository.updateMembershipStatus({
        actorUserId: owner.id,
        institutionId: institutionA.id,
        membershipId: accountantMembershipId,
        action: 'reactivate',
        reason: 'Day 11 reactivation integration test',
        now: new Date(now.getTime() + 2_000),
      });
      expect(reactivated).toMatchObject({ ok: true, membershipStatus: 'active' });

      const revokedSessionId = randomUUID();
      const [newAccountantSession] = await db
        .insert(sessions)
        .values({
          id: revokedSessionId,
          userId: accountant.id,
          activeInstitutionId: institutionA.id,
          tokenHash: `d11-accountant-session-revoke-${suffix}`,
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        })
        .returning({ id: sessions.id });
      const revoked = await institutionsRepository.updateMembershipStatus({
        actorUserId: owner.id,
        institutionId: institutionA.id,
        membershipId: accountantMembershipId,
        action: 'revoke',
        reason: 'Day 11 terminal revocation integration test',
        now: new Date(now.getTime() + 3_000),
      });
      expect(revoked).toMatchObject({ ok: true, membershipStatus: 'revoked' });
      const [revokedSession] = await db
        .select({ activeInstitutionId: sessions.activeInstitutionId })
        .from(sessions)
        .where(eq(sessions.id, newAccountantSession.id));
      expect(revokedSession.activeInstitutionId).toBeNull();
      const [revokedRole] = await db
        .select({ revokedAt: membershipRoles.revokedAt })
        .from(membershipRoles)
        .where(
          and(
            eq(membershipRoles.institutionId, institutionA.id),
            eq(membershipRoles.membershipId, accountantMembershipId),
          ),
        );
      expect(revokedRole.revokedAt).not.toBeNull();

      const archived = await peopleRepository.archiveStaff({
        institutionId: institutionA.id,
        actorUserId: owner.id,
        staffId: teacherStaff.id,
        effectiveDate: '2026-12-24',
      });
      expect(archived.employmentStatus).toBe('inactive');
      const [teacherMembershipAfterArchive] = await db
        .select({ status: institutionMemberships.status })
        .from(institutionMemberships)
        .where(eq(institutionMemberships.id, teacherMembershipId));
      expect(teacherMembershipAfterArchive.status).toBe('suspended');
      const [teacherSessionAfterArchive] = await db
        .select({ activeInstitutionId: sessions.activeInstitutionId })
        .from(sessions)
        .where(eq(sessions.id, teacherSession.id));
      expect(teacherSessionAfterArchive.activeInstitutionId).toBeNull();
      const [teacherRoleAfterArchive] = await db
        .select({ revokedAt: membershipRoles.revokedAt })
        .from(membershipRoles)
        .where(
          and(
            eq(membershipRoles.institutionId, institutionA.id),
            eq(membershipRoles.membershipId, teacherMembershipId),
          ),
        );
      expect(teacherRoleAfterArchive.revokedAt).toBeNull();

      await expect(
        peopleRepository.archiveStaff({
          institutionId: institutionA.id,
          actorUserId: owner.id,
          staffId: ownerStaff.id,
          effectiveDate: '2026-12-24',
        }),
      ).rejects.toMatchObject({ code: 'STAFF_OWNER_SEAT_ARCHIVE_BLOCKED' });
      const [ownerStaffAfterBlockedArchive] = await db
        .select({ employmentStatus: staff.employmentStatus })
        .from(staff)
        .where(eq(staff.id, ownerStaff.id));
      expect(ownerStaffAfterBlockedArchive.employmentStatus).toBe('active');
      const [ownerSessionAfterBlockedArchive] = await db
        .select({ activeInstitutionId: sessions.activeInstitutionId })
        .from(sessions)
        .where(eq(sessions.id, ownerSession.id));
      expect(ownerSessionAfterBlockedArchive.activeInstitutionId).toBe(institutionA.id);

      const day11Audit = await db
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.institutionId, institutionA.id));
      expect(day11Audit.map((row) => row.action)).toEqual(
        expect.arrayContaining([
          'people.staff.invited',
          'people.staff.invitation_revoked',
          'people.staff.invitation_reissued',
          'membership.suspended',
          'membership.active',
          'membership.revoked',
          'staff.archive',
        ]),
      );
    } finally {
      await db
        .delete(emailDeliveryOutbox)
        .where(and(eq(emailDeliveryOutbox.invitationId, invitationId)));
      await db
        .delete(emailDeliveryOutbox)
        .where(eq(emailDeliveryOutbox.invitationId, reissuedInvitationId));
      await db.delete(institutionInvitations).where(eq(institutionInvitations.id, invitationId));
      await db
        .delete(institutionInvitations)
        .where(eq(institutionInvitations.id, reissuedInvitationId));
      await db.delete(auditEvents).where(eq(auditEvents.institutionId, institutionA.id));
      await db.delete(staff).where(eq(staff.institutionId, institutionA.id));
      await db.delete(sessions).where(eq(sessions.userId, owner.id));
      await db.delete(sessions).where(eq(sessions.userId, teacher.id));
      await db.delete(sessions).where(eq(sessions.userId, accountant.id));
      await db
        .delete(institutionOwnerSeats)
        .where(eq(institutionOwnerSeats.institutionId, institutionA.id));
      await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, institutionA.id));
      await db.delete(membershipRoles).where(eq(membershipRoles.institutionId, institutionB.id));
      await db
        .delete(institutionMemberships)
        .where(eq(institutionMemberships.institutionId, institutionA.id));
      await db
        .delete(institutionMemberships)
        .where(eq(institutionMemberships.institutionId, institutionB.id));
      await db.delete(institutions).where(eq(institutions.id, institutionA.id));
      await db.delete(institutions).where(eq(institutions.id, institutionB.id));
      await db.delete(users).where(eq(users.id, owner.id));
      await db.delete(users).where(eq(users.id, teacher.id));
      await db.delete(users).where(eq(users.id, accountant.id));
      await db.delete(users).where(eq(users.id, tenantBUser.id));
    }
  });
});

describe('Teacher monthly attendance report authorization scope', () => {
  it('limits assigned-class reports by section and effective assignment dates and excludes cancelled sessions', async () => {
    const { attendanceRepository } = await import('../src/modules/attendance/repository.js');
    const {
      academicSessions,
      attendanceRecords,
      attendanceSessions,
      classOfferings,
      institutions,
      institutionMemberships,
      membershipRoles,
      schoolClasses,
      sectionOfferings,
      sections,
      staff,
      studentEnrollments,
      studentPlacements,
      students,
      teacherAssignments,
      users,
    } = await import('../src/db/schema.js');
    const suffix = crypto.randomUUID();

    const [teacherUser] = await db
      .insert(users)
      .values({
        email: `rbac-report-${suffix}@schoovanta.test`,
        fullName: 'RBAC Report Teacher',
        passwordHash: 'test-only-password-hash',
        isActive: true,
      })
      .returning({ id: users.id });
    const [institution] = await db
      .insert(institutions)
      .values({
        name: `RBAC Report School ${suffix}`,
        slug: `rbac-report-${suffix}`,
        status: 'active',
      })
      .returning({ id: institutions.id });
    const [teacherMembership] = await db
      .insert(institutionMemberships)
      .values({
        institutionId: institution.id,
        userId: teacherUser.id,
        status: 'active',
        joinedAt: new Date(),
      })
      .returning({ id: institutionMemberships.id });
    await db.insert(membershipRoles).values({
      institutionId: institution.id,
      membershipId: teacherMembership.id,
      role: 'teacher',
    });
    const [academicSession] = await db
      .insert(academicSessions)
      .values({
        institutionId: institution.id,
        name: `RBAC Report AY ${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    const [schoolClass] = await db
      .insert(schoolClasses)
      .values({ institutionId: institution.id, name: `RBAC Report Class ${suffix}`, sortOrder: 1 })
      .returning({ id: schoolClasses.id });
    const [classOffering] = await db
      .insert(classOfferings)
      .values({
        institutionId: institution.id,
        schoolClassId: schoolClass.id,
        academicSessionId: academicSession.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });
    const [assignedSection] = await db
      .insert(sections)
      .values({ institutionId: institution.id, schoolClassId: schoolClass.id, code: 'A1' })
      .returning({ id: sections.id });
    const [unassignedSection] = await db
      .insert(sections)
      .values({ institutionId: institution.id, schoolClassId: schoolClass.id, code: 'A2' })
      .returning({ id: sections.id });
    const [assignedSectionOffering] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: institution.id,
        classOfferingId: classOffering.id,
        sectionId: assignedSection.id,
        schoolClassId: schoolClass.id,
        academicSessionId: academicSession.id,
        sectionsEnabled: true,
        label: 'A1',
      })
      .returning({ id: sectionOfferings.id });
    const [unassignedSectionOffering] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: institution.id,
        classOfferingId: classOffering.id,
        sectionId: unassignedSection.id,
        schoolClassId: schoolClass.id,
        academicSessionId: academicSession.id,
        sectionsEnabled: true,
        label: 'A2',
      })
      .returning({ id: sectionOfferings.id });

    const [assignedStudent] = await db
      .insert(students)
      .values({
        institutionId: institution.id,
        admissionNumber: `RBAC-A-${suffix}`,
        fullName: 'Assigned Student',
        admissionDate: '2026-04-01',
      })
      .returning({ id: students.id });
    const [unassignedStudent] = await db
      .insert(students)
      .values({
        institutionId: institution.id,
        admissionNumber: `RBAC-B-${suffix}`,
        fullName: 'Unassigned Student',
        admissionDate: '2026-04-01',
      })
      .returning({ id: students.id });
    const [assignedEnrollment] = await db
      .insert(studentEnrollments)
      .values({
        institutionId: institution.id,
        studentId: assignedStudent.id,
        classOfferingId: classOffering.id,
        schoolClassId: schoolClass.id,
        academicSessionId: academicSession.id,
        startsOn: '2026-04-01',
        createdByUserId: teacherUser.id,
      })
      .returning({ id: studentEnrollments.id });
    const [unassignedEnrollment] = await db
      .insert(studentEnrollments)
      .values({
        institutionId: institution.id,
        studentId: unassignedStudent.id,
        classOfferingId: classOffering.id,
        schoolClassId: schoolClass.id,
        academicSessionId: academicSession.id,
        startsOn: '2026-04-01',
        createdByUserId: teacherUser.id,
      })
      .returning({ id: studentEnrollments.id });
    const [assignedPlacement] = await db
      .insert(studentPlacements)
      .values({
        institutionId: institution.id,
        studentEnrollmentId: assignedEnrollment.id,
        studentId: assignedStudent.id,
        classOfferingId: classOffering.id,
        schoolClassId: schoolClass.id,
        academicSessionId: academicSession.id,
        sectionOfferingId: assignedSectionOffering.id,
        sectionsEnabled: true,
        startsOn: '2026-04-01',
        approvedByUserId: teacherUser.id,
      })
      .returning({ id: studentPlacements.id });
    const [unassignedPlacement] = await db
      .insert(studentPlacements)
      .values({
        institutionId: institution.id,
        studentEnrollmentId: unassignedEnrollment.id,
        studentId: unassignedStudent.id,
        classOfferingId: classOffering.id,
        schoolClassId: schoolClass.id,
        academicSessionId: academicSession.id,
        sectionOfferingId: unassignedSectionOffering.id,
        sectionsEnabled: true,
        startsOn: '2026-04-01',
        approvedByUserId: teacherUser.id,
      })
      .returning({ id: studentPlacements.id });
    const [teacherStaff] = await db
      .insert(staff)
      .values({
        institutionId: institution.id,
        userId: teacherUser.id,
        fullName: 'RBAC Report Teacher',
        designation: 'Teacher',
      })
      .returning({ id: staff.id });
    await db.insert(teacherAssignments).values({
      institutionId: institution.id,
      staffId: teacherStaff.id,
      classOfferingId: classOffering.id,
      sectionOfferingId: assignedSectionOffering.id,
      sectionsEnabled: true,
      startsOn: '2026-04-01',
      endsOn: '2026-04-20',
      createdByUserId: teacherUser.id,
    });

    const [assignedDateSession] = await db
      .insert(attendanceSessions)
      .values({
        institutionId: institution.id,
        classOfferingId: classOffering.id,
        academicSessionId: academicSession.id,
        schoolClassId: schoolClass.id,
        sectionOfferingId: assignedSectionOffering.id,
        sectionsEnabled: true,
        attendanceDate: '2026-04-10',
        status: 'draft',
      })
      .returning({ id: attendanceSessions.id });
    const [afterAssignmentSession] = await db
      .insert(attendanceSessions)
      .values({
        institutionId: institution.id,
        classOfferingId: classOffering.id,
        academicSessionId: academicSession.id,
        schoolClassId: schoolClass.id,
        sectionOfferingId: assignedSectionOffering.id,
        sectionsEnabled: true,
        attendanceDate: '2026-04-21',
        status: 'draft',
      })
      .returning({ id: attendanceSessions.id });
    const [unassignedSectionSession] = await db
      .insert(attendanceSessions)
      .values({
        institutionId: institution.id,
        classOfferingId: classOffering.id,
        academicSessionId: academicSession.id,
        schoolClassId: schoolClass.id,
        sectionOfferingId: unassignedSectionOffering.id,
        sectionsEnabled: true,
        attendanceDate: '2026-04-10',
        status: 'draft',
      })
      .returning({ id: attendanceSessions.id });
    const [cancelledSession] = await db
      .insert(attendanceSessions)
      .values({
        institutionId: institution.id,
        classOfferingId: classOffering.id,
        academicSessionId: academicSession.id,
        schoolClassId: schoolClass.id,
        sectionOfferingId: assignedSectionOffering.id,
        sectionsEnabled: true,
        attendanceDate: '2026-04-15',
        status: 'draft',
      })
      .returning({ id: attendanceSessions.id });

    await db.insert(attendanceRecords).values([
      {
        institutionId: institution.id,
        attendanceSessionId: assignedDateSession.id,
        studentPlacementId: assignedPlacement.id,
        studentId: assignedStudent.id,
        classOfferingId: classOffering.id,
        academicSessionId: academicSession.id,
        sectionOfferingId: assignedSectionOffering.id,
        status: 'present',
        markedByUserId: teacherUser.id,
      },
      {
        institutionId: institution.id,
        attendanceSessionId: afterAssignmentSession.id,
        studentPlacementId: assignedPlacement.id,
        studentId: assignedStudent.id,
        classOfferingId: classOffering.id,
        academicSessionId: academicSession.id,
        sectionOfferingId: assignedSectionOffering.id,
        status: 'absent',
        markedByUserId: teacherUser.id,
      },
      {
        institutionId: institution.id,
        attendanceSessionId: unassignedSectionSession.id,
        studentPlacementId: unassignedPlacement.id,
        studentId: unassignedStudent.id,
        classOfferingId: classOffering.id,
        academicSessionId: academicSession.id,
        sectionOfferingId: unassignedSectionOffering.id,
        status: 'absent',
        markedByUserId: teacherUser.id,
      },
      {
        institutionId: institution.id,
        attendanceSessionId: cancelledSession.id,
        studentPlacementId: assignedPlacement.id,
        studentId: assignedStudent.id,
        classOfferingId: classOffering.id,
        academicSessionId: academicSession.id,
        sectionOfferingId: assignedSectionOffering.id,
        status: 'absent',
        markedByUserId: teacherUser.id,
      },
    ]);
    const { eq } = await import('drizzle-orm');
    await db
      .update(attendanceSessions)
      .set({ status: 'cancelled' })
      .where(eq(attendanceSessions.id, cancelledSession.id));

    const assignedOnlySummary = await attendanceRepository.getMonthlyReport!({
      institutionId: institution.id,
      userId: teacherUser.id,
      academicSessionId: academicSession.id,
      monthPrefix: '2026-04',
      assignedClassOnly: true,
    });
    expect(assignedOnlySummary).toEqual([{ status: 'present', count: 1 }]);

    const fullSchoolSummary = await attendanceRepository.getMonthlyReport!({
      institutionId: institution.id,
      userId: teacherUser.id,
      academicSessionId: academicSession.id,
      monthPrefix: '2026-04',
      assignedClassOnly: false,
    });
    expect(new Map(fullSchoolSummary.map((row) => [row.status, row.count]))).toEqual(
      new Map([
        ['present', 1],
        ['absent', 2],
      ]),
    );
  });
});
