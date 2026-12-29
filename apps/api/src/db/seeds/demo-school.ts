import { and, eq } from 'drizzle-orm';
import { db, pool } from '../../config/db.js';
import { hashPassword } from '../../modules/auth/password.js';
import {
  academicSessions,
  auditEvents,
  classOfferings,
  guardianContacts,
  guardianRelationships,
  institutionMemberships,
  institutionSettings,
  institutions,
  membershipRoles,
  schoolClasses,
  sections,
  sectionOfferings,
  staff,
  studentEnrollments,
  studentPlacements,
  students,
  teacherAssignments,
  users,
} from '../schema.js';
import { seedPermissions } from './permissions.js';

const DEMO_SLUG = 'schoovanta-demo';
const DEMO_PASSWORD_PREFIX = 'Schoovanta!Demo26-';
const SESSION_START = '2026-04-01';
const SESSION_END = '2027-03-31';

const people = [
  'Aarav Sharma',
  'Aanya Verma',
  'Aditya Singh',
  'Anaya Gupta',
  'Arjun Mishra',
  'Anika Yadav',
  'Atharv Pandey',
  'Avni Tiwari',
  'Dev Patel',
  'Diya Srivastava',
  'Dhruv Shukla',
  'Ira Khan',
  'Ishaan Rai',
  'Jiya Singh',
  'Kabir Ansari',
  'Kavya Mishra',
  'Krishna Yadav',
  'Meera Gupta',
  'Mohammad Ayaan',
  'Myra Verma',
  'Neel Pandey',
  'Navya Singh',
  'Om Prakash',
  'Pari Tiwari',
  'Pranav Srivastava',
  'Riya Khan',
  'Reyansh Sharma',
  'Saanvi Patel',
  'Shaurya Rai',
  'Sara Ansari',
  'Shivam Verma',
  'Siya Gupta',
  'Tanmay Mishra',
  'Tara Yadav',
  'Vedant Singh',
  'Vanya Pandey',
  'Vihaan Tiwari',
  'Zara Khan',
  'Abhay Shukla',
  'Aditi Rai',
  'Ansh Patel',
  'Bhavya Sharma',
  'Farhan Ansari',
  'Ishita Gupta',
  'Laksh Singh',
  'Mahi Verma',
  'Naman Mishra',
  'Pihu Yadav',
  'Rudra Pandey',
  'Zoya Khan',
];

const accountDefinitions = [
  {
    key: 'owner',
    name: 'Demo School Owner',
    email: 'owner@demo.schoovanta.test',
    role: 'school_owner' as const,
    designation: 'School Owner',
  },
  {
    key: 'principal',
    name: 'Demo Principal',
    email: 'principal@demo.schoovanta.test',
    role: 'principal' as const,
    designation: 'Principal',
  },
  {
    key: 'admin',
    name: 'Demo Administrator',
    email: 'administrator-preview@demo.schoovanta.test',
    role: 'school_administrator' as const,
    designation: 'School Administrator',
  },
  {
    key: 'accountant',
    name: 'Demo Accountant',
    email: 'accountant@demo.schoovanta.test',
    role: 'accountant' as const,
    designation: 'Accountant',
  },
  ...Array.from({ length: 16 }, (_, index) => ({
    key: `teacher-${String(index + 1).padStart(2, '0')}`,
    name: `Demo Teacher ${String(index + 1).padStart(2, '0')}`,
    email: `teacher${String(index + 1).padStart(2, '0')}@demo.schoovanta.test`,
    role: 'teacher' as const,
    designation: 'Teacher',
  })),
];

function assertSafeTarget() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Demo seed is disabled in production.');
  if (process.env.DEMO_SEED_CONFIRMATION !== 'SEED_LOCAL_SCHOOVANTA_DEMO') {
    throw new Error(
      'Set DEMO_SEED_CONFIRMATION=SEED_LOCAL_SCHOOVANTA_DEMO to confirm local demo seeding.',
    );
  }
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error('DATABASE_URL is required.');
  const url = new URL(raw);
  const database = url.pathname.replace(/^\//, '');
  if (database !== 'schoovanta_dev' || !['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    throw new Error(
      'Demo seed only runs against the local schoovanta_dev database. No data was changed.',
    );
  }
}

