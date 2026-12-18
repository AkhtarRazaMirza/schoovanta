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
}

export interface SchoolClassRecord {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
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

export interface SchoolRepository {
  getInstitutionWorkspace(institutionId: string): Promise<InstitutionWorkspaceResult | undefined>;
  createAcademicSession(input: CreateAcademicSessionInput): Promise<AcademicSessionRecord>;
  listAcademicSessions(institutionId: string): Promise<AcademicSessionListItem[]>;
  createSchoolClass(input: CreateSchoolClassInput): Promise<SchoolClassRecord>;
  createClassOffering(input: CreateClassOfferingInput): Promise<ClassOfferingRecord>;
  createSection(input: CreateSectionInput): Promise<SectionOfferingCreatedRecord>;
  listClasses(institutionId: string, academicSessionId?: string): Promise<SchoolClassListItem[]>;
  listSections(institutionId: string, academicSessionId?: string): Promise<SectionListItem[]>;
}
