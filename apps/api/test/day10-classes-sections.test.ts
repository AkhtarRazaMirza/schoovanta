import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../src/modules/auth/jwt.js';
import type { AuthRepository } from '../src/modules/auth/types.js';
import { createSchoolRouter } from '../src/modules/school/router.js';
import type { SchoolRepository } from '../src/modules/school/types.js';

function createAuthRepo(
  options: {
    institutionId?: string;
    slug?: string;
    permissions?: string[];
  } = {},
): AuthRepository {
  const institutionId = options.institutionId ?? '11111111-1111-4111-8111-111111111111';
  const slug = options.slug ?? 'school-a';
  const permissions = options.permissions ?? ['class_section.read', 'class_section.manage'];

  return {
    findUserByEmail: vi.fn(async () => undefined),
    findInstitutionContext: vi.fn(async () => ({
      id: institutionId,
      name: 'School A',
      slug,
      timezone: 'Asia/Kolkata',
      status: 'active' as const,
      roles: ['school_owner'],
      permissions,
    })),
    findSession: vi.fn(async () => undefined),
    findSessionById: vi.fn(async () => ({
      id: 'sess-1',
      userId: 'user-1',
      activeInstitutionId: institutionId,
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: null,
      email: 'owner@school.test',
      fullName: 'Owner',
      isActive: true,
    })),
    createSession: vi.fn(async () => 'sess-1'),
    revokeSession: vi.fn(async () => undefined),
    createPasswordResetToken: vi.fn(async () => undefined),
    findPasswordResetToken: vi.fn(async () => undefined),
    completePasswordReset: vi.fn(async () => false),
  };
}

