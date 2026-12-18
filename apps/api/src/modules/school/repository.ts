import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  academicSessions,
  auditEvents,
  classOfferings,
  institutionSettings,
  institutions,
  schoolClasses,
  sectionOfferings,
  sections,
} from '../../db/schema.js';
import type { SchoolRepository } from './types.js';

export const schoolRepository: SchoolRepository = {
  async getInstitutionWorkspace(institutionId) {
    const [institution] = await db
      .select({
        id: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        status: institutions.status,
        timezone: institutions.timezone,
        locale: institutions.locale,
        currency: institutions.currency,
      })
      .from(institutions)
      .where(eq(institutions.id, institutionId))
      .limit(1);

    if (!institution) {
      return undefined;
    }

    const [settings] = await db
      .select({
        attendancePolicy: institutionSettings.attendancePolicy,
        calendarPolicy: institutionSettings.calendarPolicy,
      })
      .from(institutionSettings)
      .where(eq(institutionSettings.institutionId, institution.id))
      .limit(1);

    return {
      institution,
      settings: settings ?? { attendancePolicy: {}, calendarPolicy: {} },
    };
  },

  async createAcademicSession(input) {
    return db.transaction(async (transaction) => {
      const [session] = await transaction
        .insert(academicSessions)
        .values({
          institutionId: input.institutionId,
          name: input.name,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
        })
        .returning({
          id: academicSessions.id,
          name: academicSessions.name,
          startsOn: academicSessions.startsOn,
          endsOn: academicSessions.endsOn,
          status: academicSessions.status,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'academic_session.create',
        resourceType: 'academic_session',
        resourceId: session.id,
        metadata: { name: session.name, startsOn: session.startsOn, endsOn: session.endsOn },
      });
      return session;
    });
  },

  async listAcademicSessions(institutionId) {
    return db
      .select({
        id: academicSessions.id,
        name: academicSessions.name,
        startsOn: academicSessions.startsOn,
        endsOn: academicSessions.endsOn,
        status: academicSessions.status,
        createdAt: academicSessions.createdAt,
      })
      .from(academicSessions)
      .where(eq(academicSessions.institutionId, institutionId))
      .orderBy(asc(academicSessions.startsOn));
  },

  async createSchoolClass(input) {
    return db.transaction(async (transaction) => {
      const [schoolClass] = await transaction
        .insert(schoolClasses)
        .values({
          institutionId: input.institutionId,
          name: input.name,
          sortOrder: input.sortOrder,
        })
        .returning({
          id: schoolClasses.id,
          name: schoolClasses.name,
          sortOrder: schoolClasses.sortOrder,
          isActive: schoolClasses.isActive,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'school_class.create',
        resourceType: 'school_class',
        resourceId: schoolClass.id,
        metadata: { name: schoolClass.name, sortOrder: schoolClass.sortOrder },
      });
      return schoolClass;
    });
  },

  async createClassOffering(input) {
    return db.transaction(async (transaction) => {
      const [offering] = await transaction
        .insert(classOfferings)
        .values({
          institutionId: input.institutionId,
          schoolClassId: input.schoolClassId,
          academicSessionId: input.academicSessionId,
          sectionsEnabled: input.sectionsEnabled,
        })
        .returning({
          id: classOfferings.id,
          schoolClassId: classOfferings.schoolClassId,
          academicSessionId: classOfferings.academicSessionId,
          sectionsEnabled: classOfferings.sectionsEnabled,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'class_offering.create',
        resourceType: 'class_offering',
        resourceId: offering.id,
        metadata: {
          schoolClassId: offering.schoolClassId,
          academicSessionId: offering.academicSessionId,
          sectionsEnabled: offering.sectionsEnabled,
        },
      });
      return offering;
    });
  },

  async createSection(input) {
    return db.transaction(async (transaction) => {
      const [offering] = await transaction
        .select({
          id: classOfferings.id,
          schoolClassId: classOfferings.schoolClassId,
          academicSessionId: classOfferings.academicSessionId,
          sectionsEnabled: classOfferings.sectionsEnabled,
        })
        .from(classOfferings)
        .where(
          and(
            eq(classOfferings.institutionId, input.institutionId),
            eq(classOfferings.id, input.classOfferingId),
          ),
        )
        .for('share')
        .limit(1);
      if (!offering)
        throw Object.assign(new Error('Class offering not found'), {
          code: 'CLASS_OFFERING_NOT_FOUND',
        });
      if (!offering.sectionsEnabled)
        throw Object.assign(new Error('Sections are disabled for this class'), {
          code: 'SECTIONS_DISABLED',
        });

      await transaction
        .insert(sections)
        .values({
          institutionId: input.institutionId,
          schoolClassId: offering.schoolClassId,
          code: input.code,
        })
        .onConflictDoNothing();
      const [section] = await transaction
        .select({ id: sections.id })
        .from(sections)
        .where(
          and(
            eq(sections.institutionId, input.institutionId),
            eq(sections.schoolClassId, offering.schoolClassId),
            eq(sections.code, input.code),
          ),
        )
        .limit(1);
      const [sectionOffering] = await transaction
        .insert(sectionOfferings)
        .values({
          institutionId: input.institutionId,
          classOfferingId: offering.id,
          sectionId: section.id,
          schoolClassId: offering.schoolClassId,
          academicSessionId: offering.academicSessionId,
          sectionsEnabled: true,
          label: input.label,
        })
        .returning({
          id: sectionOfferings.id,
          sectionId: sectionOfferings.sectionId,
          label: sectionOfferings.label,
          academicSessionId: sectionOfferings.academicSessionId,
        });
      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'section_offering.create',
        resourceType: 'section_offering',
        resourceId: sectionOffering.id,
        metadata: {
          classOfferingId: offering.id,
          sectionCode: input.code,
          label: sectionOffering.label,
        },
      });
      return sectionOffering;
    });
  },

  async listClasses(institutionId, academicSessionId) {
    return db
      .select({
        id: schoolClasses.id,
        name: schoolClasses.name,
        sortOrder: schoolClasses.sortOrder,
        isActive: schoolClasses.isActive,
        offeringId: classOfferings.id,
        academicSessionId: classOfferings.academicSessionId,
        sectionsEnabled: classOfferings.sectionsEnabled,
      })
      .from(schoolClasses)
      .leftJoin(
        classOfferings,
        and(
          eq(classOfferings.institutionId, schoolClasses.institutionId),
          eq(classOfferings.schoolClassId, schoolClasses.id),
          ...(academicSessionId ? [eq(classOfferings.academicSessionId, academicSessionId)] : []),
        ),
      )
      .where(eq(schoolClasses.institutionId, institutionId))
      .orderBy(asc(schoolClasses.sortOrder), asc(schoolClasses.name));
  },

  async listSections(institutionId, academicSessionId) {
    return db
      .select({
        id: sectionOfferings.id,
        classOfferingId: sectionOfferings.classOfferingId,
        label: sectionOfferings.label,
        classId: schoolClasses.id,
        className: schoolClasses.name,
        academicSessionId: sectionOfferings.academicSessionId,
        sectionId: sections.id,
        sectionCode: sections.code,
      })
      .from(sectionOfferings)
      .innerJoin(
        schoolClasses,
        and(
          eq(schoolClasses.institutionId, sectionOfferings.institutionId),
          eq(schoolClasses.id, sectionOfferings.schoolClassId),
        ),
      )
      .innerJoin(
        sections,
        and(
          eq(sections.institutionId, sectionOfferings.institutionId),
          eq(sections.id, sectionOfferings.sectionId),
        ),
      )
      .where(
        and(
          eq(sectionOfferings.institutionId, institutionId),
          ...(academicSessionId ? [eq(sectionOfferings.academicSessionId, academicSessionId)] : []),
        ),
      )
      .orderBy(asc(schoolClasses.sortOrder), asc(sectionOfferings.label));
  },
};
