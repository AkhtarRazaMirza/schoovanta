import type { ReactNode } from 'react';
import { StudentLifecycleActions } from './student-lifecycle-actions';

export default async function StudentProfileLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ studentId: string }>;
}) {
  const { studentId } = await params;

  return (
    <>
      {children}
      <StudentLifecycleActions studentId={studentId} />
    </>
  );
}