describe('Day 10 — Classes, Offerings & Sections Unit Tests', () => {
  const token = signAccessToken('user-1', 'sess-1');
  const instA = '11111111-1111-4111-8111-111111111111';
  const sessionIdA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const classIdA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const classIdB = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const offeringIdA = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const offeringIdB = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const secOffIdA = '99999999-9999-4999-8999-999999999999';
  const secOffIdB = '88888888-8888-4888-8888-888888888888';

  function createMockSchoolRepo(): SchoolRepository {
    return {
      getInstitutionWorkspace: vi.fn(),
      createAcademicSession: vi.fn(),
      listAcademicSessions: vi.fn(async () => []),
      listClasses: vi.fn(async () => [
        {
          id: classIdA,
          name: 'Class 1',
          sortOrder: 1,
          isActive: true,
          offeringId: offeringIdA,
          academicSessionId: sessionIdA,
          sectionsEnabled: true,
        },
      ]),
      createSchoolClass: vi.fn(async (input) => ({
        id: classIdA,
        name: input.name,
        sortOrder: input.sortOrder,
        isActive: true,
        ...(input.academicSessionId
          ? {
              offering: {
                id: offeringIdA,
                schoolClassId: classIdA,
                academicSessionId: input.academicSessionId,
                sectionsEnabled: input.sectionsEnabled ?? true,
              },
            }
          : {}),
      })),
      updateSchoolClass: vi.fn(async (input) => {
        if (input.institutionId !== instA || input.classId !== classIdA) return undefined;
        return {
          id: classIdA,
          name: input.name ?? 'Class 1',
          sortOrder: input.sortOrder ?? 1,
          isActive: input.isActive ?? true,
        };
      }),
      archiveSchoolClass: vi.fn(async (input) => {
        if (input.institutionId !== instA || input.classId !== classIdA) return undefined;
        return { id: classIdA, name: 'Class 1', sortOrder: 1, isActive: false };
      }),
      createClassOffering: vi.fn(async (input) => ({
        id: offeringIdA,
        schoolClassId: input.schoolClassId,
        academicSessionId: input.academicSessionId,
        sectionsEnabled: input.sectionsEnabled,
      })),
      updateClassOffering: vi.fn(async (input) => {
        if (input.institutionId !== instA || input.offeringId !== offeringIdA) {
          return { ok: false as const, reason: 'not_found' as const };
        }
        return {
          ok: true as const,
          offering: {
            id: offeringIdA,
            schoolClassId: classIdA,
            academicSessionId: sessionIdA,
            sectionsEnabled: input.sectionsEnabled,
          },
        };
      }),
      listSections: vi.fn(async () => [
        {
          id: secOffIdA,
          classOfferingId: offeringIdA,
          label: 'Section A',
          classId: classIdA,
          className: 'Class 1',
          academicSessionId: sessionIdA,
          sectionId: '77777777-7777-4777-8777-777777777777',
          sectionCode: 'A',
        },
      ]),
      createSection: vi.fn(async (input) => ({
        id: secOffIdA,
        sectionId: '77777777-7777-4777-8777-777777777777',
        label: input.label,
        academicSessionId: sessionIdA,
      })),
      updateSectionOffering: vi.fn(async (input) => {
        if (input.institutionId !== instA || input.sectionOfferingId !== secOffIdA) {
          return { ok: false as const, reason: 'not_found' as const };
        }
        return {
          ok: true as const,
          offering: {
            id: secOffIdA,
            sectionId: '77777777-7777-4777-8777-777777777777',
            label: input.label,
            academicSessionId: sessionIdA,
          },
        };
      }),
    } as unknown as SchoolRepository;
  }

  it('supports positive class create, atomic class+offering create, edit (sortOrder up to 1000), deactivate, reactivate, and archive', async () => {
    const repo = createMockSchoolRepo();
    const app = express();
    app.use(express.json());
    app.use('/school', createSchoolRouter(repo, createAuthRepo()));

    const createAtomic = await request(app)
      .post('/school/classes')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({
        name: 'Nursery',
        sortOrder: 0,
        academicSessionId: sessionIdA,
        sectionsEnabled: true,
      });
    expect(createAtomic.status).toBe(201);
    expect(createAtomic.body.data.offering.id).toBe(offeringIdA);

    const editRes = await request(app)
      .patch(`/school/classes/${classIdA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ name: 'Nursery A', sortOrder: 1000 });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.sortOrder).toBe(1000);

    const deactivateRes = await request(app)
      .post(`/school/classes/${classIdA}/deactivate`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.isActive).toBe(false);

    const reactivateRes = await request(app)
      .patch(`/school/classes/${classIdA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ isActive: true });
    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.body.data.isActive).toBe(true);

    const archiveRes = await request(app)
      .post(`/school/classes/${classIdA}/archive`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a');
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.data.isActive).toBe(false);
  });

  it('supports class-offering and section creation/updates and maps duplicates, inactive classes, and historical conflicts', async () => {
    const repo = createMockSchoolRepo();
    const app = express();
    app.use(express.json());
    app.use('/school', createSchoolRouter(repo, createAuthRepo()));

    const offerOk = await request(app)
      .post('/school/class-offerings')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ schoolClassId: classIdA, academicSessionId: sessionIdA, sectionsEnabled: false });
    expect(offerOk.status).toBe(201);

    const toggleOffering = await request(app)
      .patch(`/school/class-offerings/${offeringIdA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ sectionsEnabled: true });
    expect(toggleOffering.status).toBe(200);
    expect(toggleOffering.body.data.sectionsEnabled).toBe(true);

    const secOk = await request(app)
      .post('/school/sections')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ classOfferingId: offeringIdA, code: 'A', label: 'Section A' });
    expect(secOk.status).toBe(201);

    const secEdit = await request(app)
      .patch(`/school/sections/${secOffIdA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ label: 'Lotus' });
    expect(secEdit.status).toBe(200);
    expect(secEdit.body.data.label).toBe('Lotus');

    // Error mappings: inactive class, duplicate class, historical records conflict
    (repo.createClassOffering as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error('inactive'), { code: 'CLASS_INACTIVE' }),
    );
    const inactiveRes = await request(app)
      .post('/school/class-offerings')
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ schoolClassId: classIdA, academicSessionId: sessionIdA, sectionsEnabled: true });
    expect(inactiveRes.status).toBe(409);
    expect(inactiveRes.body.error.code).toBe('CLASS_INACTIVE');

    (repo.updateSchoolClass as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error('dup'), { code: '23505' }),
    );
    const dupClass = await request(app)
      .patch(`/school/classes/${classIdA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ name: 'Duplicate' });
    expect(dupClass.status).toBe(409);
    expect(dupClass.body.error.code).toBe('CLASS_ALREADY_EXISTS');

    (repo.updateSectionOffering as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: 'historical_records_exist',
    });
    const histSec = await request(app)
      .patch(`/school/sections/${secOffIdA}`)
      .set('Cookie', `schoovanta_access=${token}`)
      .set('x-institution-slug', 'school-a')
      .send({ label: 'Changed' });
    expect(histSec.status).toBe(409);
    expect(histSec.body.error.code).toBe('HISTORICAL_RECORDS_EXIST');
  });

  it('rejects invalid payloads, unauthorized actors, and cross-tenant IDs', async () => {
    const repo = createMockSchoolRepo();
    const ownerApp = express();
    ownerApp.use(express.json());
    ownerApp.use('/school', createSchoolRouter(repo, createAuthRepo()));

    expect(
      (
        await request(ownerApp)
          .patch(`/school/classes/${classIdA}`)
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
          .send({})
      ).status,
    ).toBe(400);
    expect(
      (
        await request(ownerApp)
          .patch('/school/classes/not-a-uuid')
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
          .send({ name: 'X' })
      ).status,
    ).toBe(400);

    // Cross-tenant IDs -> 404
    expect(
      (
        await request(ownerApp)
          .patch(`/school/classes/${classIdB}`)
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
          .send({ name: 'Hijack' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(ownerApp)
          .patch(`/school/class-offerings/${offeringIdB}`)
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
          .send({ sectionsEnabled: false })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(ownerApp)
          .patch(`/school/sections/${secOffIdB}`)
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
          .send({ label: 'Hijack' })
      ).status,
    ).toBe(404);

    // Unauthorized role -> 403
    const readOnlyApp = express();
    readOnlyApp.use(express.json());
    readOnlyApp.use(
      '/school',
      createSchoolRouter(repo, createAuthRepo({ permissions: ['class_section.read'] })),
    );
    expect(
      (
        await request(readOnlyApp)
          .post('/school/classes')
          .set('Cookie', `schoovanta_access=${token}`)
          .set('x-institution-slug', 'school-a')
          .send({ name: 'Class 2', sortOrder: 2 })
      ).status,
    ).toBe(403);
  });
});
