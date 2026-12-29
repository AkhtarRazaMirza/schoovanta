export interface AdministratorDashboardSummary {
  generatedAt: string;
  academicSession: { id: string; name: string; startsOn: string; endsOn: string } | null;
  students: { total: number } | null;
  staff: { active: number } | null;
  academics: { classes: number; sections: number | null } | null;
  attendance: {
    roster: number;
    present: number;
    absent: number;
    leave: number;
    excused: number;
    unmarked: number;
    registers: { total: number; submitted: number; draft: number; reopened: number };
  } | null;
  fees: { activePlans: number; access: 'plan_only' | 'limited_ledger' } | null;
  recentActivity: Array<{
    id: string;
    action: string;
    resourceType: string;
    actorName: string | null;
    createdAt: Date;
  }> | null;
}

export interface AdministratorDashboardRepository {
  getSummary(input: {
    institutionId: string;
    today: string;
    permissions: string[];
  }): Promise<AdministratorDashboardSummary>;
}
