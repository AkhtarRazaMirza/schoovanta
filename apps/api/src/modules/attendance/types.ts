export type AttendanceStatusValue = 'present' | 'absent' | 'leave' | 'excused';

export interface ActiveAcademicSessionItem {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: string;
}

export interface AvailableClassItem {
  id: string;
  name: string;
  offeringId: string;
  sectionsEnabled: boolean;
  academicSessionId: string;
}

export interface AvailableSectionItem {
  id: string;
  label: string;
  classId: string;
  className: string;
  academicSessionId: string;
  classOfferingId: string;
}

export interface ListAttendanceSessionsInput {
  institutionId: string;
  userId: string;
  date: string;
  assignedClassOnly: boolean;
  limitedSummary: boolean;
}

export interface AttendanceSessionSummaryItem {
  id: string;
  classOfferingId: string;
  schoolClassId: string;
  className: string;
  academicSessionId: string;
  attendanceDate: string;
  sectionOfferingId: string | null;
  sectionLabel: string | null;
  status: string;
  summary: {
    total: number;
    present: number;
    absent: number;
    leave?: number;
    excused?: number;
    halfDay?: number;
  };
}

export interface CreateAttendanceSessionInput {
  institutionId: string;
  actorUserId: string;
  classOfferingId: string;
  academicSessionId: string;
  sectionOfferingId?: string | null;
  attendanceDate: string;
  assignedClassOnly: boolean;
}

export interface AttendanceSessionCreatedResult {
  id: string;
  classOfferingId: string;
  academicSessionId: string;
  schoolClassId: string;
  sectionOfferingId: string | null;
  attendanceDate: string;
  status: string;
}

export interface AttendanceSessionDetailResult {
  session: Record<string, unknown>;
  roster: Array<{
    id: string;
    studentId: string;
    fullName: string;
    admissionNumber: string | null;
    sectionOfferingId: string | null;
    attendance: {
      id: string;
      studentPlacementId: string;
      status: string;
      isLate: boolean;
      markedByUserId: string | null;
    } | null;
  }>;
  summary: {
    rosterCount: number;
    markedCount: number;
    unmarkedCount: number;
  };
}

export interface MarkAttendanceRecordsInput {
  institutionId: string;
  actorUserId: string;
  sessionId: string;
  assignedClassOnly: boolean;
  records: Array<{
    studentPlacementId: string;
    status: AttendanceStatusValue;
    isLate: boolean;
  }>;
}

export interface MarkAttendanceRecordsResult {
  sessionId: string;
  markedCount: number;
}

export interface SubmitAttendanceSessionInput {
  institutionId: string;
  actorUserId: string;
  sessionId: string;
  assignedClassOnly: boolean;
}

export interface SubmitAttendanceSessionResult {
  id: string;
  status: string;
  submittedAt: Date | null;
  unmarkedCount?: number;
  idempotentReplay?: boolean;
}

export interface ReopenAttendanceSessionInput {
  institutionId: string;
  actorUserId: string;
  sessionId: string;
  reason: string;
}

export interface ReopenAttendanceSessionResult {
  id: string;
  status: string;
  reopenedAt: Date | null;
  reopenReason: string | null;
}

export interface CorrectAttendanceRecordInput {
  institutionId: string;
  actorUserId: string;
  recordId: string;
  newStatus: AttendanceStatusValue;
  reason: string;
  assignedClassOnly: boolean;
}

export interface CorrectAttendanceRecordResult {
  id: string;
  previousStatus: string;
  newStatus: string;
  reason: string;
  createdAt: Date;
}

export interface AttendanceRepository {
  listActiveAcademicSessions(institutionId: string): Promise<ActiveAcademicSessionItem[]>;
  listAvailableClasses(input: {
    institutionId: string;
    userId: string;
    academicSessionId: string;
    date: string;
    assignedClassOnly: boolean;
  }): Promise<AvailableClassItem[]>;
  listAvailableSections(input: {
    institutionId: string;
    userId: string;
    academicSessionId: string;
    date: string;
    assignedClassOnly: boolean;
  }): Promise<AvailableSectionItem[]>;
  listSessions(input: ListAttendanceSessionsInput): Promise<AttendanceSessionSummaryItem[]>;
  createSession(input: CreateAttendanceSessionInput): Promise<AttendanceSessionCreatedResult>;
  getSessionDetail(input: {
    institutionId: string;
    userId: string;
    sessionId: string;
    assignedClassOnly: boolean;
  }): Promise<AttendanceSessionDetailResult | undefined>;
  markRecords(input: MarkAttendanceRecordsInput): Promise<MarkAttendanceRecordsResult>;
  submitSession(input: SubmitAttendanceSessionInput): Promise<SubmitAttendanceSessionResult>;
  reopenSession(input: ReopenAttendanceSessionInput): Promise<ReopenAttendanceSessionResult>;
  cancelSession?(input: {
    institutionId: string;
    actorUserId: string;
    sessionId: string;
    reason: string;
  }): Promise<{ id: string; status: string }>;
  correctRecord(input: CorrectAttendanceRecordInput): Promise<CorrectAttendanceRecordResult>;
  getMonthlyReport?(input: {
    institutionId: string;
    userId: string;
    academicSessionId: string;
    monthPrefix: string;
    assignedClassOnly: boolean;
  }): Promise<Array<{ status: string; count: number }>>;
}
