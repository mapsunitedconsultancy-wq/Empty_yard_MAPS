'use client';

import React, { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { useDepotSession } from '@/components/providers';
import { PageSkeleton } from '@/components/ui/enterprise-states';
import { isPathAllowedForRole } from '@/lib/domain/roles';

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { configured, loading, userEmail, memberships, activeMembership } = useDepotSession();

  useEffect(() => {
    if (configured && !loading && !userEmail) {
      router.replace('/login');
    } else if (configured && !loading && userEmail && memberships.length === 0) {
      router.replace('/register');
    } else if (
      configured &&
      !loading &&
      userEmail &&
      memberships.length > 0 &&
      !isPathAllowedForRole(activeMembership?.role, pathname)
    ) {
      router.replace('/surveyor');
    }
  }, [configured, loading, userEmail, memberships.length, activeMembership?.role, pathname, router]);

  if (configured && loading) {
    return (
      <div className="min-h-screen bg-[#F4EFE6] p-6 dark:bg-[#0B1320]">
        <PageSkeleton title="workspace" />
      </div>
    );
  }

  return <AppShell>{children}</AppShell>;
}
