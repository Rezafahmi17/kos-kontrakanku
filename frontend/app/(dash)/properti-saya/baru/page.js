'use client';
import Link from 'next/link';
import PropertyForm from '@/components/PropertyForm';
import { ArrowLeft } from 'lucide-react';

export default function Baru() {
  return (
    <>
      <Link href="/properti-saya" className="row gap-s muted small mb">
        <ArrowLeft size={16} />
        <span>Kembali ke daftar properti</span>
      </Link>
      <div className="mb">
        <h1>Tambah Properti Baru</h1>
        <p className="muted small">Lengkapi data hunian, koordinat Google Maps, fasilitas, dan foto untuk dipublikasikan</p>
      </div>
      <PropertyForm />
    </>
  );
}
