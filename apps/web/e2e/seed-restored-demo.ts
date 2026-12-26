import { eq } from 'drizzle-orm';
import crypto from 'node:crypto';
import { db, pool } from '../../api/src/config/db.js';
import { seedPermissions } from '../../api/src/db/seeds/permissions.js';
import {
  academicSessions,
  classOfferings,
  feeCategories,
  institutionMemberships,
  institutionPaymentMethods,
  institutions,
  membershipRoles,
  schoolClasses,
  sectionOfferings,
  sections,
  staff,
  teacherAssignments,
  users,
} from '../../api/src/db/schema.js';
import { hashPassword } from '../../api/src/modules/auth/password.js';
import { authRepository } from '../../api/src/modules/auth/repository.js';
import {
  createInvitationToken,
  hashInvitationToken,
} from '../../api/src/modules/auth/invitations.js';
import { institutionsRepository } from '../../api/src/modules/institutions/repository.js';
import { encryptWithKeyRing } from '../../api/src/modules/platform/crypto.js';

async function main() {
  await seedPermissions();
  const passwordHash = await hashPassword('DemoPass!2026');

  // Use the real two-owner onboarding workflow. Never seed an active institution
  // with only one School Owner or bypass the owner-seat acceptance rules.
  const [platformActor] = await db
    .insert(users)
    .values({
      email: 'platform-owner@e2e.schoovanta.test',
      fullName: 'Platform Owner E2E',
      passwordHash,
      isActive: true,
    })
    .returning({ id: users.id });

  const ownerTokens = [createInvitationToken(), createInvitationToken()];
  const invitationIds = [crypto.randomUUID(), crypto.randomUUID()];
  const now = new Date();
  const created = await institutionsRepository.createOnboardingInstitution({
    actorUserId: platformActor.id,
    name: 'Schoovanta Demo Academy',
    slug: 'schoovanta-e2e-demo',
    timezone: 'Asia/Kolkata',
    locale: 'en-IN',
    currency: 'INR',
    invitations: ownerTokens.map((token, index) => {
      const id = invitationIds[index]!;
      const email = index === 0 ? 'owner@e2e.schoovanta.test' : 'owner2@e2e.schoovanta.test';
      return {
        id,
        email,
        tokenHash: hashInvitationToken(token),
        encryptedOutbox: encryptWithKeyRing(
          JSON.stringify({
            inviteUrl: 'http://localhost:3000/accept',
            institutionName: 'Schoovanta Demo Academy',
          }),
          `outbox:${id}`,
          'OUTBOX_ENCRYPTION_KEYS_JSON',
        ),
        providerIdempotencyKey: `schoovanta-e2e-owner-${index + 1}`,
      };
    }),
    now,
  });
  if (!created.ok) throw new Error(`Could not create E2E institution: ${created.reason}`);

  const acceptedOwners = [];
  for (let index = 0; index < ownerTokens.length; index += 1) {
    const result = await authRepository.acceptInvitation!(
      hashInvitationToken(ownerTokens[index]!),
      new Date(),
      undefined,
      {
        fullName: index === 0 ? 'Owner E2E' : 'Second Owner E2E',
        passwordHash,
      },
    );
    if (result.status !== 'accepted') {
      throw new Error(
        `E2E School Owner ${index + 1} invitation was not accepted: ${result.status}`,
      );
    }
    acceptedOwners.push(result.userId);
  }

  const [inst] = await db
    .select({ id: institutions.id, slug: institutions.slug })
    .from(institutions)
    .where(eq(institutions.id, created.institutionId));
  if (!inst) throw new Error('E2E institution was not found after two-owner activation.');

  async function createUser(
    email: string,
    fullName: string,
    role: 'principal' | 'school_administrator' | 'accountant' | 'teacher',
  ) {
    const [u] = await db
      .insert(users)
      .values({ email, fullName, passwordHash, isActive: true })
      .returning({ id: users.id });
    const [m] = await db
      .insert(institutionMemberships)
      .values({ institutionId: inst.id, userId: u.id, status: 'active', joinedAt: new Date() })
      .returning({ id: institutionMemberships.id });
    await db.insert(membershipRoles).values({ institutionId: inst.id, membershipId: m.id, role });
    return u.id;
  }

  const ownerId = acceptedOwners[0]!;
  await createUser('principal@e2e.schoovanta.test', 'Principal E2E', 'principal');
  await createUser('admin@e2e.schoovanta.test', 'Admin E2E', 'school_administrator');
  await createUser('accountant@e2e.schoovanta.test', 'Accountant E2E', 'accountant');
  const teacherId = await createUser('teacher@e2e.schoovanta.test', 'Teacher E2E', 'teacher');

  const [ay] = await db
    .insert(academicSessions)
    .values({
      institutionId: inst.id,
      name: '2026-27',
      startsOn: '2026-04-01',
      endsOn: '2027-03-31',
      status: 'active',
    })
    .returning({ id: academicSessions.id });

  const [cls] = await db
    .insert(schoolClasses)
    .values({ institutionId: inst.id, name: 'Class 1', sortOrder: 1 })
    .returning({ id: schoolClasses.id });

  const [off] = await db
    .insert(classOfferings)
    .values({
      institutionId: inst.id,
      schoolClassId: cls.id,
      academicSessionId: ay.id,
      sectionsEnabled: true,
    })
    .returning({ id: classOfferings.id });

  const [sec] = await db
    .insert(sections)
    .values({ institutionId: inst.id, schoolClassId: cls.id, code: 'A' })
    .returning({ id: sections.id });

  const [secOff] = await db
    .insert(sectionOfferings)
    .values({
      institutionId: inst.id,
      classOfferingId: off.id,
      sectionId: sec.id,
      schoolClassId: cls.id,
      academicSessionId: ay.id,
      sectionsEnabled: true,
      label: 'Section A',
    })
    .returning({ id: sectionOfferings.id });

  const [teacherStaff] = await db
    .insert(staff)
    .values({
      institutionId: inst.id,
      userId: teacherId,
      fullName: 'Teacher E2E',
      designation: 'Class Teacher',
    })
    .returning({ id: staff.id });

  await db.insert(teacherAssignments).values({
    institutionId: inst.id,
    staffId: teacherStaff.id,
    classOfferingId: off.id,
    sectionOfferingId: secOff.id,
    sectionsEnabled: true,
    startsOn: '2026-04-01',
    createdByUserId: ownerId,
  });

  await db.insert(feeCategories).values({
    institutionId: inst.id,
    code: 'TUITION',
    name: 'Tuition Fee',
    isActive: true,
  });

  await db.insert(institutionPaymentMethods).values({
    institutionId: inst.id,
    code: 'UPI',
    name: 'UPI',
    isActive: true,
  });

  const check = await db
    .select({ id: institutions.id })
    .from(institutions)
    .where(eq(institutions.id, inst.id));
  const fs = await import('node:fs');
  const payload = {
    institutionId: check[0].id,
    slug: inst.slug,
    academicSessionId: ay.id,
    classOfferingId: off.id,
    sectionOfferingId: secOff.id,
  };
  fs.writeFileSync('/tmp/schoovanta_seed.json', JSON.stringify(payload));
  console.log(JSON.stringify(payload));
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
