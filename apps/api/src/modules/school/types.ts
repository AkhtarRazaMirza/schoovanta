export interface InstitutionWorkspaceResult {
  institution: {
    id: string;
    name: string;
    slug: string;
    status: string;
    timezone: string;
    locale: string;
    currency: string;
  };
  settings: {
    attendancePolicy: unknown;
    calendarPolicy: unknown;
  };
}

export interface CreateAcademicSessionInput {
  institutionId: string;
  actorUserId: string;
  name: string;
  startsOn: string;
  endsOn: string;
}

export interface AcademicSessionRecord {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: string;
}

export interface AcademicSessionListItem extends AcademicSessionRecord {
  createdAt: Date;
}

export interface CreateSchoolClassInput {
  institutionId: string;
  actorUserId: string;
  name: string;
  sortOrder: number;
  academicSessionId?: string;
  sectionsEnabled?: boolean;
}

export interface SchoolClassRecord {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  offering?: ClassOfferingRecord;
}

export interface CreateClassOfferingInput {
  institutionId: string;
  actorUserId: string;
  schoolClassId: string;
  academicSessionId: string;
  sectionsEnabled: boolean;
}

export interface ClassOfferingRecord {
  id: string;
  schoolClassId: string;
  academicSessionId: string;
  sectionsEnabled: boolean;
}

export interface CreateSectionInput {
  institutionId: string;
  actorUserId: string;
  classOfferingId: string;
  code: string;
  label: string;
}

export interface SectionOfferingCreatedRecord {
  id: string;
  sectionId: string;
  label: string;
  academicSessionId: string;
}

export interface SchoolClassListItem extends SchoolClassRecord {
  offeringId: string | null;
  academicSessionId: string | null;
  sectionsEnabled: boolean | null;
}

export interface SectionListItem {
  id: string;
  classOfferingId: string;
  label: string;
  classId: string;
  className: string;
  academicSessionId: string;
  sectionId: string;
  sectionCode: string;
}

export interface UpdateInstitutionSettingsInput {
  institutionId: string;
  actorUserId: string;
  name?: string;
  timezone?: string;
  locale?: string;
  currency?: string;
  attendancePolicy?: Record<string, unknown>;
  calendarPolicy?: Record<string, unknown>;
}

export interface SchoolRepository {
  getInstitutionWorkspace(institutionId: string): Promise<InstitutionWorkspaceResult | undefined>;
  updateInstitutionSettings?(
    input: UpdateInstitutionSettingsInput,
  ): Promise<InstitutionWorkspaceResult | undefined>;
  createAcademicSession(input: CreateAcademicSessionInput): Promise<AcademicSessionRecord>;
  listAcademicSessions(institutionId: string): Promise<AcademicSessionListItem[]>;
  updateAcademicSession?(input: {
    institutionId: string;
    actorUserId: string;
    sessionId: string;
    name?: string;
    startsOn?: string;
    endsOn?: string;
  }): Promise<
    | { ok: true; session: AcademicSessionRecord }
    | { ok: false; reason: 'not_found' | 'not_planned' | 'invalid_date_range' }
  >;
  transitionAcademicSession?(input: {
    institutionId: string;
    actorUserId: string;
    sessionId: string;
    targetStatus: 'active' | 'completed' | 'archived';
  }): Promise<
    | { ok: true; session: AcademicSessionRecord }
    | { ok: false; reason: 'not_found' | 'invalid_transition' | 'active_session_exists' }
  >;
  createSchoolClass(input: CreateSchoolClassInput): Promise<SchoolClassRecord>;
  updateSchoolClass?(input: {
    institutionId: string;
    actorUserId: string;
    classId: string;
    name?: string;
    sortOrder?: number;
    isActive?: boolean;
  }): Promise<SchoolClassRecord | undefined>;
  archiveSchoolClass?(input: {
    institutionId: string;
    actorUserId: string;
    classId: string;
  }): Promise<SchoolClassRecord | undefined>;
  updateClassOffering?(input: {
    institutionId: string;
    actorUserId: string;
    offeringId: string;
    sectionsEnabled: boolean;
  }): Promise<
    | { ok: true; offering: ClassOfferingRecord }
    | { ok: false; reason: 'not_found' | 'historical_records_exist' }
  >;
  updateSectionOffering?(input: {
    institutionId: string;
    actorUserId: string;
    sectionOfferingId: string;
    label: string;
  }): Promise<
    | { ok: true; offering: SectionOfferingCreatedRecord }
    | { ok: false; reason: 'not_found' | 'historical_records_exist' }
  >;
  createClassOffering(input: CreateClassOfferingInput): Promise<ClassOfferingRecord>;
  createSection(input: CreateSectionInput): Promise<SectionOfferingCreatedRecord>;
  listClasses(institutionId: string, academicSessionId?: string): Promise<SchoolClassListItem[]>;
  listSections(institutionId: string, academicSessionId?: string): Promise<SectionListItem[]>;
}
