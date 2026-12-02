'use client';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { waktu, waLink } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { Send, MessageSquare, MessageCircle, User, Building2 } from 'lucide-react';

function ChatInner() {
  const { user, toast } = useApp();
  const router = useRouter();
  const sp = useSearchParams();
  const isCustomer = user.role === 'customer';
  const propertyId = sp.get('property');
  const customerId = isCustomer ? user.id : sp.get('customer');
  const [convos, setConvos] = useState([]);
  const [thread, setThread] = useState(null);
  const [text, setText] = useState('');
  const endRef = useRef(null);

  const loadConvos = useCallback(() => {
    api('/chat/conversations').then(setConvos).catch(() => {});
  }, []);

  const loadThread = useCallback(() => {
    if (!propertyId || !customerId) return;
    api(`/chat/${propertyId}/${customerId}`)
      .then(setThread)
      .catch((e) => toast(e.message, 'bad'));
  }, [propertyId, customerId, toast]);

  useEffect(() => {
    loadConvos();
    loadThread();
    const t = setInterval(() => {
      loadConvos();
      loadThread();
    }, 4000);
    return () => clearInterval(t);
  }, [loadConvos, loadThread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread?.messages?.length]);

  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      await api(`/chat/${propertyId}/${customerId}`, {
        method: 'POST',
        body: { body: text },
      });
      setText('');
      loadThread();
      loadConvos();
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const open = (c) => router.push(`/chat?property=${c.property_id}&customer=${c.customer_id}`);
  const title = thread
    ? isCustomer
      ? `${thread.property?.name || 'Properti'} &bull; ${thread.property?.tenant_name || 'Pengelola'}`
      : `${thread.customer_name || 'Calon Penyewa'} &bull; ${thread.property?.name || 'Properti'}`
    : '';

  return (
    <>
      <div className="mb">
        <h1>{isCustomer ? 'Percakapan dengan Pengelola' : 'Pesan Masuk Calon Penyewa'}</h1>
        <p className="muted small">Komunikasi langsung real-time di platform SIMKOS</p>
      </div>

      <div className="chat">
        <div className="convos">
          {convos.length === 0 && (
            <div className="empty small">
              <MessageSquare size={32} className="muted" style={{ margin: '0 auto 10px' }} />
              <p>Belum ada percakapan aktif.</p>
              {isCustomer && (
                <p className="xs muted mt-sm">Buka halaman rincian properti lalu klik "Chat dengan Pengelola".</p>
              )}
            </div>
          )}
          {convos.map((c) => {
            const isActive =
              String(c.property_id) === propertyId && String(c.customer_id) === String(customerId);
            return (
              <a
                key={`${c.property_id}-${c.customer_id}`}
                className={`convo ${isActive ? 'on' : ''}`}
                onClick={() => open(c)}
              >
                <div className="row between">
                  <b>{c.other_name}</b>
                  {c.unread > 0 && <span className="badge bad">{c.unread}</span>}
                </div>
                <div className="xs muted mt-sm">{c.property_name}</div>
                <div
                  className="small muted mt-sm"
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {c.last_message}
                </div>
              </a>
            );
          })}
        </div>

        {thread ? (
          <div className="thread">
            <div
              className="row between"
              style={{
                padding: '14px 20px',
                borderBottom: '1px solid var(--border)',
                background: '#ffffff',
              }}
            >
              <div>
                <b dangerouslySetInnerHTML={{ __html: title }} />
              </div>
              {thread?.property?.whatsapp && isCustomer && (
                <a
                  className="btn wa sm"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={waLink(thread.property.whatsapp)}
                >
                  <MessageCircle size={14} />
                  <span>Beralih ke WhatsApp</span>
                </a>
              )}
            </div>

            <div className="msgs">
              {thread.messages.length === 0 && (
                <div className="empty small">
                  Kirim pesan pertama Anda untuk menanyakan ketersediaan kamar atau fasilitas.
                </div>
              )}
              {thread.messages.map((m) => {
                const isMe = m.sender_id === user.id;
                return (
                  <div key={m.id} className={`msg ${isMe ? 'me' : ''}`}>
                    <div>{m.body}</div>
                    <small>{waktu(m.created_at)}</small>
                  </div>
                );
              })}
              <div ref={endRef} />
            </div>

            <form className="composer" onSubmit={send}>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Tuliskan pesan Anda di sini..."
              />
              <button className="btn primary" type="submit">
                <Send size={15} />
                <span>Kirim</span>
              </button>
            </form>
          </div>
        ) : (
          <div className="empty" style={{ alignSelf: 'center', margin: 'auto' }}>
            <MessageSquare size={36} className="muted" style={{ margin: '0 auto 10px' }} />
            <p>Pilih salah satu kontak percakapan di sebelah kiri untuk melihat pesan.</p>
          </div>
        )}
      </div>
    </>
  );
}

export default function Chat() {
  return (
    <Suspense fallback={<div className="empty card">Memuat percakapan...</div>}>
      <ChatInner />
    </Suspense>
  );
}
