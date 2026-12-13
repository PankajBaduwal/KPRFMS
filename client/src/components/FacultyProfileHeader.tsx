import React from 'react';
import type { FacultyProfile } from '../types/faculty';
import { Badge } from './Badge';
import { InstitutionName } from './InstitutionName';
import { menteeCount } from '../utils/facultyFigures';

interface FacultyProfileHeaderProps {
  profile: FacultyProfile;
  actions?: React.ReactNode;
  /** Opens a profile tab; when given, each summary figure links to its tab */
  onOpenTab?: (tab: string) => void;
}

const words = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export const FacultyProfileHeader: React.FC<FacultyProfileHeaderProps> = ({ profile, actions, onOpenTab }) => {
  // Compute metrics cleanly
  const publicationsCount = profile.publications?.length || 0;
  const fundedProjectsCount = profile.fundedProjects?.length || 0;
  const studentProjectsCount = profile.studentProjects?.length || 0;
  const phdScholarsCount = profile.phdScholars?.length || 0;
  const studentsMentoredCount = menteeCount(profile);
  const conferencesCount = profile.conferences?.length || 0;
  const patentsCount = profile.patents?.length || 0;
  const teachingExpYears =
    profile.totalTeachingExperienceYears ||
    profile.experience
      ?.filter((e) => e.roleType === 'TEACHING')
      .reduce((acc, curr) => acc + (curr.totalYears || 0), 0) ||
    0;

  const tiles = [
    { label: 'Experience', value: teachingExpYears > 0 ? `${teachingExpYears.toFixed(1)}y` : '—', icon: 'bi-briefcase', tab: 'academic', title: 'Total teaching experience' },
    { label: 'Publications', value: publicationsCount, icon: 'bi-journal-bookmark', tab: 'publications', title: 'Publications on record' },
    { label: 'Conferences', value: conferencesCount, icon: 'bi-megaphone', tab: 'publications', title: 'Conference papers and proceedings' },
    { label: 'Funded projects', value: fundedProjectsCount, icon: 'bi-cash-stack', tab: 'projects', title: 'Funded research projects and grants' },
    { label: 'Patents', value: patentsCount, icon: 'bi-lightbulb', tab: 'research', title: 'Patents and intellectual property' },
    { label: 'PhD scholars', value: phdScholarsCount, icon: 'bi-mortarboard', tab: 'phd', title: 'Doctoral scholars supervised, including completed' },
    { label: 'Student projects', value: studentProjectsCount, icon: 'bi-kanban', tab: 'students', title: 'Student projects guided' },
    { label: 'Mentees', value: studentsMentoredCount, icon: 'bi-people', tab: 'students', title: 'Students assigned for mentoring' },
  ];

  const getVerificationBadgeVariant = (status: string) => {
    switch (status) {
      case 'VERIFIED':
        return 'success';
      case 'REJECTED':
        return 'danger';
      default:
        return 'warning';
    }
  };

  const getInitials = (name: string) => {
    return name
      .replace(/^(Dr\.|Prof\.|Mr\.|Mrs\.|Ms\.)\s+/i, '')
      .split(' ')
      .map((part) => part[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase();
  };

  return (
    <div className="faculty-dossier-card" role="region" aria-label="Faculty Dossier Summary">
      {/* Institutional dossier stamp */}
      <div style={{ marginBottom: 'var(--space-3)' }}>
        <div className="dossier-meta-stamp">
          <i className="bi bi-shield-check" aria-hidden="true" />
          <span><InstitutionName short fallback="Faculty" /> Faculty Dossier &bull; Official Employee Record</span>
        </div>
      </div>

      {/* Top Identity Row */}
      <div className="faculty-dossier-header-grid">
        <div className="dossier-identity" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)', flexWrap: 'wrap', minWidth: 0, flex: '1 1 500px' }}>
          {/* Photo Frame */}
          <div className="faculty-photo-frame" title={`${profile.name} Photo`}>
            {profile.profilePhoto ? (
              <img
                src={profile.profilePhoto}
                alt={profile.name}
                loading="lazy"
                decoding="async"
              />
            ) : (
              getInitials(profile.name)
            )}
          </div>

          {/* Core Credentials */}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '4px' }}>
              <h1 style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--color-primary, #142B4A)', margin: 0, wordBreak: 'break-word', letterSpacing: '-0.02em' }}>
                {profile.name}
              </h1>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', maxWidth: '100%' }}>
                <Badge
                  variant={getVerificationBadgeVariant(profile.verificationStatus)}
                  role="status"
                  aria-label={`Verification status: ${profile.verificationStatus}`}
                >
                  <i
                    className={`bi ${
                      profile.verificationStatus === 'VERIFIED'
                        ? 'bi-patch-check-fill'
                        : profile.verificationStatus === 'REJECTED'
                        ? 'bi-x-circle-fill'
                        : 'bi-hourglass-split'
                    }`}
                    aria-hidden="true"
                    style={{ marginRight: 4 }}
                  />
                  <span>{words(profile.verificationStatus || 'PENDING')}</span>
                </Badge>
                {profile.employment?.probationStatus === 'CONFIRMED' && (
                  <Badge variant="success">Confirmed</Badge>
                )}
                <Badge variant="neutral">{words(profile.employment?.employmentType || 'REGULAR')}</Badge>
              </div>
            </div>

            <div style={{ fontSize: '0.9rem', color: 'var(--color-text-secondary, #334155)', marginBottom: '6px', fontWeight: 500 }}>
              <strong style={{ color: 'var(--color-text, #172B45)' }}>{profile.designation}</strong> &bull;{' '}
              <span>{profile.departmentId?.name || 'Department'}</span>{' '}
              {profile.departmentId?.code && (
                <span style={{ color: 'var(--color-text-muted, #64748b)' }}>({profile.departmentId.code})</span>
              )}
            </div>

            {/* Structured Meta Coordinates Pills */}
            <div className="dossier-meta-pills">
              <span className="dossier-meta-pill" title="Employee ID">
                <i className="bi bi-person-badge" aria-hidden="true" />
                Emp ID: <strong>{profile.employeeId}</strong>
              </span>
              {profile.userId?.email && (
                <span className="dossier-meta-pill" title="Email Address">
                  <i className="bi bi-envelope" aria-hidden="true" />
                  <a href={`mailto:${profile.userId.email}`}>{profile.userId.email}</a>
                </span>
              )}
              {profile.basicInfo?.contactNumber && (
                <span className="dossier-meta-pill" title="Contact Number">
                  <i className="bi bi-telephone" aria-hidden="true" />
                  <span>{profile.basicInfo.contactNumber}</span>
                </span>
              )}
              {profile.employment?.joiningDate && (
                <span className="dossier-meta-pill" title="Institutional Joining Date">
                  <i className="bi bi-calendar3" aria-hidden="true" />
                  <span>Joined: {new Date(profile.employment.joiningDate).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Action Controls */}
        {actions && <div style={{ flexShrink: 0, alignSelf: 'flex-start' }}>{actions}</div>}
      </div>

      {/* Summary figures; each opens its tab */}
      <div className="dossier-summary-strip">
        {tiles.map((t) => {
          const body = (
            <>
              <div className="dossier-summary-tile-top">
                <span className="dossier-summary-tile-label">{t.label}</span>
                <i className={`bi ${t.icon} dossier-summary-tile-icon`} aria-hidden="true" />
              </div>
              <span className="dossier-summary-tile-val">{t.value}</span>
            </>
          );
          return onOpenTab ? (
            <button key={t.label} type="button" className="dossier-summary-tile is-link" title={t.title} onClick={() => onOpenTab(t.tab)}>
              {body}
            </button>
          ) : (
            <div key={t.label} className="dossier-summary-tile" title={t.title}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
};
