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
