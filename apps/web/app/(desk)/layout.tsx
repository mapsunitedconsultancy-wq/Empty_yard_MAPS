'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { useDepotSession } from '@/components/providers';
import { PageSkeleton } from '@/components/ui/enterprise-states';

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { configured, loading, userEmail, memberships } = useDepotSession();

  useEffect(() => {
    if (configured && !loading && !userEmail) {
      router.replace('/login');
    } else if (configured && !loading && userEmail && memberships.length === 0) {
      router.replace('/register');
    }
  }, [configured, loading, userEmail, memberships.length, router]);

  if (configured && loading) {
    return (
      <div className="min-h-screen bg-[#F4EFE6] p-6 dark:bg-[#0B1320]">
        <PageSkeleton title="workspace" />
      </div>
    );
  }

  return <AppShell>{children}</AppShell>;
}
