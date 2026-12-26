import './require-disposable-database.js';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';

afterAll(async () => {
  await pool.end();
});

describe('Gate 3 — Student Data Import, Placements, Duplicate Review & Reconciliation (PG 17)', () => {
  it('stages CSV/JSON batches without live writes, enforces section rules, requires likely-duplicate resolution, creates placements idempotently, and neutralizes CSV formula injection', async () => {
    const { createHash, randomUUID } = await import('node:crypto');
    const request = (await import('supertest')).default;
    const { createServer } = await import('../src/config/server.js');
    const { seedPermissions } = await import('../src/db/seeds/permissions.js');
    const {
      academicSessions,
      classOfferings,
      importRows,
      institutionMemberships,
      institutions,
      membershipRoles,
      schoolClasses,
      sectionOfferings,
      sections,
      sessions,
      studentEnrollments,
      studentPlacements,
      students,
      users,
    } = await import('../src/db/schema.js');
    const { hashPassword } = await import('../src/modules/auth/password.js');
    const { signAccessToken } = await import('../src/modules/auth/jwt.js');

    await seedPermissions();
    const app = createServer(async () => undefined);
    const suffix = randomUUID().slice(0, 8);
    const csrf = `imp-csrf-${suffix}`;
    const mutHeaders = { Origin: 'http://localhost:3000', 'x-csrf-token': csrf };
    const passwordHash = await hashPassword('ImportPass!123');
    const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');

    async function createOwner(prefix: string, institutionId: string) {
      const [user] = await db
        .insert(users)
        .values({
          email: `${prefix}-${suffix}@schoovanta.test`,
          fullName: `Owner ${prefix}`,
          passwordHash,
          isActive: true,
        })
        .returning({ id: users.id });
      const [membership] = await db
        .insert(institutionMemberships)
        .values({ institutionId, userId: user.id, status: 'active', joinedAt: new Date() })
        .returning({ id: institutionMemberships.id });
      await db.insert(membershipRoles).values({
        institutionId,
        membershipId: membership.id,
        role: 'school_owner',
      });
      const sessionId = randomUUID();
      await db.insert(sessions).values({
        id: sessionId,
        userId: user.id,
        activeInstitutionId: institutionId,
        tokenHash: hashToken(`${prefix}-${suffix}`),
        expiresAt: new Date(Date.now() + 3600_000),
      });
      return `schoovanta_access=${signAccessToken(user.id, sessionId)}; schoovanta_csrf=${csrf}`;
    }

    const [instA] = await db
      .insert(institutions)
      .values({ name: `Import School A ${suffix}`, slug: `imp-a-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });
    const [instB] = await db
      .insert(institutions)
      .values({ name: `Import School B ${suffix}`, slug: `imp-b-${suffix}`, status: 'active' })
      .returning({ id: institutions.id, slug: institutions.slug });

    const cookieA = await createOwner('a', instA.id);
    const cookieB = await createOwner('b', instB.id);

    const [ayA] = await db
      .insert(academicSessions)
      .values({
        institutionId: instA.id,
        name: `2026-27 ${suffix}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        status: 'active',
      })
      .returning({ id: academicSessions.id });
    const [classSec] = await db
      .insert(schoolClasses)
      .values({ institutionId: instA.id, name: 'Class 1', sortOrder: 1 })
      .returning({ id: schoolClasses.id });
    const [classUnsec] = await db
      .insert(schoolClasses)
      .values({ institutionId: instA.id, name: 'Nursery', sortOrder: 0 })
      .returning({ id: schoolClasses.id });
    const [offSec] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: classSec.id,
        academicSessionId: ayA.id,
        sectionsEnabled: true,
      })
      .returning({ id: classOfferings.id });
    const [offUnsec] = await db
      .insert(classOfferings)
      .values({
        institutionId: instA.id,
        schoolClassId: classUnsec.id,
        academicSessionId: ayA.id,
        sectionsEnabled: false,
      })
      .returning({ id: classOfferings.id });
    const [secA] = await db
      .insert(sections)
      .values({ institutionId: instA.id, schoolClassId: classSec.id, code: 'A' })
      .returning({ id: sections.id });
    const [secOffA] = await db
      .insert(sectionOfferings)
      .values({
        institutionId: instA.id,
        classOfferingId: offSec.id,
        sectionId: secA.id,
        schoolClassId: classSec.id,
        academicSessionId: ayA.id,
        sectionsEnabled: true,
        label: 'Section A',
      })
      .returning({ id: sectionOfferings.id });

    // Existing student to trigger exact & likely duplicate detection
    await db.insert(students).values({
      institutionId: instA.id,
      admissionNumber: `EXIST-${suffix}`,
      fullName: 'Rohan Existing',
      dateOfBirth: '2016-05-10',
      admissionDate: '2026-04-01',
      status: 'active',
    });

    // 1. Stage CSV batch with: valid sectioned, valid unsectioned, formula-payload name, missing section, likely duplicate, exact duplicate
    const csvContent = [
      'admissionNo,fullName,admissionDate,dateOfBirth,classOfferingId,sectionOfferingId',
      `IMP1-${suffix},=CMD("calc"),2026-04-02,2016-01-01,${offSec.id},${secOffA.id}`,
      `IMP2-${suffix},Ananya Unsectioned,2026-04-02,2019-03-04,${offUnsec.id},`,
      `IMP3-${suffix},Missing Section,2026-04-02,2016-02-02,${offSec.id},`,
      `IMP4-${suffix},Rohan Existing,2026-04-02,2016-05-10,${offUnsec.id},`,
      `EXIST-${suffix},Exact Dup,2026-04-02,2016-05-10,${offUnsec.id},`,
    ].join('\n');

    const stageRes = await request(app)
      .post('/api/v1/imports/batches')
      .set('Cookie', cookieA)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({ academicSessionId: ayA.id, csvContent });
    expect(stageRes.status).toBe(201);
    expect(stageRes.body.data.status).toBe('review_required');
    expect(stageRes.body.data.duplicateRows).toBe(1);
    expect(stageRes.body.data.likelyDuplicateRows).toBe(1);
    const batchId = stageRes.body.data.id as string;

    // Staging did NOT write live students
    expect(
      (
        await db
          .select({ id: students.id })
          .from(students)
          .where(eq(students.institutionId, instA.id))
      ).length,
    ).toBe(1);

    // 2. Approval blocked until likely duplicate is resolved
    const unresApprove = await request(app)
      .post(`/api/v1/imports/batches/${batchId}/approve`)
      .set('Cookie', cookieA)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({});
    expect(unresApprove.status).toBe(409);
    expect(unresApprove.body.error.code).toBe('UNRESOLVED_LIKELY_DUPLICATES');

    const stagedRows = await db
      .select({ id: importRows.id, rowNumber: importRows.rowNumber })
      .from(importRows)
      .where(and(eq(importRows.institutionId, instA.id), eq(importRows.importBatchId, batchId)));
    const likelyDupRow = stagedRows.find((r) => r.rowNumber === 4)!;

    const approveRes = await request(app)
      .post(`/api/v1/imports/batches/${batchId}/approve`)
      .set('Cookie', cookieA)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug)
      .send({ resolutions: [{ rowId: likelyDupRow.id, decision: 'skip' }] });
    expect(approveRes.status).toBe(200);

    // 3. Commit + Idempotent Re-Commit
    const commit1 = await request(app)
      .post(`/api/v1/imports/batches/${batchId}/commit`)
      .set('Cookie', cookieA)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug);
    expect(commit1.status).toBe(200);
    expect(commit1.body.data.committedRows).toBe(2);
    expect(commit1.body.data.alreadyCommitted).toBe(false);

    const commit2 = await request(app)
      .post(`/api/v1/imports/batches/${batchId}/commit`)
      .set('Cookie', cookieA)
      .set(mutHeaders)
      .set('x-institution-slug', instA.slug);
    expect(commit2.status).toBe(200);
    expect(commit2.body.data.committedRows).toBe(2);
    expect(commit2.body.data.alreadyCommitted).toBe(true);

    // Verify enrollments & placements were both created (1 sectioned, 1 unsectioned)
    const enrollments = await db
      .select({ id: studentEnrollments.id })
      .from(studentEnrollments)
      .where(eq(studentEnrollments.institutionId, instA.id));
    const placements = await db
      .select({
        sectionOfferingId: studentPlacements.sectionOfferingId,
        sectionsEnabled: studentPlacements.sectionsEnabled,
      })
      .from(studentPlacements)
      .where(eq(studentPlacements.institutionId, instA.id));
    expect(enrollments).toHaveLength(2);
    expect(placements).toHaveLength(2);
    expect(placements.some((p) => p.sectionsEnabled && p.sectionOfferingId === secOffA.id)).toBe(
      true,
    );
    expect(placements.some((p) => !p.sectionsEnabled && p.sectionOfferingId === null)).toBe(true);

    // 4. Reconciliation JSON & formula-neutralized CSV export + two-tenant isolation
    const recJson = await request(app)
      .get(`/api/v1/imports/batches/${batchId}/reconciliation`)
      .set('Cookie', cookieA)
      .set('x-institution-slug', instA.slug);
    expect(recJson.status).toBe(200);
    expect(recJson.body.data.counts.created).toBe(2);
    expect(recJson.body.data.counts.skipped).toBe(3);

    const recCsv = await request(app)
      .get(`/api/v1/imports/batches/${batchId}/reconciliation?format=csv`)
      .set('Cookie', cookieA)
      .set('x-institution-slug', instA.slug);
    expect(recCsv.status).toBe(200);
    expect(recCsv.text).toContain(`"'=CMD(calc)"`);

    expect(
      (
        await request(app)
          .get(`/api/v1/imports/batches/${batchId}/reconciliation`)
          .set('Cookie', cookieB)
          .set('x-institution-slug', instB.slug)
      ).status,
    ).toBe(404);
  });
});
