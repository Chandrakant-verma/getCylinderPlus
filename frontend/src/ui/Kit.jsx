import { useEffect, useId, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Flame, Inbox, LoaderCircle, X } from "lucide-react";
import { Link } from "react-router-dom";

export function Brand({ to = "/" }) {
  return <Link to={to} className="brand" aria-label="getCylinder+ home"><span className="brand-mark"><Flame size={21} aria-hidden="true" /></span><span>getCylinder<span className="brand-plus">+</span></span></Link>;
}

export function Button({ variant = "primary", className = "", busy = false, disabled, children, ...props }) {
  return <button type="button" className={`button button--${variant} ${className}`} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>{busy && <LoaderCircle className="spinner" size={17} aria-hidden="true" />}{children}</button>;
}

export function IconButton({ label, className = "", children, ...props }) {
  return <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...props}>{children}</button>;
}

export function ActionLink({ variant = "primary", className = "", children, ...props }) {
  return <Link className={`button button--${variant} ${className}`} {...props}>{children}</Link>;
}

export function PageHeader({ eyebrow, title, description, children }) {
  return <header className="page-heading"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1>{description && <p className="muted">{description}</p>}</div>{children && <div className="actions">{children}</div>}</header>;
}

export function Card({ children, title, description, action, className = "", ...props }) {
  return <section className={`card ${className}`} {...props}>
    {(title || action) && <div className="card-heading"><div>{title && <h2>{title}</h2>}{description && <p className="muted">{description}</p>}</div>{action}</div>}
    {children}
  </section>;
}

export function Badge({ tone = "neutral", children }) {
  return <span className={`badge badge--${tone}`}><span className="badge-dot" aria-hidden="true" />{children}</span>;
}

export function Notice({ tone = "error", children, action }) {
  if (!children) return null;
  const Icon = tone === "success" ? CheckCircle2 : AlertCircle;
  return <div className={`notice notice--${tone}`} role={tone === "error" ? "alert" : "status"}><Icon size={19} aria-hidden="true" /><div>{children}</div>{action}</div>;
}

export function Empty({ title, children, icon: Icon = Inbox, action }) {
  return <div className="empty"><span className="tile-icon"><Icon size={22} aria-hidden="true" /></span><h3>{title}</h3>{children && <p className="muted">{children}</p>}{action}</div>;
}

export function Skeleton({ label = "Loading", lines = 3 }) {
  return <div className="skeleton" role="status" aria-label={label}>{Array.from({ length: lines }, (_, i) => <span key={i} aria-hidden="true" />)}</div>;
}

export function Field({ label, error, hint, trailing, children, id: providedId, ...props }) {
  const generated = useId();
  const id = providedId ?? generated;
  const description = error || hint;
  const fieldProps = { id, "aria-invalid": error ? true : undefined, "aria-describedby": description ? `${id}-hint` : undefined, ...props };

  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className="field-control">
      {typeof children === "function" ? children(fieldProps) : <input {...fieldProps} />}
      {trailing}
    </div>
    {description && <small id={`${id}-hint`} className={error ? "field-error" : "muted"}>{description}</small>}
  </div>;
}

export function Select({ options, ...props }) {
  return <Field {...props}>{(field) => <select {...field}>{options.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}</select>}</Field>;
}

export function Dialog({ open, onClose, title, children, className = "" }) {
  const dialog = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return <dialog ref={dialog} className={`dialog ${className}`} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    <div className="dialog-header"><h2 id={titleId}>{title}</h2><IconButton label="Close dialog" onClick={onClose}><X size={20} /></IconButton></div>
    {children}
  </dialog>;
}

export function Pagination({ page, pageCount, setPage, total, pageSize }) {
  return <div className="pagination">
    <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>
    <div className="actions"><IconButton label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ArrowLeft size={18} /></IconButton><IconButton label="Next page" disabled={page >= pageCount} onClick={() => setPage(page + 1)}><ArrowRight size={18} /></IconButton></div>
  </div>;
}

export function DataTable({ columns, rows, label = "Records", empty = "No matching records", pageSize = 8 }) {
  const [page, setPage] = useState(1);
  if (!rows.length) return <Empty title={empty} />;
  const pageCount = Math.ceil(rows.length / pageSize);
  const current = Math.min(page, pageCount);
  const data = rows.slice((current - 1) * pageSize, current * pageSize);

  return <div>
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
      <table className="data-table"><caption className="sr-only">{label}</caption>
        <thead><tr>{columns.map(({ key, title }) => <th key={key} scope="col">{title}</th>)}</tr></thead>
        <tbody>{data.map((row, index) => <tr key={row._id ?? row.id ?? row.date ?? row.label ?? index}>{columns.map(({ key, render }) => <td key={key}>{render ? render(row) : row[key]}</td>)}</tr>)}</tbody>
      </table>
    </div>
    {pageCount > 1 && <Pagination page={current} pageCount={pageCount} setPage={setPage} total={rows.length} pageSize={pageSize} />}
  </div>;
}

export function Metric({ label, value, icon: Icon, note }) {
  return <div className="metric card"><span className="tile-icon"><Icon size={18} aria-hidden="true" /></span><span className="muted">{label}</span><strong>{value}</strong>{note && <small className="muted">{note}</small>}</div>;
}
