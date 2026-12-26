export interface FeeCategorySummary {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

export interface PaymentMethodSummary {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

export interface StudentFeePaymentItem {
  id: string;
  feeRecordId: string;
  paymentMethodId: string;
  paymentMethodName: string | null;
  amountPaise: number;
  currency: string;
  paidOn: string;
  recordedAt: Date;
}

export interface StudentFeeRecordItem {
  id: string;
  studentId: string;
  academicSessionId: string;
  feeCategoryId: string;
  title: string;
  amountPaise: number;
  paidAmountPaise: number;
  remainingBalancePaise: number;
  currency: string;
  dueDate: string | null;
  status: string;
  payments: StudentFeePaymentItem[];
}

export interface RecordManualPaymentResult {
  paymentId: string;
  newStatus: string;
  paidAmountPaise: number;
  remainingBalancePaise: number;
  idempotentReplay?: boolean;
}

export interface CollectionSummaryResult {
  totalChargedPaise: number;
  totalCollectedPaise: number;
  outstandingPaise: number;
}

export interface FeesRepository {
  listCategories(institutionId: string): Promise<FeeCategorySummary[]>;
  createCategory(input: {
    institutionId: string;
    actorUserId: string;
    code: string;
    name: string;
  }): Promise<FeeCategorySummary>;
  listPaymentMethods(institutionId: string): Promise<PaymentMethodSummary[]>;
  createPaymentMethod(input: {
    institutionId: string;
    actorUserId: string;
    code: string;
    name: string;
  }): Promise<PaymentMethodSummary>;
  createCharge(input: {
    institutionId: string;
    actorUserId: string;
    studentId: string;
    academicSessionId: string;
    feeCategoryId: string;
    title: string;
    amountPaise: number;
    dueDate?: string;
  }): Promise<StudentFeeRecordItem>;
  recordManualPayment(input: {
    institutionId: string;
    actorUserId: string;
    feeRecordId: string;
    studentId?: string;
    academicSessionId?: string;
    paymentMethodId: string;
    amountPaise: number;
    paidOn: string;
    idempotencyKey: string;
    externalReference?: string;
    notes?: string;
  }): Promise<RecordManualPaymentResult>;
  getStudentFees(institutionId: string, studentId: string): Promise<StudentFeeRecordItem[]>;
  listSelectableStudents?(
    institutionId: string,
  ): Promise<Array<{ id: string; fullName: string; admissionNumber: string | null }>>;
  getCollectionSummary(
    institutionId: string,
    academicSessionId?: string,
  ): Promise<CollectionSummaryResult>;
}
