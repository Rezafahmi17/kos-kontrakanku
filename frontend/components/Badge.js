import { STATUS } from '@/lib/format';

export default function Badge({ s }) {
  const [t, c] = STATUS[s] || [s, 'muted'];
  return <span className={`badge ${c}`}>{t}</span>;
}
