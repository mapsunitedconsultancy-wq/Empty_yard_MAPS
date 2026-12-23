'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { useDepotSession } from '@/components/providers';
import { PageSkeleton } from '@/components/ui/enterprise-states';

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { configured, loading, userEmail } = useDepotSession();

  useEffect(() => {
    if (configured && !loading && !userEmail) {
      router.replace('/login');
    }
  }, [configured, loading, userEmail, router]);

  if (configured && loading) {
    return (
      <div className="min-h-screen bg-[#F4EFE6] p-6 dark:bg-[#0B1320]">
        <PageSkeleton title="workspace" />
      </div>
    );
  }

  return <AppShell>{children}</AppShell>;
}
