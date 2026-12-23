import { and, asc, eq, ne } from 'drizzle-orm';
import { db } from '../../config/db.js';
import {
  academicSessions,
  attendanceSessions,
  auditEvents,
  classOfferings,
  institutionSettings,
  institutions,
  schoolClasses,
  sectionOfferings,
  sections,
  studentEnrollments,
  studentPlacements,
  teacherAssignments,
} from '../../db/schema.js';
import { isValidAcademicYearRange } from './academic-session-validation.js';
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

  async updateInstitutionSettings(input) {
    return db.transaction(async (transaction) => {
      const [existing] = await transaction
        .select({ id: institutions.id })
        .from(institutions)
        .where(eq(institutions.id, input.institutionId))
        .limit(1);
      if (!existing) return undefined;

      if (input.name || input.timezone || input.locale || input.currency) {
        await transaction
          .update(institutions)
          .set({
            ...(input.name ? { name: input.name } : {}),
            ...(input.timezone ? { timezone: input.timezone } : {}),
            ...(input.locale ? { locale: input.locale } : {}),
            ...(input.currency ? { currency: input.currency } : {}),
            updatedAt: new Date(),
          })
          .where(eq(institutions.id, input.institutionId));
      }

      if (input.attendancePolicy || input.calendarPolicy) {
        const [currentSettings] = await transaction
          .select({
            attendancePolicy: institutionSettings.attendancePolicy,
            calendarPolicy: institutionSettings.calendarPolicy,
          })
          .from(institutionSettings)
          .where(eq(institutionSettings.institutionId, input.institutionId))
          .limit(1);

        const nextAttendancePolicy = input.attendancePolicy
          ? { ...(currentSettings?.attendancePolicy ?? {}), ...input.attendancePolicy }
          : (currentSettings?.attendancePolicy ?? {});
        const nextCalendarPolicy = input.calendarPolicy
          ? { ...(currentSettings?.calendarPolicy ?? {}), ...input.calendarPolicy }
          : (currentSettings?.calendarPolicy ?? {});

        if (currentSettings) {
          await transaction
            .update(institutionSettings)
            .set({
              attendancePolicy: nextAttendancePolicy,
              calendarPolicy: nextCalendarPolicy,
              updatedAt: new Date(),
            })
            .where(eq(institutionSettings.institutionId, input.institutionId));
        } else {
          await transaction.insert(institutionSettings).values({
            institutionId: input.institutionId,
            attendancePolicy: nextAttendancePolicy,
            calendarPolicy: nextCalendarPolicy,
          });
        }
      }

      await transaction.insert(auditEvents).values({
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        action: 'institution.settings.updated',
        resourceType: 'institution',
        resourceId: input.institutionId,
        metadata: {},
      });

      const [institution] = await transaction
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
        .where(eq(institutions.id, input.institutionId))
        .limit(1);

      const [settings] = await transaction
        .select({
          attendancePolicy: institutionSettings.attendancePolicy,
          calendarPolicy: institutionSettings.calendarPolicy,
        })
        .from(institutionSettings)
        .where(eq(institutionSettings.institutionId, input.institutionId))
        .limit(1);

      return {
        institution: institution!,
        settings: settings ?? { attendancePolicy: {}, calendarPolicy: {} },
      };
    });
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

      if (input.academicSessionId !== undefined) {
        const [session] = await transaction
          .select({ id: academicSessions.id })
          .from(academicSessions)
          .where(
            and(
              eq(academicSessions.institutionId, input.institutionId),
              eq(academicSessions.id, input.academicSessionId),
            ),
          )
          .limit(1);
        if (!session) {
          throw Object.assign(new Error('Academic session not found'), {
            code: 'ACADEMIC_SESSION_NOT_FOUND',
          });
        }
        const sectionsEnabled = input.sectionsEnabled ?? true;
        const [offering] = await transaction
          .insert(classOfferings)
          .values({
            institutionId: input.institutionId,
            schoolClassId: schoolClass.id,
            academicSessionId: input.academicSessionId,
            sectionsEnabled,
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
        return { ...schoolClass, offering };
      }

      return schoolClass;
    });
  },

  async createClassOffering(input) {
    return db.transaction(async (transaction) => {
      const [schoolClass] = await transaction
        .select({ id: schoolClasses.id, isActive: schoolClasses.isActive })
        .from(schoolClasses)
        .where(
          and(
            eq(schoolClasses.institutionId, input.institutionId),
            eq(schoolClasses.id, input.schoolClassId),
          ),
        )
        .for('update')
        .limit(1);
      if (!schoolClass) {
        throw Object.assign(new Error('Class not found'), { code: 'CLASS_NOT_FOUND' });
      }
      if (!schoolClass.isActive) {
        throw Object.assign(new Error('Cannot create offering for inactive class'), {
          code: 'CLASS_INACTIVE',
        });
      }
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
        .for('update')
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
      const [existingOffering] = await transaction
        .select({ id: sectionOfferings.id })
        .from(sectionOfferings)
        .where(
          and(
            eq(sectionOfferings.institutionId, input.institutionId),
            eq(sectionOfferings.classOfferingId, offering.id),
            eq(sectionOfferings.sectionId, section.id),
          ),
        )
        .limit(1);
      if (existingOffering) {
        throw Object.assign(new Error('Section already exists in this class offering'), {
          code: '23505',
        });
      }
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

  async updateAcademicSession({ institutionId, actorUserId, sessionId, name, startsOn, endsOn }) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(academicSessions)
        .where(
          and(
            eq(academicSessions.institutionId, institutionId),
            eq(academicSessions.id, sessionId),
          ),
        )
        .for('update')
        .limit(1);
      if (!existing) return { ok: false as const, reason: 'not_found' as const };
      if (existing.status !== 'planned') {
        return { ok: false as const, reason: 'not_planned' as const };
      }
      const effectiveStartsOn = startsOn ?? existing.startsOn;
      const effectiveEndsOn = endsOn ?? existing.endsOn;
      if (!isValidAcademicYearRange(effectiveStartsOn, effectiveEndsOn)) {
        return { ok: false as const, reason: 'invalid_date_range' as const };
      }
      const [updated] = await tx
        .update(academicSessions)
        .set({
          ...(name !== undefined ? { name } : {}),
          ...(startsOn !== undefined ? { startsOn } : {}),
          ...(endsOn !== undefined ? { endsOn } : {}),
        })
        .where(eq(academicSessions.id, existing.id))
        .returning({
          id: academicSessions.id,
          name: academicSessions.name,
          startsOn: academicSessions.startsOn,
          endsOn: academicSessions.endsOn,
          status: academicSessions.status,
        });
      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'academic_session.updated',
        resourceType: 'academic_session',
        resourceId: existing.id,
        metadata: { name: updated.name, startsOn: updated.startsOn, endsOn: updated.endsOn },
      });
      return { ok: true as const, session: updated };
    });
  },

  async transitionAcademicSession({ institutionId, actorUserId, sessionId, targetStatus }) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(academicSessions)
        .where(
          and(
            eq(academicSessions.institutionId, institutionId),
            eq(academicSessions.id, sessionId),
          ),
        )
        .for('update')
        .limit(1);
      if (!existing) return { ok: false as const, reason: 'not_found' as const };

      const validTransition =
        (existing.status === 'planned' && targetStatus === 'active') ||
        (existing.status === 'active' && targetStatus === 'completed') ||
        (existing.status === 'completed' && targetStatus === 'archived');
      if (!validTransition) {
        return { ok: false as const, reason: 'invalid_transition' as const };
      }

      if (targetStatus === 'active') {
        const [otherActive] = await tx
          .select({ id: academicSessions.id })
          .from(academicSessions)
          .where(
            and(
              eq(academicSessions.institutionId, institutionId),
              eq(academicSessions.status, 'active'),
              ne(academicSessions.id, existing.id),
            ),
          )
          .limit(1);
        if (otherActive) {
          return { ok: false as const, reason: 'active_session_exists' as const };
        }
      }

      const [updated] = await tx
        .update(academicSessions)
        .set({ status: targetStatus })
        .where(eq(academicSessions.id, existing.id))
        .returning({
          id: academicSessions.id,
          name: academicSessions.name,
          startsOn: academicSessions.startsOn,
          endsOn: academicSessions.endsOn,
          status: academicSessions.status,
        });

      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: `academic_session.${targetStatus}`,
        resourceType: 'academic_session',
        resourceId: existing.id,
        metadata: { previousStatus: existing.status, nextStatus: targetStatus },
      });

      return { ok: true as const, session: updated };
    });
  },

  async updateSchoolClass({ institutionId, actorUserId, classId, name, sortOrder, isActive }) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(schoolClasses)
        .where(and(eq(schoolClasses.institutionId, institutionId), eq(schoolClasses.id, classId)))
        .limit(1);
      if (!existing) return undefined;

      const [updated] = await tx
        .update(schoolClasses)
        .set({
          ...(name !== undefined ? { name } : {}),
          ...(sortOrder !== undefined ? { sortOrder } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
        })
        .where(eq(schoolClasses.id, existing.id))
        .returning({
          id: schoolClasses.id,
          name: schoolClasses.name,
          sortOrder: schoolClasses.sortOrder,
          isActive: schoolClasses.isActive,
        });

      const action =
        isActive === false && existing.isActive
          ? 'school_class.deactivated'
          : isActive === true && !existing.isActive
            ? 'school_class.reactivated'
            : 'school_class.updated';
      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action,
        resourceType: 'school_class',
        resourceId: existing.id,
        metadata: { name: updated.name, sortOrder: updated.sortOrder, isActive: updated.isActive },
      });
      return updated;
    });
  },

  async updateSectionOffering({ institutionId, actorUserId, sectionOfferingId, label }) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(sectionOfferings)
        .where(
          and(
            eq(sectionOfferings.institutionId, institutionId),
            eq(sectionOfferings.id, sectionOfferingId),
          ),
        )
        .for('update')
        .limit(1);
      if (!existing) return { ok: false as const, reason: 'not_found' as const };

      const [hasPlacements] = await tx
        .select({ id: studentPlacements.id })
        .from(studentPlacements)
        .where(
          and(
            eq(studentPlacements.institutionId, institutionId),
            eq(studentPlacements.sectionOfferingId, existing.id),
          ),
        )
        .limit(1);
      const [hasAttendance] = await tx
        .select({ id: attendanceSessions.id })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.institutionId, institutionId),
            eq(attendanceSessions.sectionOfferingId, existing.id),
          ),
        )
        .limit(1);
      const [hasTeachers] = await tx
        .select({ id: teacherAssignments.id })
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.institutionId, institutionId),
            eq(teacherAssignments.sectionOfferingId, existing.id),
          ),
        )
        .limit(1);
      if (hasPlacements || hasAttendance || hasTeachers) {
        return { ok: false as const, reason: 'historical_records_exist' as const };
      }

      const [updated] = await tx
        .update(sectionOfferings)
        .set({ label })
        .where(eq(sectionOfferings.id, existing.id))
        .returning({
          id: sectionOfferings.id,
          sectionId: sectionOfferings.sectionId,
          label: sectionOfferings.label,
          academicSessionId: sectionOfferings.academicSessionId,
        });

      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'section_offering.updated',
        resourceType: 'section_offering',
        resourceId: existing.id,
        metadata: { previousLabel: existing.label, nextLabel: label },
      });
      return { ok: true as const, offering: updated };
    });
  },

  async archiveSchoolClass({ institutionId, actorUserId, classId }) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(schoolClasses)
        .where(and(eq(schoolClasses.institutionId, institutionId), eq(schoolClasses.id, classId)))
        .limit(1);
      if (!existing) return undefined;

      const [updated] = await tx
        .update(schoolClasses)
        .set({ isActive: false })
        .where(eq(schoolClasses.id, existing.id))
        .returning({
          id: schoolClasses.id,
          name: schoolClasses.name,
          sortOrder: schoolClasses.sortOrder,
          isActive: schoolClasses.isActive,
        });

      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'school_class.archived',
        resourceType: 'school_class',
        resourceId: existing.id,
        metadata: { name: updated.name },
      });
      return updated;
    });
  },

  async updateClassOffering({ institutionId, actorUserId, offeringId, sectionsEnabled }) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(classOfferings)
        .where(
          and(eq(classOfferings.institutionId, institutionId), eq(classOfferings.id, offeringId)),
        )
        .for('update')
        .limit(1);
      if (!existing) return { ok: false as const, reason: 'not_found' as const };

      if (existing.sectionsEnabled !== sectionsEnabled) {
        const [hasSectionOfferings] = await tx
          .select({ id: sectionOfferings.id })
          .from(sectionOfferings)
          .where(
            and(
              eq(sectionOfferings.institutionId, institutionId),
              eq(sectionOfferings.classOfferingId, existing.id),
            ),
          )
          .limit(1);
        const [hasEnrollments] = await tx
          .select({ id: studentEnrollments.id })
          .from(studentEnrollments)
          .where(
            and(
              eq(studentEnrollments.institutionId, institutionId),
              eq(studentEnrollments.classOfferingId, existing.id),
            ),
          )
          .limit(1);
        const [hasAttendance] = await tx
          .select({ id: attendanceSessions.id })
          .from(attendanceSessions)
          .where(
            and(
              eq(attendanceSessions.institutionId, institutionId),
              eq(attendanceSessions.classOfferingId, existing.id),
            ),
          )
          .limit(1);
        const [hasTeachers] = await tx
          .select({ id: teacherAssignments.id })
          .from(teacherAssignments)
          .where(
            and(
              eq(teacherAssignments.institutionId, institutionId),
              eq(teacherAssignments.classOfferingId, existing.id),
            ),
          )
          .limit(1);
        if (hasSectionOfferings || hasEnrollments || hasAttendance || hasTeachers) {
          return { ok: false as const, reason: 'historical_records_exist' as const };
        }
      }

      const [updated] = await tx
        .update(classOfferings)
        .set({ sectionsEnabled })
        .where(eq(classOfferings.id, existing.id))
        .returning({
          id: classOfferings.id,
          schoolClassId: classOfferings.schoolClassId,
          academicSessionId: classOfferings.academicSessionId,
          sectionsEnabled: classOfferings.sectionsEnabled,
        });

      await tx.insert(auditEvents).values({
        institutionId,
        actorUserId,
        action: 'class_offering.updated',
        resourceType: 'class_offering',
        resourceId: existing.id,
        metadata: { sectionsEnabled },
      });
      return { ok: true as const, offering: updated };
    });
  },
};
