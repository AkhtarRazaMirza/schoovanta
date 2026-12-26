export interface ImportBatchRowInput {
  admissionNo: string;
  fullName: string;
  admissionDate?: string;
  dateOfBirth?: string;
  gender?: 'male' | 'female' | 'other' | 'prefer_not_to_say';
  classOfferingId?: string;
  sectionOfferingId?: string;
}

export interface ImportBatchSummary {
  id: string;
  status: string;
  totalRows: number;
  validRows: number;
  errorRows: number;
  duplicateRows: number;
  likelyDuplicateRows?: number;
  validationSummary: Record<string, unknown>;
}

export interface ImportReconciliationRow {
  rowId: string;
  rowNumber: number;
  admissionNo: string;
  fullName: string;
  outcome: string | null;
  errorMessage: string | null;
}

export interface ImportReconciliationReport {
  batchId: string;
  status: string;
  totalRows: number;
  counts: {
    created: number;
    skipped: number;
    conflict: number;
    failed: number;
    pending: number;
  };
  rows: ImportReconciliationRow[];
}

export interface ImportsRepository {
  stageBatch(input: {
    institutionId: string;
    academicSessionId: string;
    actorUserId: string;
    sourceChecksum: string;
    rows: ImportBatchRowInput[];
    now: Date;
  }): Promise<ImportBatchSummary>;
  getBatch(institutionId: string, batchId: string): Promise<ImportBatchSummary | undefined>;
  approveBatch(input: {
    institutionId: string;
    batchId: string;
    actorUserId: string;
    now: Date;
    resolutions?: Array<{ rowId: string; decision: 'skip' | 'create' }>;
  }): Promise<'approved' | 'not_found' | 'invalid_state' | 'unresolved_duplicates'>;
  commitBatch(input: {
    institutionId: string;
    batchId: string;
    actorUserId: string;
    now: Date;
  }): Promise<
    | { ok: true; committedRows: number; alreadyCommitted?: boolean }
    | { ok: false; reason: 'not_found' | 'not_approved' }
  >;
  getReconciliationReport?(
    institutionId: string,
    batchId: string,
  ): Promise<ImportReconciliationReport | undefined>;
}
