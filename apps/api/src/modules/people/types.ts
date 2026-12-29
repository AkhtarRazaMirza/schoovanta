export interface AvailableStaffUserItem {
  id: string;
  email: string;
  fullName: string;
}

export interface StaffListItem {
  id: string;
  userId: string | null;
  fullName: string;
  designation: string | null;
  department: string | null;
  employmentStatus: string;
  phone: string | null;
  createdAt: Date;
}

export interface StaffRecord {
  id: string;
  userId: string | null;
  fullName: string;
  designation: string | null;
  department: string | null;
  employmentStatus: string;
  phone: string | null;
}

export interface CreateStaffInput {
  institutionId: string;
  actorUserId: string;
  userId?: string;
  fullName: string;
  designation?: string;
  department?: string;
  phone?: string;
}

export interface UpdateStaffInput {
  institutionId: string;
  actorUserId: string;
  staffId: string;
  userId?: string | null;
  fullName?: string;
  designation?: string | null;
  department?: string | null;
  phone?: string | null;
}

export interface ArchiveStaffInput {
  institutionId: string;
  actorUserId: string;
  staffId: string;
  effectiveDate: string;
}

export interface ArchivedStaffRecord {
  id: string;
  fullName: string;
  employmentStatus: string;
}

export interface TeacherAssignmentListItem {
  id: string;
  staffId: string;
  staffName: string;
  userId: string | null;
  designation: string | null;
  classOfferingId: string;
  className: string;
  academicSessionId: string;
  sectionOfferingId: string | null;
  sectionLabel: string | null;
  startsOn: string;
  endsOn: string | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  archivedAt: Date | null;
}

export interface CreateTeacherAssignmentInput {
  institutionId: string;
  actorUserId: string;
  staffId: string;
  classOfferingId: string;
  sectionOfferingId?: string | null;
  startsOn: string;
  endsOn?: string;
}

export interface TeacherAssignmentRecord {
  id: string;
  staffId: string;
  classOfferingId: string;
  sectionOfferingId: string | null;
  startsOn: string;
  endsOn: string | null;
}

export interface EndTeacherAssignmentInput {
  institutionId: string;
  actorUserId: string;
  assignmentId: string;
  endsOn: string;
}

export interface EndTeacherAssignmentResult {
  id: string;
  endsOn: string | null;
}

export interface CancelTeacherAssignmentInput {
  institutionId: string;
  actorUserId: string;
  assignmentId: string;
  reason: string;
}

export interface CancelTeacherAssignmentResult {
  id: string;
  cancelledAt: Date;
  cancellationReason: string;
}

export interface ArchiveTeacherAssignmentInput {
  institutionId: string;
  actorUserId: string;
  assignmentId: string;
}

export interface ArchiveTeacherAssignmentResult {
  id: string;
  archivedAt: Date;
}

export interface CreateStudentInput {
  institutionId: string;
  actorUserId: string;
  admissionNumber?: string;
  fullName: string;
  dateOfBirth?: string;
  admissionDate: string;
  academicSessionId: string;
  classOfferingId: string;
  sectionOfferingId?: string;
  placementStartsOn: string;
  guardian?: {
    fullName: string;
    phone?: string;
    email?: string;
    relationship: string;
  };
}

export interface StudentAdmittedResult {
  id: string;
  admissionNumber: string | null;
  fullName: string;
  dateOfBirth: string | null;
  admissionDate: string;
  status: string;
  createdAt: Date;
  enrollment: { id: string; status: string };
  placement: { id: string };
  guardian: { id: string; fullName: string } | null;
}

export interface ListStudentsInput {
  institutionId: string;
  q?: string;
  academicSessionId?: string;
  classOfferingId?: string;
  status?: 'active' | 'inactive' | 'withdrawn' | 'graduated';
  page: number;
  pageSize: number;
}

export interface StudentListItem {
  id: string;
  admissionNumber: string | null;
  fullName: string;
  dateOfBirth: string | null;
  admissionDate: string;
  status: string;
  enrollmentId: string | null;
  academicSessionId: string | null;
  classOfferingId: string | null;
  schoolClassId: string | null;
  className: string | null;
  enrollmentStatus: string | null;
  sectionOfferingId: string | null;
  sectionLabel: string | null;
}

export interface ListStudentsResult {
  rows: StudentListItem[];
  total: number;
}

