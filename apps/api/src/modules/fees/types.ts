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

export interface StudentFeeRecordItem {
  id: string;
  studentId: string;
  feeCategoryId: string;
  title: string;
  amountPaise: number;
  paidAmountPaise: number;
  dueDate: string | null;
  status: string;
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
    studentId: string;
    academicSessionId: string;
    paymentMethodId: string;
    amountPaise: number;
    paidOn: string;
    idempotencyKey: string;
    externalReference?: string;
    notes?: string;
  }): Promise<{ paymentId: string; newStatus: string; paidAmountPaise: number }>;
  getStudentFees(institutionId: string, studentId: string): Promise<StudentFeeRecordItem[]>;
  getCollectionSummary(
    institutionId: string,
    academicSessionId?: string,
  ): Promise<{ totalChargedPaise: number; totalCollectedPaise: number; outstandingPaise: number }>;
}
