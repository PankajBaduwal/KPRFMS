import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { LIVE_NOTIFICATION_EVENT } from '../hooks/useNotificationStream';
import { FEATURES } from '../constants/features';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { notificationService } from '../services/notification.service';
import { EmptyState } from '../components/EmptyState';
import { SkeletonCard } from '../components/Skeleton';
import { Pagination } from '../components/Pagination';
import { NotificationDetailModal } from '../components/NotificationDetailModal';
import { notificationLink } from '../utils/notificationLink';
import { useAuthStore } from '../stores/authStore';
import type { NotificationItem, NotificationPreferences } from '../types/notification';
import { NOTIFICATION_CATEGORIES, getNotificationMeta, formatRelativeTime, formatFullTimestamp } from '../utils/notificationTypes';
import '../styles/notifications.css';

const PAGE_SIZE = 15;

/** Sender roles as people say them */
const ROLE_NAMES: Record<string, string> = { ADMIN: 'Admin', HOD: 'HOD', DEAN: 'Dean', PRINCIPAL: 'Principal', FACULTY: 'Faculty', SUPER_ADMIN: 'Platform' };

/** The heading a notification is listed under: Today, Yesterday, This week, Earlier this month, then month and year */
function dateGroup(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = 24 * 60 * 60 * 1000;
  if (d >= today) return 'Today';
  if (d >= new Date(today.getTime() - day)) return 'Yesterday';
  if (d >= new Date(today.getTime() - 6 * day)) return 'This week';
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return 'Earlier this month';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

type PrefKey = keyof NotificationPreferences;
type PrefField = { key: PrefKey; title: string; description: string };

export const NotificationsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.user?.role);
  const isReviewer = role !== 'FACULTY';

  // Active view: 'all' | 'unread' | 'preferences'
  const initialTab = searchParams.get('tab') === 'preferences' ? 'preferences' : 'all';
  const [activeTab, setActiveTab] = useState<'all' | 'unread' | 'preferences'>(initialTab);

  // Notifications state
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [totalCount, setTotalCount] = useState<number>(0);
  // Everything in the inbox, kept from the last unfiltered "All" load for the summary
  const [allTotal, setAllTotal] = useState<number | null>(null);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [hasLoaded, setHasLoaded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Detail modal
  const [selectedNotification, setSelectedNotification] = useState<NotificationItem | null>(null);

  // In-flight state
  const requestIdRef = useRef(0);
  const [markingIds, setMarkingIds] = useState<Set<string>>(() => new Set());
  const markingIdsRef = useRef<Set<string>>(new Set());
  const [markingAll, setMarkingAll] = useState<boolean>(false);
  const markingAllRef = useRef(false);
  const savingPrefsRef = useRef(false);

  // Preferences state
  const [preferences, setPreferences] = useState<NotificationPreferences>({
    newSubmission: true,
    approvalRequired: true,
    approved: true,
    rejected: true,
    returned: true,
    leaveDecision: true,
    workloadUpdate: true,
    timetableChange: true,
    appraisalCycle: true,
    systemNotification: true,
    emailNotifications: true,
  });
  const [prefsLoading, setPrefsLoading] = useState<boolean>(false);
  const [prefsLoaded, setPrefsLoaded] = useState<boolean>(false);
  const [prefsSaving, setPrefsSaving] = useState<boolean>(false);
  const [prefsSuccess, setPrefsSuccess] = useState<string | null>(null);

  const fetchNotifications = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      // Ask the server for one type when the chosen category has exactly one
      let typeParam: string | undefined;
      if (selectedCategory !== 'ALL') {
        const catDef = NOTIFICATION_CATEGORIES.find((c) => c.id === selectedCategory);
        if (catDef && catDef.types.length === 1) typeParam = catDef.types[0];
      }
      const res = await notificationService.getNotifications({
        page: currentPage,
        limit: PAGE_SIZE,
        isRead: activeTab === 'unread' ? false : undefined,
        type: typeParam,
      });
      if (requestId !== requestIdRef.current) return;
      setNotifications(res.items);
      setUnreadCount(res.unreadCount);
      setTotalCount(res.pagination.total);
      if (activeTab === 'all' && selectedCategory === 'ALL') setAllTotal(res.pagination.total);
      setTotalPages(res.pagination.totalPages);
    } catch (err: any) {
      if (requestId !== requestIdRef.current) return;
      setError(err?.response?.data?.message || 'Notifications could not be loaded. Try Refresh.');
    } finally {
      if (requestId === requestIdRef.current) {
        setHasLoaded(true);
        setLoading(false);
      }
    }
  }, [currentPage, activeTab, selectedCategory]);

  const fetchPreferences = async () => {
    setPrefsLoading(true);
    try {
      setPreferences(await notificationService.getPreferences());
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Your notification settings could not be loaded.');
    } finally {
      setPrefsLoaded(true);
      setPrefsLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'preferences') fetchPreferences();
    else fetchNotifications();
  }, [activeTab, fetchNotifications]);

  // A new notification arrived live (see useNotificationStream): refresh the list
  useEffect(() => {
    if (activeTab === 'preferences') return;
    const refresh = () => fetchNotifications();
    window.addEventListener(LIVE_NOTIFICATION_EVENT, refresh);
    return () => window.removeEventListener(LIVE_NOTIFICATION_EVENT, refresh);
  }, [activeTab, fetchNotifications]);

  const handleTabChange = (tab: 'all' | 'unread' | 'preferences') => {
    setActiveTab(tab);
    setCurrentPage(1);
    setError(null);
    setSearchParams(tab === 'preferences' ? { tab: 'preferences' } : {});
  };

  const chooseCategory = (id: string) => {
    setSelectedCategory(id);
    setCurrentPage(1);
  };

  const setMarking = (id: string, on: boolean) => {
    if (on) markingIdsRef.current.add(id);
    else markingIdsRef.current.delete(id);
    setMarkingIds(new Set(markingIdsRef.current));
  };

  const handleMarkAsRead = async (id: string) => {
    if (markingIdsRef.current.has(id) || markingAllRef.current) return;
    setMarking(id, true);
    try {
      await notificationService.markAsRead(id);
      setNotifications((prev) => prev.map((item) => (item._id === id ? { ...item, isRead: true } : item)));
      if (selectedNotification && selectedNotification._id === id) {
        setSelectedNotification((prev) => (prev ? { ...prev, isRead: true } : null));
      }
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch (err: any) {
      console.error('Failed to mark read:', err);
    } finally {
      setMarking(id, false);
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAllRef.current) return;
    markingAllRef.current = true;
    setMarkingAll(true);
    try {
      await notificationService.markAllAsRead();
      setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    } catch (err: any) {
      console.error('Failed to mark all read:', err);
    } finally {
      markingAllRef.current = false;
      setMarkingAll(false);
    }
  };

  const handleTogglePreference = (key: PrefKey) => {
    setPreferences((prev) => ({ ...prev, [key]: !prev[key] }));
    setPrefsSuccess(null);
  };

  const handleSavePreferences = async () => {
    if (savingPrefsRef.current) return;
    savingPrefsRef.current = true;
    setPrefsSaving(true);
    setPrefsSuccess(null);
    try {
      setPreferences(await notificationService.updatePreferences(preferences));
      setPrefsSuccess('Your notification settings are saved.');
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Your notification settings could not be saved.');
    } finally {
      savingPrefsRef.current = false;
      setPrefsSaving(false);
    }
  };

  // Category and search filtering on the loaded page
  const filteredNotifications = useMemo(() => {
    let list = notifications;
    if (selectedCategory !== 'ALL') {
      const catDef = NOTIFICATION_CATEGORIES.find((c) => c.id === selectedCategory);
      if (catDef) list = list.filter((n) => catDef.types.includes(n.type));
    }
    const q = searchQuery.toLowerCase().trim();
    if (q) {
      list = list.filter(
        (n) => n.title.toLowerCase().includes(q) || n.message.toLowerCase().includes(q) || (n.senderId?.name && n.senderId.name.toLowerCase().includes(q))
      );
    }
    return list;
  }, [notifications, selectedCategory, searchQuery]);

  // Listed under date headings, newest first (the server already sorts by date)
  const groups = useMemo(() => {
    const out: Array<{ label: string; items: NotificationItem[] }> = [];
    for (const n of filteredNotifications) {
      const label = dateGroup(n.createdAt);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(n);
      else out.push({ label, items: [n] });
    }
    return out;
  }, [filteredNotifications]);

  // Settings, grouped by what they are about. Reviewer-only alerts are shown only to reviewers.
  const prefGroups: Array<{ id: string; title: string; icon: string; fields: PrefField[] }> = [
    {
      id: 'delivery',
      title: 'How you are told',
      icon: 'bi-envelope-at',
      fields: [
        {
          key: 'emailNotifications',
          title: 'Email me too',
          description: 'Also send approval requests, decisions on my submissions and leave decisions to my college email.',
        },
      ],
    },
    {
      id: 'submissions',
      title: 'My submissions',
      icon: 'bi-journal-check',
      fields: [
        { key: 'approved', title: 'Approved or verified', description: 'When a record or proposal I submitted is approved.' },
        { key: 'returned', title: 'Returned for correction', description: 'When a reviewer sends a submission back for me to fix.' },
        { key: 'rejected', title: 'Rejected', description: 'When a submission or leave request is rejected.' },
      ],
    },
    {
      id: 'work',
      title: 'Leave & teaching',
      icon: 'bi-calendar-check',
      fields: [
        { key: 'leaveDecision', title: 'Leave decisions & balances', description: 'Approvals, substitutions and balance changes on my leave.' },
        ...(FEATURES.TEACHING
          ? [
              { key: 'workloadUpdate' as PrefKey, title: 'Workload & course allocation', description: 'When my subjects, weekly hours or lab hours change.' },
              { key: 'timetableChange' as PrefKey, title: 'Timetable & substitutions', description: 'When my teaching slots or substitution duties are scheduled.' },
            ]
          : []),
      ],
    },
    {
      id: 'institution',
      title: 'Appraisal & institution',
      icon: 'bi-building',
      fields: [
        { key: 'appraisalCycle', title: 'Appraisal cycle', description: 'When the annual appraisal opens, is due, or my review is complete.' },
        { key: 'systemNotification', title: 'Institution notices', description: 'Announcements, academic notices and platform updates.' },
      ],
    },
    ...(isReviewer
      ? [
          {
            id: 'reviewer',
            title: 'Reviewing others',
            icon: 'bi-clipboard-check',
            fields: [
              { key: 'approvalRequired' as PrefKey, title: 'Approval needed from me', description: 'When a record is waiting for my verification or approval.' },
              { key: 'newSubmission' as PrefKey, title: 'New submissions', description: 'When faculty I review submit new research or student records.' },
            ],
          },
        ]
      : []),
  ];

  const activeCat = NOTIFICATION_CATEGORIES.find((c) => c.id === selectedCategory);
  const filtersOn = selectedCategory !== 'ALL' || searchQuery.trim().length > 0;
  const clearFilters = () => {
    setSelectedCategory('ALL');
    setSearchQuery('');
    setCurrentPage(1);
  };
  const readCount = allTotal === null ? null : Math.max(0, allTotal - unreadCount);

  return (
    <div className="nc">
      {/* Header */}
      <header className="nc-head">
        <div>
          <h1>
            <i className="bi bi-bell-fill" aria-hidden="true" /> Notifications
          </h1>
          <p>Decisions on your submissions, leave and appraisal updates, and notices from your institution.</p>
        </div>
        <div className="nc-head-actions">
          {activeTab === 'preferences' ? (
            <button type="button" className="nc-btn" onClick={() => handleTabChange('all')}>
              <i className="bi bi-arrow-left" aria-hidden="true" /> Back to notifications
            </button>
          ) : (
            <>
              {unreadCount > 0 && (
                <button type="button" id="mark-all-read-btn" className="nc-btn" onClick={handleMarkAllRead} disabled={markingAll} aria-busy={markingAll}>
                  {markingAll ? <span className="spinner spinner-sm" aria-hidden="true" /> : <i className="bi bi-check2-all" aria-hidden="true" />}
                  {markingAll ? 'Marking…' : 'Mark all as read'}
                </button>
              )}
              <button type="button" className="nc-btn" onClick={() => fetchNotifications()} disabled={loading} aria-busy={loading} title="Check for new notifications">
                <i className={`bi bi-arrow-clockwise ${loading ? 'spin' : ''}`} aria-hidden="true" /> Refresh
              </button>
              <button type="button" className="nc-btn" onClick={() => handleTabChange('preferences')}>
                <i className="bi bi-sliders" aria-hidden="true" /> Settings
              </button>
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="nc-error" role="alert">
          <i className="bi bi-exclamation-circle" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {activeTab !== 'preferences' && (
        <>
          {/* Summary */}
          <section className="nc-summary" aria-label="Summary">
            <div className="nc-stat">
              <span className="nc-stat-icon"><i className="bi bi-inbox" aria-hidden="true" /></span>
              <div>
                <b>{allTotal ?? '…'}</b>
                <span>All notifications</span>
              </div>
            </div>
            <div className="nc-stat is-unread">
              <span className="nc-stat-icon"><i className="bi bi-envelope" aria-hidden="true" /></span>
              <div>
                <b>{hasLoaded ? unreadCount : '…'}</b>
                <span>Unread</span>
              </div>
            </div>
            <div className="nc-stat">
              <span className="nc-stat-icon"><i className="bi bi-envelope-open" aria-hidden="true" /></span>
              <div>
                <b>{readCount ?? '…'}</b>
                <span>Read</span>
              </div>
            </div>
          </section>

          <div className="nc-layout">
            {/* Filters */}
            <aside className="nc-rail" aria-label="Filters">
              <div>
                <h2>Show</h2>
                <div className="nc-seg" role="tablist" aria-label="Which notifications">
                  <button type="button" role="tab" aria-selected={activeTab === 'all'} className={activeTab === 'all' ? 'is-active' : ''} onClick={() => handleTabChange('all')}>
                    All {activeTab === 'all' && hasLoaded && <span className="nc-count">{totalCount}</span>}
                  </button>
                  <button type="button" role="tab" aria-selected={activeTab === 'unread'} className={activeTab === 'unread' ? 'is-active' : ''} onClick={() => handleTabChange('unread')}>
                    Unread {unreadCount > 0 && <span className="nc-count is-unread">{unreadCount}</span>}
                  </button>
                </div>
              </div>
              <div>
                <h2>Category</h2>
                <ul className="nc-cats">
                  <li>
                    <button type="button" className={`nc-cat ${selectedCategory === 'ALL' ? 'is-active' : ''}`} aria-pressed={selectedCategory === 'ALL'} onClick={() => chooseCategory('ALL')}>
                      <i className="bi bi-grid" aria-hidden="true" /> All categories
                    </button>
                  </li>
                  {NOTIFICATION_CATEGORIES.map((cat) => (
                    <li key={cat.id}>
                      <button
                        type="button"
                        className={`nc-cat ${selectedCategory === cat.id ? 'is-active' : ''}`}
                        aria-pressed={selectedCategory === cat.id}
                        onClick={() => chooseCategory(cat.id)}
                        style={{ ['--cat-color' as string]: cat.color, ['--cat-bg' as string]: cat.bg }}
                      >
                        <i className={`bi ${cat.icon}`} aria-hidden="true" /> {cat.label.replace(/ Updates$| Notifications$/, '')}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="nc-rail-foot">
                <button type="button" className="nc-btn nc-btn-ghost" onClick={() => handleTabChange('preferences')}>
                  <i className="bi bi-sliders" aria-hidden="true" /> Choose what you are told about
                </button>
              </div>
            </aside>

            {/* Feed */}
            <section className="nc-feed" aria-label="Notifications">
              <div className="nc-search">
                <i className="bi bi-search" aria-hidden="true" />
                <input type="search" placeholder="Search by title, message or sender" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} aria-label="Search notifications" />
                {searchQuery && (
                  <button type="button" className="nc-search-clear" onClick={() => setSearchQuery('')} aria-label="Clear search">
                    <i className="bi bi-x-circle-fill" aria-hidden="true" />
                  </button>
                )}
              </div>

              {filtersOn && filteredNotifications.length > 0 && (
                <div className="nc-filter-note">
                  <span>
                    Showing {filteredNotifications.length} {activeCat ? activeCat.label.toLowerCase() : 'notifications'}
                    {searchQuery.trim() ? ` matching “${searchQuery.trim()}”` : ''}
                  </span>
                  <button type="button" className="nc-btn nc-btn-ghost nc-btn-sm" onClick={clearFilters}>Clear filters</button>
                </div>
              )}

              {(loading || !hasLoaded) && filteredNotifications.length === 0 ? (
                <div className="nc-list">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <SkeletonCard key={i} lines={2} />
                  ))}
                </div>
              ) : filteredNotifications.length === 0 ? (
                <div className="nc-empty">
                  <EmptyState
                    icon="bi-bell-slash"
                    title={
                      searchQuery
                        ? `Nothing matches “${searchQuery}”`
                        : activeCat
                          ? `No ${activeCat.label.toLowerCase()}`
                          : activeTab === 'unread'
                            ? 'No unread notifications'
                            : 'No notifications yet'
                    }
                    reason={
                      searchQuery
                        ? 'Try other words, or clear the search.'
                        : activeTab === 'unread'
                          ? 'You have read everything.'
                          : 'Decisions on your submissions and institution notices will appear here.'
                    }
                    secondaryAction={
                      filtersOn ? (
                        <button type="button" className="nc-btn nc-btn-sm" onClick={clearFilters}>
                          Clear filters
                        </button>
                      ) : undefined
                    }
                    compact
                  />
                </div>
              ) : (
                groups.map((g) => (
                  <div key={g.label} className="nc-group">
                    <h3 className="nc-group-title">{g.label}</h3>
                    <ul className="nc-list">
                      {g.items.map((item) => {
                        const meta = getNotificationMeta(item.type);
                        const link = notificationLink(item);
                        return (
                          <li key={item._id} className={`nc-item ${item.isRead ? '' : 'is-unread'}`}>
                            <span className="nc-icon" style={{ background: meta.bg, color: meta.color }} aria-hidden="true">
                              <i className={`bi ${meta.icon}`} />
                            </span>
                            <div className="nc-body">
                              <div className="nc-top">
                                <div className="nc-top-main">
                                  <span className="nc-chip" style={{ background: meta.bg, color: meta.color }}>{meta.label}</span>
                                  <button type="button" className="nc-item-title" onClick={() => setSelectedNotification(item)}>
                                    {item.title}
                                    {!item.isRead && <span className="nc-dot" aria-label="Unread" />}
                                  </button>
                                </div>
                                <time className="nc-when" dateTime={item.createdAt} title={formatFullTimestamp(item.createdAt)}>
                                  {formatRelativeTime(item.createdAt)}
                                </time>
                              </div>
                              <p className="nc-msg">{item.message}</p>
                              <div className="nc-foot">
                                <span className="nc-from">
                                  {item.senderId?.name ? (
                                    <>
                                      From <strong>{item.senderId.name}</strong>
                                      {item.senderId.role ? ` · ${ROLE_NAMES[item.senderId.role] ?? item.senderId.role}` : ''} · {formatFullTimestamp(item.createdAt)}
                                    </>
                                  ) : (
                                    formatFullTimestamp(item.createdAt)
                                  )}
                                </span>
                                <span className="nc-actions">
                                  {!item.isRead && (
                                    <button type="button" className="nc-btn nc-btn-ghost nc-btn-sm" onClick={() => handleMarkAsRead(item._id)} disabled={markingIds.has(item._id) || markingAll}>
                                      {markingIds.has(item._id) ? <span className="spinner spinner-sm" aria-hidden="true" /> : <i className="bi bi-check2" aria-hidden="true" />}
                                      Mark as read
                                    </button>
                                  )}
                                  <button type="button" className="nc-btn nc-btn-sm" onClick={() => setSelectedNotification(item)}>
                                    Details
                                  </button>
                                  {link && (
                                    <button
                                      type="button"
                                      className="nc-btn nc-btn-primary nc-btn-sm"
                                      onClick={() => {
                                        if (!item.isRead) handleMarkAsRead(item._id);
                                        navigate(link);
                                      }}
                                    >
                                      Open <i className="bi bi-arrow-right" aria-hidden="true" />
                                    </button>
                                  )}
                                </span>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}

              {totalPages > 1 && (
                <Pagination currentPage={currentPage} totalPages={totalPages} totalItems={totalCount} pageSize={PAGE_SIZE} onPageChange={(p) => setCurrentPage(p)} />
              )}
            </section>
          </div>
        </>
      )}

      {/* Settings */}
      {activeTab === 'preferences' && (
        <section className="nc-settings" aria-labelledby="nc-settings-title">
          <div className="nc-settings-head">
            <div>
              <h2 id="nc-settings-title">Notification settings</h2>
              <p>Choose which events appear in your notifications. Turning one off stops new alerts of that kind.</p>
            </div>
          </div>

          {prefsSuccess && (
            <div className="nc-success" role="status">
              <i className="bi bi-check-circle-fill" aria-hidden="true" />
              <span>{prefsSuccess}</span>
            </div>
          )}

          {prefsLoading && !prefsLoaded ? (
            <div className="nc-list">
              {Array.from({ length: 3 }).map((_, i) => (
                <SkeletonCard key={i} lines={2} />
              ))}
            </div>
          ) : (
            <>
              <div className="nc-pref-groups">
                {prefGroups.map((g) => (
                  <div key={g.id} className="nc-pref-group">
                    <h3>
                      <i className={`bi ${g.icon}`} aria-hidden="true" /> {g.title}
                    </h3>
                    {g.fields.map((f) => (
                      <label key={f.key} className="nc-pref">
                        <span className="nc-pref-text">
                          <strong>{f.title}</strong>
                          <small>{f.description}</small>
                        </span>
                        <span className="nc-switch">
                          <input type="checkbox" role="switch" checked={preferences[f.key]} onChange={() => handleTogglePreference(f.key)} aria-label={f.title} />
                          <span aria-hidden="true" />
                        </span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              <div className="nc-settings-foot">
                <small>Changes apply after you save.</small>
                <button type="button" className="nc-btn" onClick={() => handleTabChange('all')}>
                  Cancel
                </button>
                <button type="button" className="nc-btn nc-btn-primary" onClick={handleSavePreferences} disabled={prefsSaving}>
                  {prefsSaving ? <span className="spinner spinner-sm" aria-hidden="true" /> : <i className="bi bi-check2" aria-hidden="true" />}
                  {prefsSaving ? 'Saving…' : 'Save settings'}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <NotificationDetailModal notification={selectedNotification} isOpen={Boolean(selectedNotification)} onClose={() => setSelectedNotification(null)} onMarkAsRead={handleMarkAsRead} />
    </div>
  );
};