export interface GuardianDetailItem {
  relationshipId: string;
  relationship: string;
  isPrimary: boolean;
  verifiedAt: Date | null;
  verificationMethod:
    | 'in_person'
    | 'school_record'
    | 'document_sighted'
    | 'phone_confirmation'
    | 'other_approved_process'
    | null;
  verifiedByUserId: string | null;
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
}

export type GuardianVerificationMethod =
  | 'in_person'
  | 'school_record'
  | 'document_sighted'
  | 'phone_confirmation'
  | 'other_approved_process';

export interface VerifyGuardianRelationshipInput {
  institutionId: string;
  actorUserId: string;
  studentId: string;
  relationshipId: string;
  verificationMethod: GuardianVerificationMethod;
}

export interface GuardianVerificationResult {
  relationshipId: string;
  verifiedAt: Date;
  verifiedByUserId: string | null;
  verificationMethod: GuardianVerificationMethod | null;
  alreadyVerified: boolean;
}

export interface StudentDetailResult {
  id: string;
  admissionNumber: string | null;
  fullName: string;
  dateOfBirth: string | null;
  admissionDate: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  enrollments: Array<{
    id: string;
    academicSessionId: string;
    academicSessionName: string;
    classOfferingId: string;
    className: string;
    status: string;
    startsOn: string;
    endsOn: string | null;
    placementId: string | null;
    sectionOfferingId: string | null;
    sectionLabel: string | null;
    placementStartsOn: string | null;
    placementEndsOn: string | null;
  }>;
  guardians: GuardianDetailItem[];
}

export interface AttachGuardianInput {
  institutionId: string;
  actorUserId: string;
  studentId: string;
  fullName: string;
  phone?: string;
  email?: string;
  relationship: string;
  isPrimary: boolean;
}

export interface AttachedGuardianResult {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  relationship: string;
  isPrimary: boolean;
}

export interface UpdateStudentInput {
  institutionId: string;
  actorUserId: string;
  studentId: string;
  admissionNumber?: string | null;
  fullName?: string;
  dateOfBirth?: string | null;
  expectedUpdatedAt?: string;
}

export interface UpdatedStudentResult {
  id: string;
  admissionNumber: string | null;
  fullName: string;
  dateOfBirth: string | null;
  admissionDate: string;
  status: string;
  updatedAt: Date;
}

export interface PromotionPreviewResult {
  studentId: string;
  currentEnrollment: {
    id: string;
    academicSessionId: string;
    academicSessionName: string;
    academicSessionEndsOn: string;
    schoolClassId: string;
    className: string;
    classSortOrder: number;
  };
  nextAcademicSession: { id: string; name: string; startsOn: string; endsOn: string };
  nextClass: { id: string; name: string; sortOrder: number };
  targetClassOffering: { id: string; sectionsEnabled: boolean };
  availableSections: Array<{ id: string; label: string }>;
}

export interface PromoteStudentInput {
  institutionId: string;
  actorUserId: string;
  studentId: string;
  targetClassOfferingId: string;
  sectionOfferingId?: string;
}

export interface PromotedStudentResult {
  studentId: string;
  enrollmentId: string;
  placementId: string;
  academicSessionId: string;
  schoolClassId: string;
  sectionOfferingId: string | null;
  startsOn: string;
}

export interface RequestSectionTransferInput {
  institutionId: string;
  actorUserId: string;
  studentId: string;
  requestedSectionOfferingId: string;
  requestReason?: string;
  requestedOn: string;
}

export interface SectionTransferRequestResult {
  id: string;
  studentId: string;
  studentName: string;
  currentPlacementId: string;
  currentSectionOfferingId: string;
  currentSectionLabel: string;
  requestedSectionOfferingId: string;
  requestedSectionLabel: string;
  status: string;
  requestReason: string | null;
  requestedByUserId: string;
  createdAt: Date;
  decisionByUserId: string | null;
  decisionReason: string | null;
  approvedEffectiveDate: string | null;
  decidedAt: Date | null;
  resultingPlacementId: string | null;
}

export interface DecideSectionTransferInput {
  institutionId: string;
  actorUserId: string;
  requestId: string;
  decision: 'approved' | 'rejected';
  decisionReason?: string;
  effectiveDate?: string;
  decidedOn: string;
}

export interface ArchiveStudentInput {
  institutionId: string;
  actorUserId: string;
  studentId: string;
  effectiveDate: string;
  reason:
    | 'family_relocation'
    | 'another_school'
    | 'family_decision'
    | 'financial_difficulty'
    | 'disciplinary_withdrawal'
    | 'other';
  otherReason?: string;
}

