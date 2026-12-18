'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from '@/components/Providers';
import { Shield, Plus, Save, Users, KeyRound } from 'lucide-react';

export default function AdminAksesPage() {
  const { toast } = useApp();
  const [tab, setTab] = useState('roles');
  const [roles, setRoles] = useState([]);
  const [perms, setPerms] = useState([]);
  const [users, setUsers] = useState([]);
  const [busy, setBusy] = useState(false);

  const [newRole, setNewRole] = useState({ code: '', name: '', description: '' });
  const [newPerm, setNewPerm] = useState({ code: '', name: '', description: '' });
  const [rolePermDraft, setRolePermDraft] = useState({});
  const [userRoleDraft, setUserRoleDraft] = useState({});

  const loadAll = async () => {
    try {
      const [r, p, u] = await Promise.all([
        api('/admin/rbac/roles'),
        api('/admin/rbac/permissions'),
        api('/admin/rbac/users'),
      ]);
      setRoles(r);
      setPerms(p);
      setUsers(u);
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
      await api('/admin/rbac/roles', { method: 'POST', body: newRole });
      toast('Peran baru ditambahkan');
      setNewRole({ code: '', name: '', description: '' });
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

  return (
    <>
      <div className="mb">
        <h1>Peran &amp; Hak Akses (RBAC)</h1>
        <p className="muted small">Kelola peran, daftar izin, dan penetapan multi-peran pengguna langsung dari basis data</p>
      </div>

      <div className="tabs mb" style={{ maxWidth: 560 }}>
        <button type="button" className={tab === 'roles' ? 'on' : ''} onClick={() => setTab('roles')}>
          Peran &amp; Matriks Izin
        </button>
        <button type="button" className={tab === 'perms' ? 'on' : ''} onClick={() => setTab('perms')}>
          Daftar Izin ({perms.length})
        </button>
        <button type="button" className={tab === 'users' ? 'on' : ''} onClick={() => setTab('users')}>
          Penetapan Peran Pengguna
        </button>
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
                </div>
                <button type="button" className="btn primary sm" disabled={busy} onClick={() => saveRolePerms(r.id)}>
                  <Save size={14} />
                  <span>Simpan Izin</span>
                </button>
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
    </>
  );
}
