'use client';
import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useApp } from '@/components/Providers';

export default function Lapor() {
  const routeParams = useParams();
  const id = routeParams?.id;
  const router = useRouter();
  const { user } = useApp();

  useEffect(() => {
    if (!user) {
      router.replace('/login');
    } else {
      router.replace(id ? `/pengaduan?property=${id}` : '/pengaduan');
    }
  }, [id, user, router]);

  return null;
}
