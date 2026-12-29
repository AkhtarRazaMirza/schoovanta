export interface SchoolOwnerActivityItem {
  id: string;
  action: string;
  resourceType: string;
  actorName: string | null;
  createdAt: Date;
}

export interface SchoolOwnerDashboardSummary {
  academicSession: { id: string; name: string; startsOn: string; endsOn: string } | null;
  students: { total: number };
  staff: { active: number };
  academics: { classes: number };
  attendance: {
    roster: number;
    present: number;
    absent: number;
    leave: number;
    excused: number;
    unmarked: number;
    registers: { total: number; submitted: number; draft: number; reopened: number };
  };
  fees: {
    totalChargedPaise: number;
    totalCollectedPaise: number;
    outstandingPaise: number;
  } | null;
  recentActivity: SchoolOwnerActivityItem[];
}

export interface SchoolOwnerDashboardRepository {
  getSummary(input: { institutionId: string; today: string }): Promise<SchoolOwnerDashboardSummary>;
}
