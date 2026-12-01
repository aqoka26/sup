import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export function Card({
  title,
  children,
  right,
}: {
  title?: string;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      {title || right ? (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title ? (
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>
          ) : (
            <span />
          )}
          {right}
        </div>
      ) : null}
      {children}
    </section>
  );
}

type Kind = 'primary' | 'secondary' | 'danger' | 'ghost';
const KIND: Record<Kind, string> = {
  primary: 'bg-primary text-on-primary hover:brightness-110',
  secondary: 'bg-surface text-white border border-border hover:border-muted',
  danger: 'bg-transparent text-error border border-error/60 hover:bg-error/10',
  ghost: 'bg-transparent text-muted hover:text-white',
};

export function Button({
  kind = 'primary',
  busy,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${KIND[kind]} ${className}`}
    >
      {busy ? '…' : children}
    </button>
  );
}

const field =
  'w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-white placeholder:text-disabled focus:border-primary focus:outline-none';

export function Input({
  label,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  return (
    <label className="block space-y-1">
      {label ? <span className="text-xs font-medium uppercase text-muted">{label}</span> : null}
      <input {...rest} className={`${field} ${rest.className ?? ''}`} />
    </label>
  );
}

export function TextArea({
  label,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string }) {
  return (
    <label className="block space-y-1">
      {label ? <span className="text-xs font-medium uppercase text-muted">{label}</span> : null}
      <textarea {...rest} className={`${field} font-mono ${rest.className ?? ''}`} />
    </label>
  );
}

export function Select({
  label,
  options,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label?: string;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="block space-y-1">
      {label ? <span className="text-xs font-medium uppercase text-muted">{label}</span> : null}
      <select {...rest} className={field}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-xs uppercase text-muted">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      {hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}
    </div>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <p role="alert" className="text-sm text-error">
      {msg}
    </p>
  );
}

export function Badge({
  children,
  tone = 'muted',
}: {
  children: ReactNode;
  tone?: 'muted' | 'ok' | 'warn' | 'bad' | 'primary';
}) {
  const t = {
    muted: 'bg-surface text-muted',
    ok: 'bg-success/15 text-success',
    warn: 'bg-warning/15 text-warning',
    bad: 'bg-error/15 text-error',
    primary: 'bg-primary/15 text-primary',
  }[tone];
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${t}`}>
      {children}
    </span>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-divider text-xs uppercase text-muted">
            {head.map((h) => (
              <th key={h} className="px-2 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-divider">{children}</tbody>
      </table>
    </div>
  );
}

export function Loading() {
  return <p className="text-sm text-muted">Загрузка…</p>;
}
