'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from '@/components/Providers';
import { waktu } from '@/lib/format';
import { Database, Search, Plus, Edit3, Trash2, RotateCcw, History, Upload, RefreshCw, GitMerge, MapPin } from 'lucide-react';

export default function DataIndukPage() {
  const { toast } = useApp();
  const [tab, setTab] = useState('crud');
  const [busy, setBusy] = useState(false);

  // Fitur 30, 31, 32: CRUD + Paginasi + Hapus Lembut + Versi
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [listData, setListData] = useState({ items: [], total: 0, page: 1, total_pages: 1 });
  const [refTypes, setRefTypes] = useState([]);
  const [form, setForm] = useState({ id: null, name: '', type: 'kos', address: '', city: '', change_note: '' });
  const [versionsFor, setVersionsFor] = useState(null);
  const [versions, setVersions] = useState([]);

  // Fitur 33: Impor CSV
  const [csvText, setCsvText] = useState(
    'import_code,name,type,address,city\nIMP-01,Kos Mawar Biru,kos,Jl. Merdeka No. 10,Bandung\nIMP-02,Kontrakan Melati,kontrakan,Jl. Asia Afrika No. 5,Bandung'
  );
  const [importRes, setImportRes] = useState(null);

  // Fitur 93: Kurs berlaku
  const [rates, setRates] = useState([]);
  const [rateForm, setRateForm] = useState({ from_code: 'USD', to_code: 'IDR', rate: '', valid_from: '', valid_to: '' });
  const [convForm, setConvForm] = useState({ amount: '100', from: 'USD', to: 'IDR', date: new Date().toISOString().slice(0, 10) });
  const [convOut, setConvOut] = useState(null);

  // Fitur 94: Wilayah bertingkat (CTE rekursif)
  const [locTree, setLocTree] = useState([]);
  const [locForm, setLocForm] = useState({ code: '', name: '', level_type: 'kecamatan', parent_id: '' });

  // Fitur 95: Gabung data ganda
  const [duplicates, setDuplicates] = useState([]);
  const [mergeArchives, setMergeArchives] = useState([]);
  const [mergeForm, setMergeForm] = useState({ source_id: '', target_id: '', note: '' });

  const loadList = async (p = page, query = q, incDel = includeDeleted) => {
    try {
      const d = await api(
        `/master/properties?q=${encodeURIComponent(query)}&page=${p}&limit=5&include_deleted=${incDel ? '1' : '0'}`
      );
      setListData(d);
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  const loadAux = async () => {
    try {
      const [rt, rts, loc, dups, arch] = await Promise.all([
        api('/master/ref-types'),
        api('/master/rates'),
        api('/master/locations/tree'),
        api('/master/properties/duplicates'),
        api('/master/properties/merge-archives'),
      ]);
      setRefTypes(rt);
      setRates(rts);
      setLocTree(loc);
      setDuplicates(dups);
      setMergeArchives(arch);
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  useEffect(() => {
    loadAux();
  }, []);

  useEffect(() => {
    loadList(page, q, includeDeleted);
  }, [page, includeDeleted]);

  const submitForm = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (form.id) {
        const d = await api(`/master/properties/${form.id}`, { method: 'PUT', body: form });
        toast(d.message);
      } else {
        const d = await api('/master/properties', { method: 'POST', body: form });
        toast(d.message);
      }
      setForm({ id: null, name: '', type: 'kos', address: '', city: '', change_note: '' });
      await loadList();
      await loadAux();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const softDelete = async (id) => {
    setBusy(true);
    try {
      const d = await api(`/master/properties/${id}`, { method: 'DELETE' });
      toast(d.message);
      await loadList();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const restoreProp = async (id) => {
    setBusy(true);
    try {
      const d = await api(`/master/properties/${id}/restore`, { method: 'POST' });
      toast(d.message);
      await loadList();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const openVersions = async (prop) => {
    setVersionsFor(prop);
    try {
      const v = await api(`/master/properties/${prop.id}/versions`);
      setVersions(v);
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const restoreVersion = async (propId, verNo) => {
    setBusy(true);
    try {
      const d = await api(`/master/properties/${propId}/versions/${verNo}/restore`, { method: 'POST' });
      toast(d.message);
      await loadList();
      await openVersions(versionsFor);
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runImport = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/master/properties/import', { method: 'POST', body: { csv: csvText } });
      setImportRes(d);
      toast(`Impor selesai: ${d.inserted} masuk, ${d.skipped_duplicates} duplikat, ${d.failed} gagal`);
      await loadList();
      await loadAux();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const addRate = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/master/rates', { method: 'POST', body: rateForm });
      toast('Kurs berlaku ditambahkan');
      setRateForm({ from_code: 'USD', to_code: 'IDR', rate: '', valid_from: '', valid_to: '' });
      await loadAux();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runConvert = async (e) => {
    e.preventDefault();
    try {
      const d = await api(
        `/master/rates/convert?amount=${encodeURIComponent(convForm.amount)}&from=${encodeURIComponent(convForm.from)}&to=${encodeURIComponent(convForm.to)}&date=${encodeURIComponent(convForm.date)}`
      );
      setConvOut(d);
    } catch (e2) {
      setConvOut(null);
      toast(e2.message, 'bad');
    }
  };

  const addLocation = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/master/locations', {
        method: 'POST',
        body: { ...locForm, parent_id: locForm.parent_id ? Number(locForm.parent_id) : null },
      });
      toast('Simpul wilayah ditambahkan');
      setLocForm({ code: '', name: '', level_type: 'kecamatan', parent_id: '' });
      await loadAux();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runMerge = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/master/properties/merge', {
        method: 'POST',
        body: { source_id: Number(mergeForm.source_id), target_id: Number(mergeForm.target_id), note: mergeForm.note },
      });
      toast(d.message);
      setMergeForm({ source_id: '', target_id: '', note: '' });
      await loadList();
      await loadAux();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mb">
        <h1>Pengelolaan Data Induk</h1>
        <p className="muted small">CRUD berpaginasi, hapus lembut, riwayat versi, impor massal, kurs berlaku, pohon wilayah, dan penggabungan data ganda</p>
      </div>

      <div className="tabs mb" style={{ flexWrap: 'wrap' }}>
        <button type="button" className={tab === 'crud' ? 'on' : ''} onClick={() => setTab('crud')}>Data Properti</button>
        <button type="button" className={tab === 'import' ? 'on' : ''} onClick={() => setTab('import')}>Impor Massal</button>
        <button type="button" className={tab === 'rates' ? 'on' : ''} onClick={() => setTab('rates')}>Kurs &amp; Konversi</button>
        <button type="button" className={tab === 'locations' ? 'on' : ''} onClick={() => setTab('locations')}>Wilayah Bertingkat</button>
        <button type="button" className={tab === 'merge' ? 'on' : ''} onClick={() => setTab('merge')}>Gabung Data Ganda</button>
      </div>

      {tab === 'crud' && (
        <>
          <form className="card mb" onSubmit={submitForm}>
            <div className="row between mb-sm">
              <div className="row gap-s">
                <Database size={16} className="muted" />
                <h3>{form.id ? `Ubah Properti #${form.id}` : 'Tambah Data Properti'}</h3>
              </div>
              {form.id && (
                <button type="button" className="btn ghost sm" onClick={() => setForm({ id: null, name: '', type: 'kos', address: '', city: '', change_note: '' })}>
                  Batal Ubah
                </button>
              )}
            </div>
            <div className="grid2" style={{ gap: 10 }}>
              <div className="field"><label>Nama Properti</label><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="field">
                <label>Kategori (Tabel Acuan)</label>
                <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {(refTypes.length ? refTypes : [{ code: 'kos', name: 'Kosan' }, { code: 'kontrakan', name: 'Kontrakan' }]).map((t) => (
                    <option key={t.code} value={t.code}>{t.name} ({t.code})</option>
                  ))}
                </select>
              </div>
              <div className="field"><label>Alamat</label><input required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
              <div className="field"><label>Kota</label><input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
            </div>
            {form.id && (
              <div className="field">
                <label>Catatan Perubahan Versi</label>
                <input placeholder="Alasan perubahan data" value={form.change_note} onChange={(e) => setForm({ ...form, change_note: e.target.value })} />
              </div>
            )}
            <button type="submit" className="btn primary sm" disabled={busy}>
              <Plus size={14} />
              <span>{form.id ? 'Simpan Perubahan (Catat Versi Lama)' : 'Tambah Data'}</span>
            </button>
          </form>

          <div className="card mb">
            <div className="row between wrap mb-sm gap-s">
              <form className="row gap-s" onSubmit={(e) => { e.preventDefault(); setPage(1); loadList(1, q, includeDeleted); }}>
                <input placeholder="Cari nama, alamat, atau kota..." value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 220 }} />
                <button type="submit" className="btn sec sm"><Search size={14} /><span>Cari</span></button>
              </form>
              <label className="row gap-s small" style={{ cursor: 'pointer' }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={includeDeleted} onChange={(e) => { setPage(1); setIncludeDeleted(e.target.checked); }} />
                <span>Tampilkan data terhapus lembut</span>
              </label>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>ID</th><th>Nama</th><th>Kategori</th><th>Alamat / Kota</th><th>Status</th><th>Aksi</th></tr>
                </thead>
                <tbody>
                  {listData.items.map((p) => (
                    <tr key={p.id}>
                      <td className="small"><code>#{p.id}</code></td>
                      <td className="small"><b>{p.name}</b><div className="xs muted">{p.version_count} versi lama</div></td>
                      <td className="small">{p.type}</td>
                      <td className="small muted">{p.address}{p.city ? `, ${p.city}` : ''}</td>
                      <td>{p.deleted_at ? <span className="badge bad">Terhapus</span> : <span className="badge ok">Aktif</span>}</td>
                      <td>
                        <div className="row wrap gap-s">
                          {!p.deleted_at ? (
                            <>
                              <button type="button" className="btn sec sm" onClick={() => setForm({ id: p.id, name: p.name, type: p.type, address: p.address, city: p.city || '', change_note: '' })}>
                                <Edit3 size={13} /><span>Ubah</span>
                              </button>
                              <button type="button" className="btn ghost sm" onClick={() => openVersions(p)}>
                                <History size={13} /><span>Versi</span>
                              </button>
                              <button type="button" className="btn danger sm" disabled={busy} onClick={() => softDelete(p.id)}>
                                <Trash2 size={13} /><span>Hapus</span>
                              </button>
                            </>
                          ) : (
                            <button type="button" className="btn primary sm" disabled={busy} onClick={() => restoreProp(p.id)}>
                              <RotateCcw size={13} /><span>Pulihkan</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {listData.items.length === 0 && <div className="empty">Tidak ada data properti ditemukan.</div>}
            </div>

            <div className="row between mt">
              <span className="xs muted">Total {listData.total} data &bull; Halaman {listData.page} dari {listData.total_pages}</span>
              <div className="row gap-s">
                <button type="button" className="btn sec sm" disabled={page <= 1} onClick={() => setPage((x) => Math.max(1, x - 1))}>Sebelumnya</button>
                <button type="button" className="btn sec sm" disabled={page >= listData.total_pages} onClick={() => setPage((x) => x + 1)}>Berikutnya</button>
              </div>
            </div>
          </div>

          {versionsFor && (
            <div className="card">
              <div className="row between mb-sm">
                <h3>Riwayat Versi: {versionsFor.name} (#{versionsFor.id})</h3>
                <button type="button" className="btn ghost sm" onClick={() => setVersionsFor(null)}>Tutup</button>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Versi</th><th>Waktu</th><th>Pengubah</th><th>Nilai Sebelumnya</th><th>Aksi</th></tr>
                  </thead>
                  <tbody>
                    {versions.map((v) => (
                      <tr key={v.id}>
                        <td className="small"><b>v{v.version_no}</b></td>
                        <td className="small muted">{waktu(v.changed_at)}</td>
                        <td className="small">{v.changed_by_name || '-'}</td>
                        <td className="xs muted">
                          <b>{v.snapshot_json?.name}</b> ({v.snapshot_json?.type}) &mdash; {v.snapshot_json?.address}
                        </td>
                        <td>
                          <button type="button" className="btn primary sm" disabled={busy} onClick={() => restoreVersion(versionsFor.id, v.version_no)}>
                            <RotateCcw size={13} /><span>Pulihkan</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {versions.length === 0 && <div className="empty">Belum ada versi lama untuk properti ini.</div>}
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'import' && (
        <div className="card">
          <div className="row gap-s mb-sm"><Upload size={16} className="muted" /><h3>Impor Massal Properti (CSV)</h3></div>
          <p className="xs muted mb-sm">Format header: <code>import_code,name,type,address,city</code>. Baris salah dilaporkan tanpa menggagalkan baris benar, dan impor ulang tidak menggandakan data.</p>
          <form onSubmit={runImport}>
            <div className="field">
              <textarea rows={6} value={csvText} onChange={(e) => setCsvText(e.target.value)} />
            </div>
            <button type="submit" className="btn primary sm" disabled={busy}>Jalankan Impor</button>
          </form>
          {importRes && (
            <div className="mt">
              <div className="row gap-s wrap mb-sm">
                <span className="badge ok">Masuk: {importRes.inserted}</span>
                <span className="badge warn">Duplikat Dilewati: {importRes.skipped_duplicates}</span>
                <span className="badge bad">Gagal: {importRes.failed}</span>
              </div>
              {importRes.errors?.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Baris</th><th>Alasan Kesalahan</th></tr></thead>
                    <tbody>
                      {importRes.errors.map((er, idx) => (
                        <tr key={idx}><td className="small">Baris {er.row}</td><td className="small">{er.reason}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'rates' && (
        <>
          <form className="card mb" onSubmit={runConvert}>
            <div className="row gap-s mb-sm"><RefreshCw size={16} className="muted" /><h3>Uji Konversi Berdasarkan Tanggal Transaksi</h3></div>
            <div className="grid3" style={{ gap: 10 }}>
              <div className="field"><label>Nominal</label><input type="number" step="any" value={convForm.amount} onChange={(e) => setConvForm({ ...convForm, amount: e.target.value })} /></div>
              <div className="field"><label>Dari / Ke</label>
                <div className="row gap-s">
                  <input value={convForm.from} onChange={(e) => setConvForm({ ...convForm, from: e.target.value })} placeholder="USD" />
                  <input value={convForm.to} onChange={(e) => setConvForm({ ...convForm, to: e.target.value })} placeholder="IDR" />
                </div>
              </div>
              <div className="field"><label>Tanggal Transaksi</label><input type="date" value={convForm.date} onChange={(e) => setConvForm({ ...convForm, date: e.target.value })} /></div>
            </div>
            <button type="submit" className="btn primary sm">Hitung Konversi</button>
            {convOut && (
              <p className="mt-sm small">
                Hasil pada <b>{convOut.date}</b>: {convOut.amount} {convOut.from} = <b>{convOut.converted.toLocaleString('id-ID')} {convOut.to}</b> (kurs {convOut.rate}, berlaku {convOut.valid_from} s.d. {convOut.valid_to || 'sekarang'})
              </p>
            )}
          </form>

          <form className="card mb" onSubmit={addRate}>
            <h3 className="mb-sm">Tambah Kurs / Faktor Konversi Baru</h3>
            <div className="grid3" style={{ gap: 10 }}>
              <div className="field"><label>Dari</label><input required value={rateForm.from_code} onChange={(e) => setRateForm({ ...rateForm, from_code: e.target.value })} /></div>
              <div className="field"><label>Ke</label><input required value={rateForm.to_code} onChange={(e) => setRateForm({ ...rateForm, to_code: e.target.value })} /></div>
              <div className="field"><label>Nilai Kurs</label><input required type="number" step="any" value={rateForm.rate} onChange={(e) => setRateForm({ ...rateForm, rate: e.target.value })} /></div>
              <div className="field"><label>Berlaku Dari</label><input required type="date" value={rateForm.valid_from} onChange={(e) => setRateForm({ ...rateForm, valid_from: e.target.value })} /></div>
              <div className="field"><label>Berlaku Sampai (Opsional)</label><input type="date" value={rateForm.valid_to} onChange={(e) => setRateForm({ ...rateForm, valid_to: e.target.value })} /></div>
            </div>
            <button type="submit" className="btn sec sm" disabled={busy}>Simpan Kurs</button>
          </form>

          <div className="card">
            <h3 className="mb-sm">Daftar Kurs Berlaku</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Pasangan</th><th>Nilai</th><th>Berlaku Dari</th><th>Berlaku Sampai</th></tr></thead>
                <tbody>
                  {rates.map((r) => (
                    <tr key={r.id}>
                      <td className="small"><b>{r.from_code} &rarr; {r.to_code}</b></td>
                      <td className="small">{r.rate}</td>
                      <td className="small muted">{r.valid_from}</td>
                      <td className="small muted">{r.valid_to || 'Seterusnya'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'locations' && (
        <>
          <form className="card mb" onSubmit={addLocation}>
            <div className="row gap-s mb-sm"><MapPin size={16} className="muted" /><h3>Tambah Simpul Wilayah</h3></div>
            <div className="grid2" style={{ gap: 10 }}>
              <div className="field"><label>Kode</label><input required placeholder="kel-ciganitri" value={locForm.code} onChange={(e) => setLocForm({ ...locForm, code: e.target.value })} /></div>
              <div className="field"><label>Nama Wilayah</label><input required placeholder="Ciganitri" value={locForm.name} onChange={(e) => setLocForm({ ...locForm, name: e.target.value })} /></div>
              <div className="field"><label>Tingkat</label><input value={locForm.level_type} onChange={(e) => setLocForm({ ...locForm, level_type: e.target.value })} /></div>
              <div className="field">
                <label>Induk Wilayah</label>
                <select value={locForm.parent_id} onChange={(e) => setLocForm({ ...locForm, parent_id: e.target.value })}>
                  <option value="">Akar (Tanpa Induk)</option>
                  {locTree.map((l) => <option key={l.id} value={l.id}>{l.full_path}</option>)}
                </select>
              </div>
            </div>
            <button type="submit" className="btn primary sm" disabled={busy}>Tambah Wilayah</button>
          </form>

          <div className="card">
            <h3 className="mb-sm">Pohon Wilayah (Kueri Rekursif CTE)</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Kedalaman</th><th>Jalur Lengkap</th><th>Tingkat</th><th>Kode</th></tr></thead>
                <tbody>
                  {locTree.map((l) => (
                    <tr key={l.id}>
                      <td className="small">Level {l.depth}</td>
                      <td className="small" style={{ paddingLeft: 12 + l.depth * 18 }}><b>{l.full_path}</b></td>
                      <td className="small muted">{l.level_type}</td>
                      <td className="small"><code>{l.code}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'merge' && (
        <>
          <form className="card mb" onSubmit={runMerge}>
            <div className="row gap-s mb-sm"><GitMerge size={16} className="muted" /><h3>Gabungkan Data Properti Ganda</h3></div>
            <div className="grid3" style={{ gap: 10 }}>
              <div className="field"><label>ID Sumber (Akan Diarsipkan)</label><input required type="number" value={mergeForm.source_id} onChange={(e) => setMergeForm({ ...mergeForm, source_id: e.target.value })} /></div>
              <div className="field"><label>ID Tujuan (Dipertahankan)</label><input required type="number" value={mergeForm.target_id} onChange={(e) => setMergeForm({ ...mergeForm, target_id: e.target.value })} /></div>
              <div className="field"><label>Catatan</label><input value={mergeForm.note} onChange={(e) => setMergeForm({ ...mergeForm, note: e.target.value })} placeholder="Alasan penggabungan" /></div>
            </div>
            <button type="submit" className="btn primary sm" disabled={busy}>Gabungkan &amp; Pindahkan Semua Relasi</button>
          </form>

          {duplicates.length > 0 && (
            <div className="card mb">
              <h3 className="mb-sm">Kandidat Data Ganda Terdeteksi</h3>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Properti A</th><th>Properti B</th><th>Aksi</th></tr></thead>
                  <tbody>
                    {duplicates.map((d, i) => (
                      <tr key={i}>
                        <td className="small"><b>#{d.id_a} {d.name_a}</b><div className="xs muted">{d.address_a}</div></td>
                        <td className="small"><b>#{d.id_b} {d.name_b}</b><div className="xs muted">{d.address_b}</div></td>
                        <td>
                          <button type="button" className="btn sec sm" onClick={() => setMergeForm({ source_id: String(d.id_b), target_id: String(d.id_a), note: 'Duplikat terdeteksi' })}>
                            Pilih Gabung
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="card">
            <h3 className="mb-sm">Arsip Data Hasil Penggabungan</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Waktu</th><th>Sumber &rarr; Tujuan</th><th>Data Lama</th><th>Relasi Dipindahkan</th></tr></thead>
                <tbody>
                  {mergeArchives.map((a) => (
                    <tr key={a.id}>
                      <td className="small muted">{waktu(a.merged_at)}</td>
                      <td className="small"><code>#{a.source_id} &rarr; #{a.target_id}</code></td>
                      <td className="small"><b>{a.source_snapshot?.name}</b></td>
                      <td className="xs muted">{JSON.stringify(a.moved_counts)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {mergeArchives.length === 0 && <div className="empty">Belum ada arsip penggabungan data ganda.</div>}
            </div>
          </div>
        </>
      )}
    </>
  );
}
