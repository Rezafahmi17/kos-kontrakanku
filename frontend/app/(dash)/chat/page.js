'use client';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { waktu } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { WhatsAppButton } from '@/components/WhatsApp';
import { Send, MessageSquare, ArrowLeft } from 'lucide-react';

function ChatInner() {
  const { user, toast } = useApp();
  const router = useRouter();
  const sp = useSearchParams();
  const isCustomer = user.role === 'customer';
  const propertyId = sp.get('property');
  const customerId = isCustomer ? String(user.id) : sp.get('customer');
  const hasSelection = Boolean(propertyId && customerId);

  const [convos, setConvos] = useState([]);
  const [thread, setThread] = useState(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);
  const prevCountRef = useRef(0);

  const loadConvos = useCallback(() => {
    api('/chat/conversations')
      .then((d) => setConvos(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, []);

  const loadThread = useCallback(
    (silent = false) => {
      if (!propertyId || !customerId) {
        setThread(null);
        return;
      }
      api(`/chat/${propertyId}/${customerId}`)
        .then(setThread)
        .catch((e) => {
          if (!silent) toast(e.message, 'bad');
        });
    },
    [propertyId, customerId, toast]
  );

  useEffect(() => {
    prevCountRef.current = 0;
    loadConvos();
    loadThread(false);

    const t = setInterval(() => {
      loadConvos();
      loadThread(true);
    }, 2500);

    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        loadConvos();
        loadThread(true);
      }
    };
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);

    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadConvos, loadThread]);

  useEffect(() => {
    const count = thread?.messages?.length || 0;
    if (count > prevCountRef.current) {
      endRef.current?.scrollIntoView({ behavior: prevCountRef.current === 0 ? 'auto' : 'smooth' });
    }
    prevCountRef.current = count;
  }, [thread?.messages?.length]);

  const send = async (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || !hasSelection) return;
    setSending(true);
    try {
      await api(`/chat/${propertyId}/${customerId}`, {
        method: 'POST',
        body: { body: trimmed },
      });
      setText('');
      loadThread(true);
      loadConvos();
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setSending(false);
    }
  };

  const open = (c) => router.push(`/chat?property=${c.property_id}&customer=${c.customer_id}`);
  const backToList = () => router.push('/chat');

  const primaryTitle = thread
    ? isCustomer
      ? thread.property?.name || 'Properti'
      : thread.customer_name || 'Calon Penyewa'
    : '';
  const secondaryTitle = thread
    ? isCustomer
      ? thread.property?.tenant_name || 'Pengelola'
      : thread.property?.name || 'Properti'
    : '';

  return (
    <>
      <div className="mb chat-page-head">
        <h1>{isCustomer ? 'Percakapan dengan Pengelola' : 'Pesan Masuk Calon Penyewa'}</h1>
        <p className="muted small">Komunikasi langsung real-time antar perangkat (HP &amp; Laptop)</p>
      </div>

      <div className={`chat ${hasSelection ? 'chat-open' : 'chat-list'}`}>
        <div className="convos">
          {convos.length === 0 && (
            <div className="empty small">
              <MessageSquare size={32} className="muted" style={{ margin: '0 auto 10px' }} />
              <p>Belum ada percakapan aktif.</p>
              {isCustomer && (
                <p className="xs muted mt-sm">Buka halaman rincian properti lalu klik &quot;Chat dengan Pengelola&quot;.</p>
              )}
            </div>
          )}
          {convos.map((c) => {
            const isActive =
              String(c.property_id) === String(propertyId) && String(c.customer_id) === String(customerId);
            return (
              <button
                type="button"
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
              </button>
            );
          })}
        </div>

        {thread ? (
          <div className="thread">
            <div className="thread-head">
              <div className="row gap-s" style={{ minWidth: 0 }}>
                <button
                  type="button"
                  className="chat-back-btn"
                  onClick={backToList}
                  aria-label="Kembali ke daftar percakapan"
                >
                  <ArrowLeft size={18} />
                </button>
                <div style={{ minWidth: 0 }}>
                  <div className="thread-title">{primaryTitle}</div>
                  <div className="xs muted thread-sub">{secondaryTitle}</div>
                </div>
              </div>
              {thread?.property?.whatsapp && isCustomer && (
                <WhatsAppButton
                  phone={thread.property.whatsapp}
                  text={`Halo ${thread.property.tenant_name || 'Admin'}, saya ingin melanjutkan diskusi mengenai ${thread.property.name}.`}
                  label="WhatsApp"
                  size="sm"
                />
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
                    <div className="msg-body">{m.body}</div>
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
                disabled={sending}
              />
              <button className="btn primary" type="submit" disabled={sending || !text.trim()}>
                <Send size={15} />
                <span>{sending ? '...' : 'Kirim'}</span>
              </button>
            </form>
          </div>
        ) : (
          <div className="thread-empty empty">
            <MessageSquare size={36} className="muted" style={{ margin: '0 auto 10px' }} />
            <p>Pilih salah satu kontak percakapan untuk melihat pesan.</p>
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
