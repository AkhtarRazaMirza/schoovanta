export interface ImportBatchRowInput {
  admissionNo: string;
  fullName: string;
  dateOfBirth?: string;
  gender?: 'male' | 'female' | 'other' | 'prefer_not_to_say';
  classOfferingId?: string;
}

export interface ImportBatchSummary {
  id: string;
  status: string;
  totalRows: number;
  validRows: number;
  errorRows: number;
  duplicateRows: number;
  validationSummary: Record<string, unknown>;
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
  }): Promise<'approved' | 'not_found' | 'invalid_state'>;
  commitBatch(input: {
    institutionId: string;
    batchId: string;
    actorUserId: string;
    now: Date;
  }): Promise<
    { ok: true; committedRows: number } | { ok: false; reason: 'not_found' | 'not_approved' }
  >;
}
