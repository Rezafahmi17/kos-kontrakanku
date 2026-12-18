'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from '@/components/Providers';
import { Shield, Plus, Save, Users, KeyRound, Clock, CheckCircle2, FileCheck2, ClipboardCheck } from 'lucide-react';
import { waktu } from '@/lib/format';

export default function AdminAksesPage() {
  const { user: me, toast } = useApp();
  const [tab, setTab] = useState('roles');
  const [roles, setRoles] = useState([]);
  const [perms, setPerms] = useState([]);
  const [users, setUsers] = useState([]);
  const [matrixData, setMatrixData] = useState({ roles: [], permissions: [], matrix: [] });
  const [grantLogs, setGrantLogs] = useState([]);
  const [accessReqs, setAccessReqs] = useState([]);
  const [reviewData, setReviewData] = useState({ users: [], reviews: [] });
  const [docs, setDocs] = useState([]);
  const [busy, setBusy] = useState(false);

  const [newRole, setNewRole] = useState({ code: '', name: '', description: '', parent_role_id: '' });
  const [newPerm, setNewPerm] = useState({ code: '', name: '', description: '' });
  const [tempForm, setTempForm] = useState({ user_id: '', role_id: '', expires_at: '', note: '' });
  const [reqForm, setReqForm] = useState({ target_user_id: '', role_id: '', change_type: 'grant', reason: '' });
  const [docForm, setDocForm] = useState({ title: '', doc_type: 'kontrak_sewa', amount: '' });
  const [rolePermDraft, setRolePermDraft] = useState({});
  const [userRoleDraft, setUserRoleDraft] = useState({});

  const loadAll = async () => {
    try {
      const [r, p, u, m, gl, ar, rv, dc] = await Promise.all([
        api('/admin/rbac/roles'),
        api('/admin/rbac/permissions'),
        api('/admin/rbac/users'),
        api('/admin/rbac/matrix'),
        api('/admin/rbac/grant-logs'),
        api('/admin/rbac/access-requests'),
        api('/admin/rbac/access-reviews'),
        api('/documents'),
      ]);
      setRoles(r);
      setPerms(p);
      setUsers(u);
      setMatrixData(m);
      setGrantLogs(gl);
      setAccessReqs(ar);
      setReviewData(rv);
      setDocs(dc);
      const rDraft = {};
      r.forEach((x) => { rDraft[x.id] = (x.permissions || []).map((ip) => ip.id); });
      setRolePermDraft(rDraft);
      const uDraft = {};
      u.forEach((x) => { uDraft[x.id] = (x.roles || []).map((ir) => ir.id); });
      setUserRoleDraft(uDraft);
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const createRole = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/admin/rbac/roles', {
        method: 'POST',
        body: { ...newRole, parent_role_id: newRole.parent_role_id ? Number(newRole.parent_role_id) : null },
      });
      toast('Peran baru ditambahkan');
      setNewRole({ code: '', name: '', description: '', parent_role_id: '' });
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const updateParentRole = async (roleId, parentRoleId) => {
    setBusy(true);
    try {
      const d = await api(`/admin/rbac/roles/${roleId}/parent`, {
        method: 'PUT',
        body: { parent_role_id: parentRoleId ? Number(parentRoleId) : null },
      });
      toast(d.message);
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const createPerm = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/admin/rbac/permissions', { method: 'POST', body: newPerm });
      toast('Izin baru ditambahkan');
      setNewPerm({ code: '', name: '', description: '' });
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const toggleRolePerm = (roleId, permId) => {
    setRolePermDraft((prev) => {
      const cur = prev[roleId] || [];
      return {
        ...prev,
        [roleId]: cur.includes(permId) ? cur.filter((x) => x !== permId) : [...cur, permId],
      };
    });
  };

  const saveRolePerms = async (roleId) => {
    setBusy(true);
    try {
      const d = await api(`/admin/rbac/roles/${roleId}/permissions`, {
        method: 'PUT',
        body: { permission_ids: rolePermDraft[roleId] || [] },
      });
      toast(d.message);
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const toggleUserRole = (userId, roleId) => {
    setUserRoleDraft((prev) => {
      const cur = prev[userId] || [];
      return {
        ...prev,
        [userId]: cur.includes(roleId) ? cur.filter((x) => x !== roleId) : [...cur, roleId],
      };
    });
  };

  const saveUserRoles = async (userId) => {
    setBusy(true);
    try {
      const d = await api(`/admin/rbac/users/${userId}/roles`, {
        method: 'PUT',
        body: { role_ids: userRoleDraft[userId] || [] },
      });
      toast(d.message);
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const grantTempRole = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api(`/admin/rbac/users/${tempForm.user_id}/temporary-role`, {
        method: 'POST',
        body: { role_id: Number(tempForm.role_id), expires_at: tempForm.expires_at, note: tempForm.note },
      });
      toast(d.message);
      setTempForm({ user_id: '', role_id: '', expires_at: '', note: '' });
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const createAccessReq = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/admin/rbac/access-requests', {
        method: 'POST',
        body: {
          target_user_id: Number(reqForm.target_user_id),
          role_id: Number(reqForm.role_id),
          change_type: reqForm.change_type,
          reason: reqForm.reason,
        },
      });
      toast(d.message);
      setReqForm({ target_user_id: '', role_id: '', change_type: 'grant', reason: '' });
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const decideAccessReq = async (id, decision) => {
    setBusy(true);
    try {
      const d = await api(`/admin/rbac/access-requests/${id}/decide`, {
        method: 'PUT',
        body: { decision, note: decision === 'approved' ? 'Disetujui pemeriksa kedua' : 'Ditolak pemeriksa kedua' },
      });
      toast(d.message);
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const submitReview = async (targetUserId, decision, revokedRoleId = null) => {
    const note = window.prompt(decision === 'keep' ? 'Catatan pertahankan hak:' : 'Alasan pencabutan peran:');
    if (!note) return;
    setBusy(true);
    try {
      const d = await api('/admin/rbac/access-reviews', {
        method: 'POST',
        body: { target_user_id: targetUserId, decision, revoked_role_id: revokedRoleId, note },
      });
      toast(d.message);
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const createDoc = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/documents', {
        method: 'POST',
        body: { title: docForm.title, doc_type: docForm.doc_type, amount: Number(docForm.amount || 0) },
      });
      toast('Dokumen penting dibuat (menunggu persetujuan pihak lain)');
      setDocForm({ title: '', doc_type: 'kontrak_sewa', amount: '' });
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const approveDoc = async (id, decision) => {
    setBusy(true);
    try {
      const d = await api(`/documents/${id}/approve`, { method: 'PUT', body: { decision } });
      toast(d.message);
      await loadAll();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mb">
        <h1>Peran &amp; Hak Akses (RBAC)</h1>
        <p className="muted small">Kelola peran, daftar izin, dan penetapan multi-peran pengguna langsung dari basis data</p>
      </div>

      <div className="tabs mb" style={{ flexWrap: 'wrap' }}>
        <button type="button" className={tab === 'roles' ? 'on' : ''} onClick={() => setTab('roles')}>Peran &amp; Hierarki</button>
        <button type="button" className={tab === 'perms' ? 'on' : ''} onClick={() => setTab('perms')}>Izin ({perms.length})</button>
        <button type="button" className={tab === 'users' ? 'on' : ''} onClick={() => setTab('users')}>Penetapan</button>
        <button type="button" className={tab === 'matrix' ? 'on' : ''} onClick={() => setTab('matrix')}>Matriks</button>
        <button type="button" className={tab === 'temp' ? 'on' : ''} onClick={() => setTab('temp')}>Hak Sementara</button>
        <button type="button" className={tab === 'approvals' ? 'on' : ''} onClick={() => setTab('approvals')}>Persetujuan Hak</button>
        <button type="button" className={tab === 'reviews' ? 'on' : ''} onClick={() => setTab('reviews')}>Tinjauan Berkala</button>
        <button type="button" className={tab === 'docs' ? 'on' : ''} onClick={() => setTab('docs')}>Dokumen Penting</button>
      </div>

      {tab === 'roles' && (
        <>
          <form className="card mb" onSubmit={createRole}>
            <div className="row gap-s mb-sm">
              <Shield size={16} className="muted" />
              <h3>Tambah Peran Baru</h3>
            </div>
            <div className="grid3" style={{ alignItems: 'end', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Kode Peran</label>
                <input required placeholder="operator" value={newRole.code} onChange={(e) => setNewRole({ ...newRole, code: e.target.value })} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Nama Peran</label>
                <input required placeholder="Operator Hunian" value={newRole.name} onChange={(e) => setNewRole({ ...newRole, name: e.target.value })} />
              </div>
              <button type="submit" className="btn primary" disabled={busy}>
                <Plus size={15} />
                <span>Tambah Peran</span>
              </button>
            </div>
          </form>

          {roles.map((r) => (
            <div className="card mb" key={r.id}>
              <div className="row between wrap mb-sm">
                <div>
                  <h3>{r.name} <code className="xs">{r.code}</code></h3>
                  {r.description && <p className="muted xs">{r.description}</p>}
                  {(r.effective_permissions || []).some((ep) => ep.inherited) && (
                    <p className="xs muted mt-sm">
                      Izin warisan dari peran anak:{' '}
                      <b>{(r.effective_permissions || []).filter((ep) => ep.inherited).map((ep) => ep.code).join(', ')}</b>
                    </p>
                  )}
                </div>
                <div className="row gap-s wrap">
                  <select
                    aria-label="Peran Induk"
                    value={r.parent_role_id || ''}
                    disabled={busy}
                    onChange={(e) => updateParentRole(r.id, e.target.value)}
                    style={{ width: 'auto', minWidth: 165 }}
                  >
                    <option value="">Tanpa Peran Induk</option>
                    {roles.filter((x) => x.id !== r.id).map((x) => (
                      <option key={x.id} value={x.id}>Anak dari: {x.name}</option>
                    ))}
                  </select>
                  <button type="button" className="btn primary sm" disabled={busy} onClick={() => saveRolePerms(r.id)}>
                    <Save size={14} />
                    <span>Simpan Izin</span>
                  </button>
                </div>
              </div>
              <div className="grid3" style={{ gap: 8 }}>
                {perms.map((p) => (
                  <label key={p.id} className="row gap-s small" style={{ cursor: 'pointer', padding: '6px 8px', border: '1px solid var(--border)', borderRadius: 8 }}>
                    <input
                      type="checkbox"
                      style={{ width: 'auto' }}
                      checked={(rolePermDraft[r.id] || []).includes(p.id)}
                      onChange={() => toggleRolePerm(r.id, p.id)}
                    />
                    <span><b>{p.name}</b> <span className="xs muted">({p.code})</span></span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </>
      )}

      {tab === 'perms' && (
        <>
          <form className="card mb" onSubmit={createPerm}>
            <div className="row gap-s mb-sm">
              <KeyRound size={16} className="muted" />
              <h3>Tambah Izin Baru</h3>
            </div>
            <div className="grid3" style={{ alignItems: 'end', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Kode Izin</label>
                <input required placeholder="reports.export" value={newPerm.code} onChange={(e) => setNewPerm({ ...newPerm, code: e.target.value })} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Nama Izin</label>
                <input required placeholder="Ekspor Laporan" value={newPerm.name} onChange={(e) => setNewPerm({ ...newPerm, name: e.target.value })} />
              </div>
              <button type="submit" className="btn primary" disabled={busy}>
                <Plus size={15} />
                <span>Tambah Izin</span>
              </button>
            </div>
          </form>

          <div className="card">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Kode</th>
                    <th>Nama Izin</th>
                    <th>Deskripsi</th>
                  </tr>
                </thead>
                <tbody>
                  {perms.map((p) => (
                    <tr key={p.id}>
                      <td className="small"><code>{p.code}</code></td>
                      <td className="small"><b>{p.name}</b></td>
                      <td className="small muted">{p.description || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'users' && (
        <div className="card">
          <div className="row gap-s mb">
            <Users size={18} className="muted" />
            <h3>Penetapan Peran per Pengguna</h3>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Pengguna</th>
                  <th>Peran Ditetapkan</th>
                  <th>Gabungan Izin Aktif</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="small">
                      <b>{u.name}</b>
                      <div className="xs muted">{u.email}</div>
                    </td>
                    <td>
                      <div className="row wrap gap-s">
                        {roles.map((r) => (
                          <label key={r.id} className="row gap-s xs" style={{ cursor: 'pointer', padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 6 }}>
                            <input
                              type="checkbox"
                              style={{ width: 'auto' }}
                              checked={(userRoleDraft[u.id] || []).includes(r.id)}
                              onChange={() => toggleUserRole(u.id, r.id)}
                            />
                            <span>{r.name}</span>
                          </label>
                        ))}
                      </div>
                    </td>
                    <td className="xs muted">{(u.permissions || []).join(', ') || '-'}</td>
                    <td>
                      <button type="button" className="btn primary sm" disabled={busy} onClick={() => saveUserRoles(u.id)}>
                        <Save size={13} />
                        <span>Simpan</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {tab === 'matrix' && (
        <div className="card">
          <div className="mb">
            <h3>Matriks Hak Akses (Peran &times; Izin)</h3>
            <p className="muted xs">Menampilkan izin langsung, warisan dari peran anak, dan ditolak</p>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Izin</th>
                  {(matrixData.matrix || []).map((col) => (
                    <th key={col.role.id}>{col.role.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(matrixData.permissions || []).map((p) => (
                  <tr key={p.id}>
                    <td className="small">
                      <b>{p.name}</b>
                      <div className="xs muted"><code>{p.code}</code></div>
                    </td>
                    {(matrixData.matrix || []).map((col) => {
                      const st = col.cells?.[p.code];
                      return (
                        <td key={col.role.id} className="small">
                          {st === 'direct' ? (
                            <span className="badge ok">Izinkan</span>
                          ) : st === 'inherited' ? (
                            <span className="badge warn">Warisan</span>
                          ) : (
                            <span className="muted">Ditolak</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'temp' && (
        <>
          <form className="card mb" onSubmit={grantTempRole}>
            <div className="row gap-s mb-sm">
              <Clock size={16} className="muted" />
              <h3>Berikan Hak Peran Sementara</h3>
            </div>
            <div className="grid2" style={{ gap: 10 }}>
              <div className="field">
                <label>Pengguna</label>
                <select required value={tempForm.user_id} onChange={(e) => setTempForm({ ...tempForm, user_id: e.target.value })}>
                  <option value="">Pilih pengguna...</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
                </select>
              </div>
              <div className="field">
                <label>Peran Sementara</label>
                <select required value={tempForm.role_id} onChange={(e) => setTempForm({ ...tempForm, role_id: e.target.value })}>
                  <option value="">Pilih peran...</option>
                  {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Berlaku Sampai</label>
                <input type="datetime-local" required value={tempForm.expires_at} onChange={(e) => setTempForm({ ...tempForm, expires_at: e.target.value })} />
              </div>
              <div className="field">
                <label>Catatan</label>
                <input placeholder="Alasan pemberian sementara" value={tempForm.note} onChange={(e) => setTempForm({ ...tempForm, note: e.target.value })} />
              </div>
            </div>
            <button type="submit" className="btn primary sm" disabled={busy}>Berikan Hak Sementara</button>
          </form>

          <div className="card">
            <h3 className="mb-sm">Riwayat Pemberian, Pencabutan &amp; Kedaluwarsa</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Waktu</th><th>Pengguna</th><th>Peran</th><th>Aksi</th><th>Berakhir</th><th>Catatan</th></tr>
                </thead>
                <tbody>
                  {grantLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="small muted">{waktu(l.created_at)}</td>
                      <td className="small"><b>{l.target_name}</b></td>
                      <td className="small">{l.role_name}</td>
                      <td><span className={`badge ${l.action === 'grant' ? 'ok' : 'warn'}`}>{l.action}</span></td>
                      <td className="small muted">{l.expires_at ? waktu(l.expires_at) : '-'}</td>
                      <td className="small muted">{l.note || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {grantLogs.length === 0 && <div className="empty">Belum ada riwayat hak sementara.</div>}
            </div>
          </div>
        </>
      )}

      {tab === 'approvals' && (
        <>
          <form className="card mb" onSubmit={createAccessReq}>
            <div className="row gap-s mb-sm">
              <CheckCircle2 size={16} className="muted" />
              <h3>Ajukan Perubahan Hak Sensitif (Perlu Persetujuan Admin Kedua)</h3>
            </div>
            <div className="grid2" style={{ gap: 10 }}>
              <div className="field">
                <label>Pengguna Target</label>
                <select required value={reqForm.target_user_id} onChange={(e) => setReqForm({ ...reqForm, target_user_id: e.target.value })}>
                  <option value="">Pilih pengguna...</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
                </select>
              </div>
              <div className="field">
                <label>Peran</label>
                <select required value={reqForm.role_id} onChange={(e) => setReqForm({ ...reqForm, role_id: e.target.value })}>
                  <option value="">Pilih peran...</option>
                  {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Jenis Perubahan</label>
                <select value={reqForm.change_type} onChange={(e) => setReqForm({ ...reqForm, change_type: e.target.value })}>
                  <option value="grant">Berikan Peran</option>
                  <option value="revoke">Cabut Peran</option>
                </select>
              </div>
              <div className="field">
                <label>Alasan Pengajuan</label>
                <input required placeholder="Alasan perubahan hak sensitif" value={reqForm.reason} onChange={(e) => setReqForm({ ...reqForm, reason: e.target.value })} />
              </div>
            </div>
            <button type="submit" className="btn primary sm" disabled={busy}>Kirim Pengajuan</button>
          </form>

          <div className="card">
            <h3 className="mb-sm">Daftar Pengajuan Perubahan Hak</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Target</th><th>Peran / Aksi</th><th>Pengaju</th><th>Penyetuju</th><th>Status</th><th>Aksi</th></tr>
                </thead>
                <tbody>
                  {accessReqs.map((ar) => (
                    <tr key={ar.id}>
                      <td className="small"><b>{ar.target_name}</b><div className="xs muted">{ar.reason}</div></td>
                      <td className="small">{ar.role_name} ({ar.change_type})</td>
                      <td className="small">{ar.requester_name}</td>
                      <td className="small muted">{ar.approver_name || '-'}</td>
                      <td><span className={`badge ${ar.status === 'approved' ? 'ok' : ar.status === 'rejected' ? 'bad' : 'warn'}`}>{ar.status}</span></td>
                      <td>
                        {ar.status === 'pending' && Number(ar.requester_id) !== Number(me?.id) ? (
                          <div className="row gap-s">
                            <button type="button" className="btn primary sm" disabled={busy} onClick={() => decideAccessReq(ar.id, 'approved')}>Setujui</button>
                            <button type="button" className="btn danger sm" disabled={busy} onClick={() => decideAccessReq(ar.id, 'rejected')}>Tolak</button>
                          </div>
                        ) : ar.status === 'pending' ? (
                          <span className="xs muted">Menunggu admin lain</span>
                        ) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {accessReqs.length === 0 && <div className="empty">Belum ada pengajuan perubahan hak.</div>}
            </div>
          </div>
        </>
      )}

      {tab === 'reviews' && (
        <>
          <div className="card mb">
            <div className="row gap-s mb-sm">
              <ClipboardCheck size={16} className="muted" />
              <h3>Tinjauan Hak Akses Berkala</h3>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Pengguna</th><th>Peran Aktif</th><th>Terakhir Masuk</th><th>Keputusan Tinjauan</th></tr>
                </thead>
                <tbody>
                  {(reviewData.users || []).map((u) => (
                    <tr key={u.id}>
                      <td className="small"><b>{u.name}</b><div className="xs muted">{u.email}</div></td>
                      <td className="small">{(u.roles || []).map((r) => r.name).join(', ') || '-'}</td>
                      <td className="small muted">{u.last_login_at ? waktu(u.last_login_at) : 'Belum pernah'}</td>
                      <td>
                        <div className="row wrap gap-s">
                          <button type="button" className="btn sec sm" disabled={busy} onClick={() => submitReview(u.id, 'keep')}>Pertahankan</button>
                          {(u.roles || []).map((r) => (
                            <button key={r.id} type="button" className="btn danger sm" disabled={busy} onClick={() => submitReview(u.id, 'revoke', r.id)}>
                              Cabut {r.name}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h3 className="mb-sm">Catatan Keputusan Tinjauan</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Waktu</th><th>Pengguna</th><th>Peninjau</th><th>Keputusan</th><th>Catatan</th></tr>
                </thead>
                <tbody>
                  {(reviewData.reviews || []).map((rv) => (
                    <tr key={rv.id}>
                      <td className="small muted">{waktu(rv.created_at)}</td>
                      <td className="small"><b>{rv.target_name}</b></td>
                      <td className="small">{rv.reviewer_name}</td>
                      <td><span className={`badge ${rv.decision === 'keep' ? 'ok' : 'bad'}`}>{rv.decision}{rv.revoked_role_name ? ` (${rv.revoked_role_name})` : ''}</span></td>
                      <td className="small muted">{rv.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(reviewData.reviews || []).length === 0 && <div className="empty">Belum ada catatan tinjauan.</div>}
            </div>
          </div>
        </>
      )}

      {tab === 'docs' && (
        <>
          <form className="card mb" onSubmit={createDoc}>
            <div className="row gap-s mb-sm">
              <FileCheck2 size={16} className="muted" />
              <h3>Buat Dokumen Penting (Pembuat Tidak Boleh Menyetujui Sendiri)</h3>
            </div>
            <div className="grid3" style={{ alignItems: 'end', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Judul Dokumen</label>
                <input required placeholder="Kontrak Sewa / Pencairan Dana" value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Nominal (Rp)</label>
                <input type="number" min="0" placeholder="0" value={docForm.amount} onChange={(e) => setDocForm({ ...docForm, amount: e.target.value })} />
              </div>
              <button type="submit" className="btn primary" disabled={busy}>Buat Dokumen</button>
            </div>
          </form>

          <div className="card">
            <h3 className="mb-sm">Daftar Dokumen Penting Organisasi</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Nomor</th><th>Judul</th><th>Pembuat</th><th>Penyetuju</th><th>Status</th><th>Aksi</th></tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td className="small"><code>{d.doc_number}</code></td>
                      <td className="small"><b>{d.title}</b></td>
                      <td className="small">{d.creator_name}</td>
                      <td className="small muted">{d.approver_name || '-'}</td>
                      <td><span className={`badge ${d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'bad' : 'warn'}`}>{d.status}</span></td>
                      <td>
                        {d.status === 'pending' && Number(d.created_by) !== Number(me?.id) ? (
                          <div className="row gap-s">
                            <button type="button" className="btn primary sm" disabled={busy} onClick={() => approveDoc(d.id, 'approved')}>Setujui</button>
                            <button type="button" className="btn danger sm" disabled={busy} onClick={() => approveDoc(d.id, 'rejected')}>Tolak</button>
                          </div>
                        ) : d.status === 'pending' ? (
                          <span className="xs muted">Menunggu penyetuju lain</span>
                        ) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {docs.length === 0 && <div className="empty">Belum ada dokumen penting.</div>}
            </div>
          </div>
        </>
      )}
    </>
  );
}
