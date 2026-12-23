export function isValidAcademicYearRange(startsOn: string, endsOn: string): boolean {
  if (!/^\d{4}-04-01$/.test(startsOn)) return false;
  if (!/^\d{4}-03-31$/.test(endsOn)) return false;
  const startYear = Number(startsOn.slice(0, 4));
  const endYear = Number(endsOn.slice(0, 4));
  return Number.isInteger(startYear) && endYear === startYear + 1;
}