export interface ArchivedStudentResult {
  id: string;
  fullName: string;
  status: string;
}

export interface InviteStaffInput {
  institutionId: string;
  actorUserId: string;
  invitedEmail: string;
  intendedRole: 'principal' | 'school_administrator' | 'accountant' | 'teacher';
  invitationId: string;
  tokenHash: string;
  encryptedOutbox: { keyVersion: string; ciphertext: string; iv: string; authTag: string };
  providerIdempotencyKey: string;
  now: Date;
}

export interface StaffInvitationListItem {
  id: string;
  invitedEmail: string;
  intendedRole: string;
  createdAt: Date;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
}

export interface StaffInvitationMutationInput {
  institutionId: string;
  actorUserId: string;
  invitationId: string;
  now: Date;
}

export interface ReissueStaffInvitationInput extends StaffInvitationMutationInput {
  newInvitationId: string;
  tokenHash: string;
  encryptedOutbox: { keyVersion: string; ciphertext: string; iv: string; authTag: string };
  providerIdempotencyKey: string;
}

export interface PeopleRepository {
  inviteStaffMember?(input: InviteStaffInput): Promise<{ invitationId: string }>;
  listStaffInvitations?(institutionId: string, now: Date): Promise<StaffInvitationListItem[]>;
  revokeStaffInvitation?(
    input: StaffInvitationMutationInput,
  ): Promise<'revoked' | 'not_found' | 'not_pending'>;
  reissueStaffInvitation?(
    input: ReissueStaffInvitationInput,
  ): Promise<
    { ok: true; invitationId: string } | { ok: false; reason: 'not_found' | 'accepted' | 'pending' }
  >;
  listAvailableStaffUsers(institutionId: string): Promise<AvailableStaffUserItem[]>;
  listStaff(institutionId: string): Promise<StaffListItem[]>;
  createStaff(input: CreateStaffInput): Promise<StaffRecord>;
  updateStaff(input: UpdateStaffInput): Promise<StaffRecord>;
  archiveStaff(input: ArchiveStaffInput): Promise<ArchivedStaffRecord>;
  listTeacherAssignments(
    institutionId: string,
    staffId?: string,
  ): Promise<TeacherAssignmentListItem[]>;
  createTeacherAssignment(input: CreateTeacherAssignmentInput): Promise<TeacherAssignmentRecord>;
  endTeacherAssignment(input: EndTeacherAssignmentInput): Promise<EndTeacherAssignmentResult>;
  cancelTeacherAssignment(
    input: CancelTeacherAssignmentInput,
  ): Promise<CancelTeacherAssignmentResult>;
  archiveTeacherAssignment(
    input: ArchiveTeacherAssignmentInput,
  ): Promise<ArchiveTeacherAssignmentResult>;
  createStudent(input: CreateStudentInput): Promise<StudentAdmittedResult>;
  listStudents(input: ListStudentsInput): Promise<ListStudentsResult>;
  getStudentDetail(
    institutionId: string,
    studentId: string,
    includeGuardians: boolean,
  ): Promise<StudentDetailResult | undefined>;
  canTeacherAccessStudent(
    institutionId: string,
    actorUserId: string,
    studentId: string,
    onDate: string,
  ): Promise<boolean>;
  listStudentGuardians(
    institutionId: string,
    studentId: string,
  ): Promise<GuardianDetailItem[] | undefined>;
  verifyGuardianRelationship(
    input: VerifyGuardianRelationshipInput,
  ): Promise<GuardianVerificationResult | undefined>;
  attachGuardian(input: AttachGuardianInput): Promise<AttachedGuardianResult | undefined>;
  updateStudent(input: UpdateStudentInput): Promise<UpdatedStudentResult | undefined>;
  getPromotionPreview(
    institutionId: string,
    studentId: string,
  ): Promise<PromotionPreviewResult | undefined>;
  promoteStudent(input: PromoteStudentInput): Promise<PromotedStudentResult | undefined>;
  requestSectionTransfer(
    input: RequestSectionTransferInput,
  ): Promise<SectionTransferRequestResult | undefined>;
  listSectionTransferRequests(
    institutionId: string,
    status?: 'pending' | 'approved' | 'rejected' | 'cancelled',
  ): Promise<SectionTransferRequestResult[]>;
  decideSectionTransfer(
    input: DecideSectionTransferInput,
  ): Promise<SectionTransferRequestResult | undefined>;
  archiveStudent(input: ArchiveStudentInput): Promise<ArchivedStudentResult | undefined>;
}
