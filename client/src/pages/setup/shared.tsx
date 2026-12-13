import React from 'react';
import { formatErrorMessage } from '../../utils/errorHandler';

export const fmtDate = (d?: string | null) =>
  d ? new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: d.length === 10 ? 'UTC' : undefined }) : '—';

export const errorText = (e: unknown) => formatErrorMessage(e, 'Something went wrong. Please try again.');

/** Local date as YYYY-MM-DD, for date inputs. */
export const isoDay = (d: Date) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};

export const Section: React.FC<{ title: string; subtitle?: string; actions?: React.ReactNode; children: React.ReactNode }> = ({ title, subtitle, actions, children }) => (
  <section className="card-custom p-0 overflow-hidden mb-4">
    <div className="d-flex flex-wrap align-items-start justify-content-between gap-2 px-3 py-3 border-bottom">
      <div>
        <h2 className="h6 mb-1 fw-bold">{title}</h2>
        {subtitle && <p className="small text-muted mb-0">{subtitle}</p>}
      </div>
      {actions && <div className="d-flex flex-wrap gap-2">{actions}</div>}
    </div>
    <div>{children}</div>
  </section>
);

export const Empty: React.FC<{ icon: string; text: string; children?: React.ReactNode }> = ({ icon, text, children }) => (
  <div className="text-center text-muted py-5 px-3">
    <i className={`bi ${icon} d-block mb-2`} style={{ fontSize: '1.75rem' }} aria-hidden="true" />
    <p className="mb-2">{text}</p>
    {children}
  </div>
);

export const Field: React.FC<{ label: string; hint?: string; htmlFor?: string; children: React.ReactNode; required?: boolean }> = ({ label, hint, htmlFor, children, required }) => (
  <div className="mb-3">
    <label className="form-label small fw-semibold mb-1" htmlFor={htmlFor}>
      {label}
      {required && <span className="text-danger ms-1" aria-hidden="true">*</span>}
    </label>
    {children}
    {hint && <div className="form-text">{hint}</div>}
  </div>
);