async function getOrCreateUser(
  definition: (typeof accountDefinitions)[number],
  passwordHash: string,
) {
  const existing = await db.select().from(users).where(eq(users.email, definition.email)).limit(1);
  if (existing[0]) {
    if (!existing[0].isActive)
      throw new Error(`Demo account ${definition.email} exists but is inactive.`);
    return existing[0];
  }
  const [created] = await db
    .insert(users)
    .values({
      email: definition.email,
      fullName: definition.name,
      passwordHash,
      isActive: true,
    })
    .returning();
  return created;
}

async function main() {
  assertSafeTarget();
  if (people.length !== 50)
    throw new Error('Demo student fixture must contain exactly 50 students.');
  await seedPermissions();

  const accountUsers = new Map<string, typeof users.$inferSelect>();
  const passwordByEmail = new Map<string, string>();
  for (const definition of accountDefinitions) {
    const password = `${DEMO_PASSWORD_PREFIX}${definition.key.replaceAll('-', '')}`;
    passwordByEmail.set(definition.email, password);
    accountUsers.set(
      definition.key,
      await getOrCreateUser(definition, await hashPassword(password)),
    );
  }
  const owner = accountUsers.get('owner')!;

  await db.transaction(async (tx) => {
    let [institution] = await tx
      .select()
      .from(institutions)
      .where(eq(institutions.slug, DEMO_SLUG))
      .limit(1);
    if (!institution) {
      [institution] = await tx
        .insert(institutions)
        .values({ name: 'Schoovanta Demo School', slug: DEMO_SLUG })
        .returning();
    }
    if (institution.status !== 'active')
      throw new Error('Demo institution is not active; refusing to reactivate it.');
    await tx
      .insert(institutionSettings)
      .values({ institutionId: institution.id })
      .onConflictDoNothing();

    const membershipByKey = new Map<string, string>();
    for (const definition of accountDefinitions) {
      const user = accountUsers.get(definition.key)!;
      let [membership] = await tx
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
        [membership] = await tx
          .insert(institutionMemberships)
          .values({
            institutionId: institution.id,
            userId: user.id,
            status: 'active',
            joinedAt: new Date(),
          })
          .returning();
      }
      if (membership.status !== 'active' || membership.revokedAt)
        throw new Error(`Membership for ${definition.email} is not active.`);
      await tx
        .insert(membershipRoles)
        .values({
          institutionId: institution.id,
          membershipId: membership.id,
          role: definition.role,
        })
        .onConflictDoNothing();
      membershipByKey.set(definition.key, membership.id);

      let [staffRow] = await tx
        .select()
        .from(staff)
        .where(and(eq(staff.institutionId, institution.id), eq(staff.userId, user.id)))
        .limit(1);
      if (!staffRow) {
        [staffRow] = await tx
          .insert(staff)
          .values({
            institutionId: institution.id,
            userId: user.id,
            fullName: definition.name,
            designation: definition.designation,
            department: definition.role === 'teacher' ? 'Academics' : 'Administration',
            employmentStatus: 'active',
          })
          .returning();
      }
    }

    let [session] = await tx
      .select()
      .from(academicSessions)
      .where(
        and(
          eq(academicSessions.institutionId, institution.id),
          eq(academicSessions.name, '2026–2027'),
        ),
      )
      .limit(1);
    if (!session) {
      [session] = await tx
        .insert(academicSessions)
        .values({
          institutionId: institution.id,
          name: '2026–2027',
          startsOn: SESSION_START,
          endsOn: SESSION_END,
          status: 'active',
        })
        .returning();
    }

    const classByGrade = new Map<
      number,
      { classId: string; offeringId: string; sectionIds: string[] }
    >();
    for (let grade = 1; grade <= 8; grade += 1) {
      let [schoolClass] = await tx
        .select()
        .from(schoolClasses)
        .where(
          and(
            eq(schoolClasses.institutionId, institution.id),
            eq(schoolClasses.name, `Class ${grade}`),
          ),
        )
        .limit(1);
      if (!schoolClass)
        [schoolClass] = await tx
          .insert(schoolClasses)
          .values({ institutionId: institution.id, name: `Class ${grade}`, sortOrder: grade })
          .returning();
      let [offering] = await tx
        .select()
        .from(classOfferings)
        .where(
          and(
            eq(classOfferings.institutionId, institution.id),
            eq(classOfferings.schoolClassId, schoolClass.id),
            eq(classOfferings.academicSessionId, session.id),
          ),
        )
        .limit(1);
      if (!offering)
        [offering] = await tx
          .insert(classOfferings)
          .values({
            institutionId: institution.id,
            schoolClassId: schoolClass.id,
            academicSessionId: session.id,
            sectionsEnabled: true,
          })
          .returning();
      const sectionIds: string[] = [];
      for (const code of ['A', 'B']) {
        let [section] = await tx
          .select()
          .from(sections)
          .where(
            and(
              eq(sections.institutionId, institution.id),
              eq(sections.schoolClassId, schoolClass.id),
              eq(sections.code, code),
            ),
          )
          .limit(1);
        if (!section)
          [section] = await tx
            .insert(sections)
            .values({ institutionId: institution.id, schoolClassId: schoolClass.id, code })
            .returning();
        let [sectionOffering] = await tx
          .select()
          .from(sectionOfferings)
          .where(
            and(
              eq(sectionOfferings.institutionId, institution.id),
              eq(sectionOfferings.classOfferingId, offering.id),
              eq(sectionOfferings.sectionId, section.id),
            ),
          )
          .limit(1);
        if (!sectionOffering)
          [sectionOffering] = await tx
            .insert(sectionOfferings)
            .values({
              institutionId: institution.id,
              classOfferingId: offering.id,
              sectionId: section.id,
              schoolClassId: schoolClass.id,
              academicSessionId: session.id,
              sectionsEnabled: true,
              label: code,
            })
            .returning();
        sectionIds.push(sectionOffering.id);
      }
      classByGrade.set(grade, { classId: schoolClass.id, offeringId: offering.id, sectionIds });
    }

    for (let index = 0; index < 16; index += 1) {
      const definition = accountDefinitions[index + 4];
      const teacherUser = accountUsers.get(definition.key)!;
      const teacherStaff = await tx
        .select()
        .from(staff)
        .where(and(eq(staff.institutionId, institution.id), eq(staff.userId, teacherUser.id)))
        .limit(1);
      const grade = Math.floor(index / 2) + 1;
      const sectionIndex = index % 2;
      const offering = classByGrade.get(grade)!;
      const sectionOfferingId = offering.sectionIds[sectionIndex]!;
      const existing = await tx
        .select()
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.institutionId, institution.id),
            eq(teacherAssignments.staffId, teacherStaff[0]!.id),
            eq(teacherAssignments.classOfferingId, offering.offeringId),
            eq(teacherAssignments.sectionOfferingId, sectionOfferingId),
          ),
        )
        .limit(1);
      if (!existing[0])
        await tx.insert(teacherAssignments).values({
          institutionId: institution.id,
          staffId: teacherStaff[0]!.id,
          classOfferingId: offering.offeringId,
          sectionOfferingId,
          sectionsEnabled: true,
          startsOn: SESSION_START,
          endsOn: SESSION_END,
          createdByUserId: owner.id,
        });
    }

    for (let index = 0; index < people.length; index += 1) {
      const grade = (index % 8) + 1;
      const sectionIndex = Math.floor(index / 8) % 2;
      const offering = classByGrade.get(grade)!;
      const admissionNumber = `SV26-${String(index + 1).padStart(3, '0')}`;
      let [student] = await tx
        .select()
        .from(students)
        .where(
          and(
            eq(students.institutionId, institution.id),
            eq(students.admissionNumber, admissionNumber),
          ),
        )
        .limit(1);
      if (!student) {
        [student] = await tx
          .insert(students)
          .values({
            institutionId: institution.id,
            admissionNumber,
            fullName: people[index]!,
            dateOfBirth: `201${2 + (index % 5)}-${String((index % 12) + 1).padStart(2, '0')}-${String((index % 27) + 1).padStart(2, '0')}`,
            admissionDate: SESSION_START,
            status: 'active',
          })
          .returning();
      }
      let [enrollment] = await tx
        .select()
        .from(studentEnrollments)
        .where(
          and(
            eq(studentEnrollments.institutionId, institution.id),
            eq(studentEnrollments.studentId, student.id),
            eq(studentEnrollments.academicSessionId, session.id),
          ),
        )
        .limit(1);
      if (!enrollment) {
        [enrollment] = await tx
          .insert(studentEnrollments)
          .values({
            institutionId: institution.id,
            studentId: student.id,
            classOfferingId: offering.offeringId,
            schoolClassId: offering.classId,
            academicSessionId: session.id,
            status: 'active',
            startsOn: SESSION_START,
            createdByUserId: owner.id,
          })
          .returning();
      }
      const sectionOfferingId = offering.sectionIds[sectionIndex]!;
      const [placement] = await tx
        .select()
        .from(studentPlacements)
        .where(
          and(
            eq(studentPlacements.institutionId, institution.id),
            eq(studentPlacements.studentEnrollmentId, enrollment.id),
            eq(studentPlacements.studentId, student.id),
          ),
        )
        .limit(1);
      if (!placement)
        await tx.insert(studentPlacements).values({
          institutionId: institution.id,
          studentEnrollmentId: enrollment.id,
          studentId: student.id,
          classOfferingId: offering.offeringId,
          schoolClassId: offering.classId,
          academicSessionId: session.id,
          sectionOfferingId,
          sectionsEnabled: true,
          startsOn: SESSION_START,
          approvedByUserId: owner.id,
        });

      const guardianName = `Parent of ${people[index]}`;
      const guardianPhone = `+91990000${String(index + 1).padStart(4, '0')}`;
      let [guardian] = await tx
        .select()
        .from(guardianContacts)
        .where(
          and(
            eq(guardianContacts.institutionId, institution.id),
            eq(guardianContacts.phone, guardianPhone),
          ),
        )
        .limit(1);
      if (!guardian)
        [guardian] = await tx
          .insert(guardianContacts)
          .values({ institutionId: institution.id, fullName: guardianName, phone: guardianPhone })
          .returning();
      const [relationship] = await tx
        .select()
        .from(guardianRelationships)
        .where(
          and(
            eq(guardianRelationships.institutionId, institution.id),
            eq(guardianRelationships.studentId, student.id),
            eq(guardianRelationships.guardianContactId, guardian.id),
          ),
        )
        .limit(1);
      if (!relationship)
        await tx.insert(guardianRelationships).values({
          institutionId: institution.id,
          studentId: student.id,
          guardianContactId: guardian.id,
          relationship: 'Parent',
          isPrimary: true,
        });
    }

    await tx.insert(auditEvents).values({
      institutionId: institution.id,
      actorUserId: owner.id,
      action: 'demo.seed.completed',
      resourceType: 'institution',
      resourceId: institution.id,
      metadata: {
        synthetic: true,
        students: people.length,
        schoolAccounts: accountDefinitions.length,
        academicSession: '2026–2027',
      },
    });
  });

  process.stdout.write('\nSchoovanta local demo school seeded. Synthetic data only.\n');
  process.stdout.write('Workspace: schoovanta-demo\n');
  process.stdout.write('School: Schoovanta Demo School\n\n');
  process.stdout.write('DEMO ACCOUNTS — LOCAL DEVELOPMENT ONLY\n');
  for (const definition of accountDefinitions)
    process.stdout.write(
      `${definition.role.padEnd(22)} ${definition.email}  ${passwordByEmail.get(definition.email)}\n`,
    );
  process.stdout.write('\nStudents: 50 | Classes: 8 | Sections: 16 | Staff accounts: 20\n');
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
