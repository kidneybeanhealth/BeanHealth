import React, { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { toast } from 'react-hot-toast';
import PrescriptionModalSelector from './prescriptions/PrescriptionModalSelector';
import DischargeCardModal from './modals/DischargeCardModal';
import PrescriptionModal from './modals/PrescriptionModal';
import ManageDrugsModal from './modals/ManageDrugsModal';
import ManageDiagnosesModal from './modals/ManageDiagnosesModal';
import DoctorTeamAuditModal from './modals/DoctorTeamAuditModal';
import FeedbackRegisterModal from './enterprise/FeedbackRegisterModal';
import TwoStepConfirmModal from './common/TwoStepConfirmModal';
import { withTimeout } from '../utils/requestUtils';
import { asRxTemplate, summariseDialysisHistory } from '../utils/dialysisRx';
import EnterpriseCKDSnapshotView from './EnterpriseCKDSnapshotView';
import DoctorPastRecordsPanel from './enterprise/DoctorPastRecordsPanel';
import {
    fetchReceptionPastRecords,
    admitPatientFromQueue,
    type ReceptionPastRecordPatient,
    type ReceptionReviewFilter,
} from '../services/enterpriseReviewService';
import AdmittedPatientsPanel, { type AdmittedPrescribeContext } from './enterprise/AdmittedPatientsPanel';
import AddToQueueModal from './enterprise/AddToQueueModal';
import QueuePatientMetricsPanel from './enterprise/QueuePatientMetricsPanel';
import { LogoIcon } from './icons/LogoIcon';
import DoctorSettingsModal from './modals/DoctorSettingsModal';
import { type DoctorActorSession } from '../utils/doctorActorSession';
import {
    fetchDepartmentQueueMetrics,
    type QueuePatientMetricsSnapshot,
} from '../services/departmentPatientMetricsService';

interface DoctorProfile {
    id: string;
    name: string;
    specialty: string;
    hospital_id: string;
    signature_url?: string;
    avatar_url?: string;
}

interface Patient {
    id: string;
    name: string;
    age: number;
    token_number: string;
    mr_number?: string | null;
    app_access_enabled?: boolean | null;
}

// Detect discharge cards by metadata flag OR legacy notes marker fallback.
// A discharge card is not an OP-queue visit, so it carries no token — and the
// `|| patient.token_number` fallbacks used for prescriptions would otherwise
// surface the patient's token from an earlier visit.
const isDischargeCardDoc = (rx: any) =>
    rx?.metadata?.documentType === 'discharge_card'
    || String(rx?.notes || '').startsWith('DocType: discharge_card');

// An in-patient Rx written during a stay is not an OP-queue visit either: its token is
// the admission row's number from an earlier visit (see handlePrescribeAdmitted), so it
// carries the same stale-token hazard as a discharge card. No legacy notes fallback —
// the marker only exists on rows written after this fix.
const isAdmittedRxDoc = (rx: any) => rx?.metadata?.visitType === 'admitted';

interface QueueItem {
    id: string;
    patient_id: string;
    doctor_id: string;
    queue_number: number;
    token_number: string;
    status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
    created_at: string;
    updated_at?: string;
    preparing_by?: string | null;
    /** Set when this row was added from the doctor/PA dashboard; NULL = reception. */
    added_by?: string | null;
    patient: Patient;
}

interface Medication {
    name: string;
    dosage: string;
    frequency: string;
    duration: string;
    instruction: string;
}

// Helper to format doctor name professionally
const formatDoctorName = (name: string) => {
    if (!name) return "";
    // Remove existing Dr prefix and any trailing dots/spaces
    let cleanName = name.replace(/^(dr\.?\s*)/i, "").trim();
    // Fix initials formatting (e.g., A.Divakar -> A. Divakar)
    cleanName = cleanName.replace(/([A-Z])\.(\S)/g, "$1. $2");
    return `Dr. ${cleanName}`;
};

const toLocalISODate = (date: Date): string => {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};

const getReviewFilterLabel = (filterKey: ReceptionReviewFilter): string => {
    if (filterKey === 'all') return 'All';
    if (filterKey === 'due_today') return 'Due Today';
    if (filterKey === 'due_tomorrow') return 'Due Tomorrow';
    if (filterKey === 'upcoming') return 'Upcoming';
    if (filterKey === 'overdue') return 'Over Due';
    if (filterKey === 'followup_needed') return 'Followup Needed';
    if (filterKey === 'review_completed') return 'Review Completed';
    return 'Not Completed';
};

const getReviewBadgeClass = (category: ReceptionReviewFilter): string => {
    if (category === 'due_today') return 'bg-orange-50 text-orange-700';
    if (category === 'due_tomorrow') return 'bg-sky-50 text-sky-700';
    if (category === 'upcoming') return 'bg-emerald-50 text-emerald-700';
    if (category === 'overdue') return 'bg-rose-50 text-rose-700';
    if (category === 'followup_needed') return 'bg-amber-50 text-amber-700';
    if (category === 'not_completed') return 'bg-red-50 text-red-700';
    return 'bg-gray-100 text-gray-600';
};

const formatPastDate = (value?: string | null): string => {
    if (!value) return '--';
    return new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const escapeHtml = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');

type CallLogStatus = 'picked' | 'not_picked';

interface CallLogTarget {
    patientId: string;
    mrNumber: string | null;
    patientName: string;
    reviewDate: string | null;
}

interface CallHistoryEntry {
    id: string;
    called_at: string;
    call_status: string | null;
    patient_response: string | null;
}

interface EnterpriseDoctorDashboardProps {
    doctor: DoctorProfile;
    onBack: () => void;
    actorSession?: DoctorActorSession | null;
    paActorAuthEnabled?: boolean;
}

const EnterpriseDoctorDashboard: React.FC<EnterpriseDoctorDashboardProps> = ({
    doctor,
    onBack,
    actorSession = null,
    paActorAuthEnabled = false,
}) => {
    const [queue, setQueue] = useState<QueueItem[]>([]);
    const [queueSearch, setQueueSearch] = useState('');
    const [queueSearchOpen, setQueueSearchOpen] = useState(false);
    const [loading, setLoading] = useState(true);
    const [showRxModal, setShowRxModal] = useState(false);
    const [showDischargeCardModal, setShowDischargeCardModal] = useState(false);
    // True when the open Rx/discharge modal belongs to an ADMITTED stay.
    // Admission documents must NOT reuse the queue-visit prescription row
    // (ON CONFLICT queue_id) — reusing preserves the old created_at, which
    // hides the document from the pharmacy's today-only list and overwrites
    // the original consultation prescription.
    const [admittedRxContext, setAdmittedRxContext] = useState(false);
    const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
    const [selectedQueueId, setSelectedQueueId] = useState<string | null>(null);
    const [medications, setMedications] = useState<Medication[]>([
        { name: '', dosage: '', frequency: '', duration: '', instruction: '' }
    ]);
    const [notes, setNotes] = useState('');
    const [hospitalLogo, setHospitalLogo] = useState<string | null>(null);
    const [queueMetricsByPatientId, setQueueMetricsByPatientId] = useState<Record<string, QueuePatientMetricsSnapshot>>({});
    // Bumped after a clinician saves metrics, to re-pull the queue snapshot
    const [queueMetricsRefreshToken, setQueueMetricsRefreshToken] = useState(0);
    // Which metric origin the queue panel shows — OPD by default
    const [queueMetricsSource, setQueueMetricsSource] = useState<'opd' | 'patient_app'>('opd');
    const [queueMetricsLoading, setQueueMetricsLoading] = useState(false);
    const [expandedQueuePatientIds, setExpandedQueuePatientIds] = useState<Set<string>>(new Set());
    // Which queue row's collapsed "Actions" menu is currently open (one at a time)
    const [actionsMenuQueueId, setActionsMenuQueueId] = useState<string | null>(null);

    const [viewMode, setViewMode] = useState<'queue' | 'history' | 'ckd_snapshot' | 'past_records' | 'admitted' | 'transplant'>('queue');
    const [historyList, setHistoryList] = useState<any[]>([]);

    const [showSettingsModal, setShowSettingsModal] = useState(false);
    const [showManageDrugsModal, setShowManageDrugsModal] = useState(false);
    const [showManageDiagnosesModal, setShowManageDiagnosesModal] = useState(false);
    const [showTeamAuditModal, setShowTeamAuditModal] = useState(false);
    const [showFeedbackModal, setShowFeedbackModal] = useState(false);
    // Local doctor state to handle updates (e.g. after signature upload)
    const [currentDoctor, setCurrentDoctor] = useState<DoctorProfile>(doctor);
    const isSendingToPharmacyRef = useRef(false);
    const isPastRxLoadingRef = useRef(false);
    // Fix 5: Ref tracks whether any modal is open — used inside interval/realtime closures
    // (state values go stale inside setInterval/channel callbacks; refs don't)
    const isModalOpenRef = useRef(false);

    const actorType = actorSession?.actorType || 'chief';
    const actorDisplayName = actorSession?.actorDisplayName || formatDoctorName(doctor.name);
    const canManageTeamAudit = Boolean(paActorAuthEnabled && actorSession?.actorType === 'chief' && actorSession?.sessionToken);
    /**
     * Patient feedback is for the chief doctors themselves (KKC, Oct 2026): not
     * reception, not a PA or junior working under the chief. Same chief check as
     * Team & Audit. A hospital without PA logins has only the doctor's own login,
     * so there it stays visible.
     */
    const canViewFeedback = !paActorAuthEnabled || Boolean(actorSession?.actorType === 'chief' && actorSession?.sessionToken);

    const logViewEvent = useCallback(async (
        eventType: string,
        payload?: {
            eventCategory?: 'view' | 'print' | 'auth' | 'write';
            patientId?: string | null;
            queueId?: string | null;
            prescriptionId?: string | null;
            route?: string;
            metadata?: Record<string, any>;
        }
    ) => {
        if (!paActorAuthEnabled || !actorSession?.sessionToken) return;
        try {
            await (supabase as any).rpc('doctor_log_view_event', {
                p_hospital_id: doctor.hospital_id,
                p_chief_doctor_id: doctor.id,
                p_session_token: actorSession.sessionToken,
                p_event_type: eventType,
                p_event_category: payload?.eventCategory || 'view',
                p_patient_id: payload?.patientId || null,
                p_queue_id: payload?.queueId || null,
                p_prescription_id: payload?.prescriptionId || null,
                p_route: payload?.route || `/enterprise-dashboard/doctors/${doctor.id}/dashboard`,
                p_metadata: payload?.metadata || {},
            });
        } catch (error) {
            console.warn('[EnterpriseDoctorDashboard] logViewEvent failed:', error);
        }
    }, [paActorAuthEnabled, actorSession?.sessionToken, doctor.hospital_id, doctor.id]);

    useEffect(() => {
        setCurrentDoctor(doctor);
    }, [doctor]);

    // Clear any stale "preparing" indicator this PA left from a prior session
    useEffect(() => {
        (supabase as any)
            .from('hospital_queues')
            .update({ preparing_by: null })
            .eq('doctor_id', doctor.id)
            .eq('preparing_by', actorDisplayName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const refreshDoctorProfile = async () => {
        try {
            const { data, error } = await supabase
                .from('hospital_doctors')
                .select('*')
                .eq('id', doctor.id)
                .single();
            if (data && !error) {
                setCurrentDoctor(data);
            }
        } catch (e) {
            console.error('Error refreshing doctor profile:', e);
        }
    };

    // Helper to get today's ISO date
    const getTodayISO = () => {
        const date = new Date();
        date.setHours(0, 0, 0, 0);
        return date.toISOString();
    };

    // Memoized fetch functions for background updates
    const fetchQueue = useCallback(async (isBackground = false) => {
        if (!isBackground) setLoading(true);
        try {
            console.log('Fetching queue for doctor:', doctor.id);
            const { data, error } = await supabase
                .from('hospital_queues' as any)
                .select(`
                    *,
                    patient:hospital_patients!hospital_queues_patient_id_fkey(*)
                `)
                .eq('doctor_id', doctor.id)
                .in('status', ['pending', 'in_progress'])
                .gte('created_at', getTodayISO()) // Filter: Today only
                .order('queue_number', { ascending: true });

            if (error) throw error;

            // Sort by token_number numerically (not lexicographically)
            const sortedData = (data || []).sort((a: any, b: any) => {
                const numA = parseInt(String(a.token_number || a.patient?.token_number || '').replace(/\D/g, '') || '0', 10);
                const numB = parseInt(String(b.token_number || b.patient?.token_number || '').replace(/\D/g, '') || '0', 10);
                return numA - numB;
            });
            setQueue(sortedData);
        } catch (error) {
            console.error('Error fetching queue:', error);
            if (!isBackground) toast.error('Failed to load patient list');
        } finally {
            if (!isBackground) setLoading(false);
        }
    }, [doctor.id]);

    const toggleQueuePatientMetrics = useCallback((patientId: string) => {
        setExpandedQueuePatientIds(prev => {
            const next = new Set(prev);
            if (next.has(patientId)) {
                next.delete(patientId);
            } else {
                next.add(patientId);
            }
            return next;
        });
    }, []);

    const fetchHistory = useCallback(async (isBackground = false) => {
        if (!isBackground) setLoading(true);
        try {
            const { data, error } = await supabase
                .from('hospital_queues' as any)
                .select(`
                    *,
                    patient:hospital_patients!hospital_queues_patient_id_fkey(*),
                    prescription:hospital_prescriptions!hospital_prescriptions_queue_id_fkey(
                        id,
                        status,
                        dispensed_at,
                        created_at,
                        metadata
                    )
                `)
                .eq('doctor_id', doctor.id)
                .eq('status', 'completed')
                .gte('created_at', getTodayISO()) // Filter: Today only
                .order('updated_at', { ascending: false });

            if (error) throw error;
            setHistoryList(data || []);
        } catch (error) {
            console.error('Error fetching history:', error);
            if (!isBackground) toast.error('Failed to load history');
        } finally {
            if (!isBackground) setLoading(false);
        }
    }, [doctor.id]);

    // Patient Database State (Past Records tab)
    const [pastRecords, setPastRecords] = useState<ReceptionPastRecordPatient[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [reviewFilter, setReviewFilter] = useState<ReceptionReviewFilter>('all');
    const [reviewDateFilter, setReviewDateFilter] = useState('');
    const [pastRecordsPage, setPastRecordsPage] = useState(0);
    const [hasMorePastRecords, setHasMorePastRecords] = useState(true);
    const [isLoadingMorePast, setIsLoadingMorePast] = useState(false);
    const [pastRecordsTotal, setPastRecordsTotal] = useState(0);
    const [expandedPatientId, setExpandedPatientId] = useState<string | null>(null);
    const [rxViewPatient, setRxViewPatient] = useState<any>(null);
    const [rxViewPrescription, setRxViewPrescription] = useState<any>(null);
    const [callLogTarget, setCallLogTarget] = useState<CallLogTarget | null>(null);
    const [callHistory, setCallHistory] = useState<CallHistoryEntry[]>([]);
    const [callHistoryLoading, setCallHistoryLoading] = useState(false);
    const [expandedCallHistoryPatientIds, setExpandedCallHistoryPatientIds] = useState<Set<string>>(new Set());
    const [callLogSubmitting, setCallLogSubmitting] = useState(false);
    const [callLogStatus, setCallLogStatus] = useState<CallLogStatus>('picked');
    const [callLogNotes, setCallLogNotes] = useState('');
    const [callLogNextDate, setCallLogNextDate] = useState('');
    const [callLogRescheduleDate, setCallLogRescheduleDate] = useState('');
    const PAST_RECORDS_PER_PAGE = 50;

    const fetchPastRecords = useCallback(async (isBackground = false, page = 0, append = false) => {
        if (!doctor.hospital_id) return;
        if (!isBackground && !append) setLoading(true);
        if (append) setIsLoadingMorePast(true);
        try {
            const result = await fetchReceptionPastRecords({
                hospitalId: doctor.hospital_id,
                page,
                pageSize: PAST_RECORDS_PER_PAGE,
                searchQuery,
                reviewFilter,
                reviewDate: reviewDateFilter,
            });

            setPastRecordsTotal(result.totalCount);
            setHasMorePastRecords(result.hasMore);
            setPastRecords(prev => append ? [...prev, ...result.patients] : result.patients);
            setPastRecordsPage(page);
        } catch (error) {
            console.error('Error fetching patients:', error);
            if (!isBackground) toast.error('Failed to load patients');
        } finally {
            if (!isBackground && !append) setLoading(false);
            if (append) setIsLoadingMorePast(false);
        }
    }, [doctor.hospital_id, searchQuery, reviewFilter, reviewDateFilter]);

    const openCallLog = async (patient: ReceptionPastRecordPatient) => {
        if (!doctor.hospital_id) return;
        setCallLogTarget({
            patientId: patient.id,
            mrNumber: patient.mr_number || null,
            patientName: patient.name,
            reviewDate: patient.latestReviewDate,
        });
        setCallHistory([]);
        setCallHistoryLoading(true);
        setCallLogStatus('picked');
        setCallLogNotes('');
        setCallLogNextDate('');
        setCallLogRescheduleDate('');

        try {
            const { data, error } = await (supabase as any)
                .from('hospital_patient_followups')
                .select('id, called_at, call_status, patient_response')
                .eq('hospital_id', doctor.hospital_id)
                .eq('patient_id', patient.id)
                .order('called_at', { ascending: false })
                .limit(15);

            if (error) throw error;
            setCallHistory((data || []) as CallHistoryEntry[]);
        } catch (error) {
            console.error('Call history fetch error:', error);
            toast.error('Failed to load call history');
            setCallHistory([]);
        } finally {
            setCallHistoryLoading(false);
        }
    };

    const closeCallLog = () => {
        setCallLogTarget(null);
        setCallHistory([]);
        setCallHistoryLoading(false);
        setCallLogSubmitting(false);
        setCallLogStatus('picked');
        setCallLogNotes('');
        setCallLogNextDate('');
        setCallLogRescheduleDate('');
    };

    const togglePatientCallHistory = (patientId: string) => {
        setExpandedCallHistoryPatientIds((prev) => {
            const next = new Set(prev);
            if (next.has(patientId)) {
                next.delete(patientId);
            } else {
                next.add(patientId);
            }
            return next;
        });
    };

    const handleLoadMorePastRecords = () => {
        fetchPastRecords(true, pastRecordsPage + 1, true);
    };

    const handleSearchPastRecords = async (e: React.FormEvent) => {
        e.preventDefault();
        setPastRecords([]);
        setPastRecordsPage(0);
        setHasMorePastRecords(true);
        await fetchPastRecords(false, 0, false);
    };

    // Loading timeout - prevents infinite loading state
    useEffect(() => {
        if (loading) {
            const timeout = setTimeout(() => {
                setLoading(false);
                toast.error('Loading timed out. Please try refreshing.');
            }, 15000); // 15 second timeout
            return () => clearTimeout(timeout);
        }
    }, [loading]);

    // Initial fetch
    useEffect(() => {
        if (viewMode === 'queue') {
            fetchQueue();
        } else if (viewMode === 'history') {
            fetchHistory();
        } else if (viewMode === 'past_records') {
            fetchPastRecords();
        }
    }, [doctor.id, viewMode, fetchQueue, fetchHistory, fetchPastRecords]);

    useEffect(() => {
        if (viewMode !== 'past_records') return;

        const debounce = setTimeout(() => {
            setPastRecords([]);
            setPastRecordsPage(0);
            setHasMorePastRecords(true);
            fetchPastRecords(true, 0, false);
        }, 350);

        return () => clearTimeout(debounce);
    }, [searchQuery, viewMode, reviewFilter, reviewDateFilter, fetchPastRecords]);

    useEffect(() => {
        const queuePatientIds = queue.map(item => item.patient_id).filter(Boolean);
        if (queuePatientIds.length === 0) {
            setExpandedQueuePatientIds(new Set());
            setQueueMetricsByPatientId({});
            return;
        }

        setExpandedQueuePatientIds(prev => {
            const next = new Set<string>();
            const allowed = new Set(queuePatientIds);
            prev.forEach(patientId => {
                if (allowed.has(patientId)) next.add(patientId);
            });
            return next;
        });
    }, [queue]);

    useEffect(() => {
        if (viewMode !== 'queue') return;

        const queuePatientIds = queue.map(item => item.patient_id).filter(Boolean);
        if (!doctor.hospital_id || queuePatientIds.length === 0) {
            setQueueMetricsByPatientId({});
            return;
        }

        let isActive = true;
        const loadQueueMetrics = async () => {
            setQueueMetricsLoading(true);
            try {
                const metrics = await fetchDepartmentQueueMetrics({
                    hospitalId: doctor.hospital_id,
                    patientIds: queuePatientIds,
                    doctorSpecialty: currentDoctor.specialty || null,
                    sources: [queueMetricsSource],
                });
                if (isActive) {
                    setQueueMetricsByPatientId(metrics);
                }
            } catch (error) {
                console.error('Failed to load queue patient metrics:', error);
            } finally {
                if (isActive) setQueueMetricsLoading(false);
            }
        };

        loadQueueMetrics();

        return () => {
            isActive = false;
        };
    }, [viewMode, queue, doctor.hospital_id, currentDoctor.specialty, queueMetricsRefreshToken, queueMetricsSource]);

    /** Re-pull queue metrics after a clinician records new values. */
    const refreshQueueMetrics = useCallback(() => {
        setQueueMetricsRefreshToken(t => t + 1);
    }, []);

    // Realtime subscription for queue updates with error handling
    useEffect(() => {
        if (!doctor.id) return;

        const channel = supabase
            .channel(`doctor-queue-${doctor.id}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'hospital_queues',
                    filter: `doctor_id=eq.${doctor.id}`
                },
                (payload) => {
                    console.log('Queue update received:', payload.eventType);
                    if (payload.eventType === 'INSERT') {
                        // Check if it's for today
                        if (new Date(payload.new.created_at) >= new Date(new Date().setHours(0, 0, 0, 0))) {
                            toast.success('New patient added to queue!', { duration: 3000 });
                        }
                    }
                    // Fix 5: Skip background refetch while a modal is open to prevent queue reorder
                    if (isModalOpenRef.current) return;

                    // Refetch in background based on viewMode
                    if (viewMode === 'queue') {
                        fetchQueue(true);
                    } else if (viewMode === 'history') {
                        fetchHistory(true);
                    } else if (viewMode === 'past_records') {
                        // Past records are derived from shared review data, so keep the tab in sync.
                        fetchPastRecords(true);
                    }
                }
            )
            .subscribe((status, err) => {
                if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                    console.error('Doctor realtime error:', err);
                    setTimeout(() => {
                        if (viewMode === 'queue') fetchQueue(true);
                        else if (viewMode === 'history') fetchHistory(true);
                        else if (viewMode === 'past_records') fetchPastRecords(true);
                    }, 3000);
                }
            });

        return () => {
            supabase.removeChannel(channel);
        };
    }, [doctor.id, viewMode, fetchQueue, fetchHistory, fetchPastRecords]);

    // Periodic health check - refresh data every 60 seconds when tab is visible
    useEffect(() => {
        const interval = setInterval(() => {
            // Fix 5: Skip polling while a modal is open
            if (document.visibilityState === 'visible' && !isModalOpenRef.current) {
                if (viewMode === 'queue') fetchQueue(true);
                else if (viewMode === 'history') fetchHistory(true);
                else if (viewMode === 'past_records') fetchPastRecords(true);
            }
        }, 60000); // Every 60 seconds
        return () => clearInterval(interval);
    }, [viewMode, fetchQueue, fetchHistory, fetchPastRecords]);

    // Refetch when tab becomes visible (handles browser tab switching)
    useEffect(() => {
        const handleVisibilityChange = () => {
            // Fix 5: Skip refetch while a modal is open
            if (document.visibilityState === 'visible' && !isModalOpenRef.current) {
                if (viewMode === 'queue') fetchQueue(true);
                else if (viewMode === 'history') fetchHistory(true);
                else if (viewMode === 'past_records') fetchPastRecords(true);
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [viewMode, fetchQueue, fetchHistory, fetchPastRecords]);

    useEffect(() => {
        if (viewMode === 'queue') {
            logViewEvent('view.queue.open', {
                route: `/enterprise-dashboard/doctors/${doctor.id}/dashboard`,
            });
        }
    }, [viewMode, logViewEvent, doctor.id]);

    // Fetch hospital logo
    useEffect(() => {
        const fetchHospitalLogo = async () => {
            if (!doctor.hospital_id) return;
            try {
                const { data } = await (supabase
                    .from('users') as any)
                    .select('avatar_url')
                    .eq('id', doctor.hospital_id)
                    .single() as { data: { avatar_url?: string } | null };
                if (data?.avatar_url) {
                    setHospitalLogo(data.avatar_url);
                }
            } catch (err) {
                console.warn('Could not fetch hospital logo:', err);
            }
        };
        fetchHospitalLogo();
    }, [doctor.hospital_id]);

    // Fetch all prescriptions for a history item (queue visit + patient fallback)
    const fetchPrescriptionsForItem = async (historyItem: any, mode: 'view' | 'edit') => {
        const toastId = toast.loading(mode === 'view' ? 'Opening prescription...' : 'Loading prescription...');
        try {
            // Fetch all prescriptions by queue_id
            const byQueue = await supabase
                .from('hospital_prescriptions' as any)
                .select(`
                    *,
                    patient:hospital_patients(*)
                `)
                .eq('doctor_id', doctor.id)
                .eq('queue_id', historyItem.id)
                .order('created_at', { ascending: false });

            let results: any[] = (byQueue.data as any[]) || [];

            // Also fetch any resent prescriptions (queue_id IS NULL) for same patient on same day
            if (historyItem.patient_id) {
                const todayStart = getTodayISO();
                const resent = await supabase
                    .from('hospital_prescriptions' as any)
                    .select(`
                        *,
                        patient:hospital_patients(*)
                    `)
                    .eq('doctor_id', doctor.id)
                    .eq('patient_id', historyItem.patient_id)
                    .is('queue_id', null)
                    .gte('created_at', todayStart)
                    .order('created_at', { ascending: false });

                if (resent.data && (resent.data as any[]).length > 0) {
                    // Deduplicate by id
                    const existingIds = new Set(results.map((r: any) => r.id));
                    for (const rx of (resent.data as any[])) {
                        if (!existingIds.has(rx.id)) results.push(rx);
                    }
                }
            }

            // Fallback: if no results by queue_id, try patient_id
            if (results.length === 0 && historyItem.patient_id) {
                const fallback = await supabase
                    .from('hospital_prescriptions' as any)
                    .select(`
                        *,
                        patient:hospital_patients(*)
                    `)
                    .eq('doctor_id', doctor.id)
                    .eq('patient_id', historyItem.patient_id)
                    .order('created_at', { ascending: false })
                    .limit(5);
                results = (fallback.data as any[]) || [];
            }

            if (results.length === 0) {
                toast.dismiss(toastId);
                toast.error('No prescription found for this visit');
                return;
            }

            toast.dismiss(toastId);

            // Sort by created_at descending
            results.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

            if (results.length === 1) {
                // Only 1 prescription — open directly
                if (mode === 'view') {
                    setSelectedHistoryItem(results[0]);
                } else {
                    setEditResendItem(results[0]);
                }
            } else {
                // Multiple prescriptions — show picker
                setPrescriptionPickerItems(results);
                setPrescriptionPickerMode(mode);
            }
        } catch (err) {
            console.error(err);
            toast.dismiss(toastId);
            toast.error('Could not load prescription');
        }
    };

    const handleViewPrescription = async (historyItem: any) => {
        await fetchPrescriptionsForItem(historyItem, 'view');
    };

    // History tab only: its rows are queue VISITS, so prescriptions are found by queue_id.
    const handleEditResend = async (historyItem: any) => {
        await fetchPrescriptionsForItem(historyItem, 'edit');
    };

    /**
     * Edit & Resend for a specific prescription — the button on each row of the
     * Visit History window (Past Records, Admitted Patients, Dialysis register).
     *
     * These used to go through handleEditResend, which expects a queue visit: it
     * looked for prescriptions whose queue_id was this PRESCRIPTION's id, found
     * none, and fell back to "this doctor's last 5" — a second picker for the Rx
     * already chosen, "No prescription found" for the other doctor's Rx, and an
     * older Rx missing from the list altogether. A dialysis Rx has no queue visit,
     * so it always took that path. Now it loads exactly the row that was clicked.
     *
     * Still only the logged-in doctor's own prescriptions — resending puts the new
     * document under this doctor and cancels the original, which is not something
     * to do to a colleague's Rx. That rule was always there; it now says so.
     */
    const handleEditResendPrescription = async (rx: any) => {
        if (!rx?.id) return;
        const toastId = toast.loading('Loading prescription...');
        try {
            const res = await withTimeout(
                ((supabase as any)
                    .from('hospital_prescriptions')
                    .select('*, patient:hospital_patients(*), prescribed_by:hospital_doctors(name)')
                    .eq('id', rx.id)
                    .eq('hospital_id', doctor.hospital_id)
                    .maybeSingle()) as any,
                12000,
                'Timed out while loading the prescription'
            ) as { data: any; error: any };
            if (res.error) throw res.error;
            if (!res.data) {
                toast.error('This prescription could not be found', { id: toastId });
                return;
            }
            const { prescribed_by, ...full } = res.data;
            if (full.doctor_id && full.doctor_id !== doctor.id) {
                const isDialysis = full.metadata?.visitType === 'dialysis';
                toast.error(
                    `Written by ${prescribed_by?.name || 'another doctor'} — Edit & Resend only corrects your own prescriptions.`
                    + (isDialysis ? ' To repeat it, use Dialysis Rx ▸ Load previous Rx.' : ''),
                    { id: toastId, duration: 7000 }
                );
                return;
            }
            toast.dismiss(toastId);
            setEditResendItem(full);
        } catch (err: any) {
            console.error('Edit & Resend load failed:', err);
            toast.error(err?.message || 'Could not load the prescription', { id: toastId });
        }
    };

    const handlePastRxForQueueItem = async (item: any) => {
        // Fix 4: Prevent double-click race — only one Past Rx fetch at a time
        if (isPastRxLoadingRef.current) return;
        isPastRxLoadingRef.current = true;

        setPastRxQueueItem(null);
        setSelectedPatient({
            ...item.patient,
            // The queue row's own token first: when a patient sits in two doctors'
            // queues, patient.token_number is the other visit's number.
            token_number: item.token_number || item.patient.token_number
        });
        setSelectedQueueId(item.id);

        const toastId = toast.loading('Loading past prescriptions...');
        try {
            const { data, error } = await supabase
                .from('hospital_prescriptions' as any)
                .select('*, patient:hospital_patients(*)')
                .eq('doctor_id', doctor.id)
                .eq('patient_id', item.patient_id)
                .order('created_at', { ascending: false })
                .limit(10);

            toast.dismiss(toastId);

            if (error) throw error;
            const results = (data as any[]) || [];

            if (results.length === 0) {
                toast.error('No past prescriptions found for this patient');
                return;
            }
            if (results.length === 1) {
                setPastRxQueueItem(results[0]);
            } else {
                setPrescriptionPickerItems(results);
                setPrescriptionPickerMode('queue-prescribe');
            }
        } catch (err) {
            toast.dismiss(toastId);
            toast.error('Could not load past prescriptions');
        } finally {
            isPastRxLoadingRef.current = false;
        }
    };

    const handleUpdateStatus = async (queueId: string, status: string) => {
        try {
            let error: any = null;
            if (paActorAuthEnabled && status === 'completed' && !actorSession?.sessionToken) {
                toast.error('Session expired. Please log in again.');
                return;
            }

            if (paActorAuthEnabled && actorSession?.sessionToken && status === 'completed') {
                const rpcResult = await (supabase as any).rpc('doctor_mark_queue_done', {
                    p_hospital_id: doctor.hospital_id,
                    p_chief_doctor_id: doctor.id,
                    p_session_token: actorSession.sessionToken,
                    p_queue_id: queueId,
                });
                error = rpcResult.error;
            } else {
                const updateResult = await (supabase
                    .from('hospital_queues') as any)
                    .update({ status } as any)
                    .eq('id', queueId);
                error = updateResult.error;
            }

            if (error) throw error;
            toast.success(`Patient marked as ${status.replace('_', ' ')}`);
            fetchQueue();
        } catch (error) {
            toast.error('Failed to update status');
        }
    };

    // Admit a patient directly from the live queue (no prescription).
    // Stamps hospital_queues with admission_status='admitted' and
    // sets status='completed' so the row leaves the live queue.
    const handleAdmitPatient = async (queueId: string) => {
        const toastId = toast.loading('Admitting patient...');
        try {
            await admitPatientFromQueue({ queueId, hospitalId: doctor.hospital_id });
            toast.success('Patient admitted', { id: toastId });
            fetchQueue(true);
            setAdmittedRefreshToken(t => t + 1);
        } catch (err) {
            console.error('[EnterpriseDoctorDashboard] admit failed', err);
            toast.error('Could not admit patient', { id: toastId });
        }
    };

    // Launch the prescribe flow for an already-admitted patient.
    // Reuses the same machinery as queue-row Prescribe: sets
    // selectedPatient + selectedQueueId and opens the Rx modal.
    const handlePrescribeAdmitted = async (ctx: AdmittedPrescribeContext) => {
        setSelectedPatient({
            id: ctx.patient.id,
            name: ctx.patient.name,
            age: ctx.patient.age,
            // An in-patient Rx has no OP token of its own — ctx.tokenNumber is the
            // admission row's token from an earlier visit. Drop it at the source so it
            // is neither printed on the paper nor carried to the pharmacy. Safe because
            // the token_number dedupe lookup in handleSendToPharmacy is skipped for
            // admission documents. Same treatment as handleDischargeCardAdmitted.
            token_number: '',
            mr_number: ctx.patient.mr_number || null,
            app_access_enabled: null,
        });
        setSelectedQueueId(ctx.queueId);
        setAdmittedRxContext(true);
        await setPreparingIndicator(ctx.queueId);
        setAdmittedRefreshToken(t => t + 1);
        setShowRxModal(true);
        logViewEvent('view.patient.open', { patientId: ctx.patientId, queueId: ctx.queueId });
    };

    const handleDischargeCardAdmitted = async (ctx: AdmittedPrescribeContext) => {
        setSelectedPatient({
            id: ctx.patient.id,
            name: ctx.patient.name,
            age: ctx.patient.age,
            // A discharge card has no OP token of its own — ctx.tokenNumber is the
            // admission row's token from an earlier visit. Drop it at the source so
            // nothing downstream can display or announce it.
            token_number: '',
            mr_number: ctx.patient.mr_number || null,
            app_access_enabled: null,
        });
        setSelectedQueueId(ctx.queueId);
        setAdmittedRxContext(true);
        await setPreparingIndicator(ctx.queueId);
        setAdmittedRefreshToken(t => t + 1);
        setShowDischargeCardModal(true);
        logViewEvent('view.patient.open', { patientId: ctx.patientId, queueId: ctx.queueId, type: 'discharge_card' } as any);
    };

    // Enforce ONE active pharmacy document per (patient, doctor): after a new
    // send, cancel this doctor's other still-pending documents for the patient
    // and remove them from the pharmacy queue — the same supersede pattern
    // Edit & Resend uses. Scoped per doctor so a patient deliberately seeing
    // two doctors keeps both prescriptions at the pharmacy. Dispensed
    // documents are never touched.
    const supersedePreviousPharmacyDocs = async (patientId: string, newPrescriptionId: string) => {
        try {
            const { data: stale } = await (supabase as any)
                .from('hospital_prescriptions')
                .select('id')
                .eq('hospital_id', doctor.hospital_id)
                .eq('doctor_id', doctor.id)
                .eq('patient_id', patientId)
                .eq('status', 'pending')
                .neq('id', newPrescriptionId);
            const staleIds = ((stale || []) as any[]).map((r) => r.id).filter(Boolean);
            if (staleIds.length === 0) return;
            await (supabase as any)
                .from('hospital_prescriptions')
                .update({ status: 'cancelled' })
                .in('id', staleIds);
            await (supabase as any)
                .from('hospital_pharmacy_queue')
                .delete()
                .in('prescription_id', staleIds);
        } catch (err) {
            console.warn('Supersede of previous pharmacy documents failed (non-critical):', err);
        }
    };

    /**
     * Report a failed pharmacy-queue sync instead of swallowing it.
     *
     * The prescription row is already saved by the time these writes run, so
     * throwing would show "Failed to send" for a document that does exist and
     * tempt a re-send (which creates a duplicate). But staying silent is worse:
     * the doctor sees "sent to Pharmacy!" while the row never reaches the
     * counter and the patient is never called. So: keep the save, and say
     * plainly that the pharmacy leg did not go through.
     */
    const reportPharmacySyncFailure = (error: any, what: string) => {
        if (!error) return false;
        console.error(`[Pharmacy sync] ${what} failed:`, error);
        toast.error(
            `Saved, but it did not reach the Pharmacy queue: ${error?.message || 'unknown error'}. Use Edit & Resend to retry.`,
            { duration: 8000 }
        );
        return true;
    };

    // ... (rest of handlers like handleMedChange, handleSendToPharmacy remain same)
    const handleAddMedication = () => {
        setMedications([...medications, { name: '', dosage: '', frequency: '', duration: '', instruction: '' }]);
    };

    const handleRemoveMedication = (index: number) => {
        const newMeds = [...medications];
        newMeds.splice(index, 1);
        setMedications(newMeds);
    };

    const handleMedChange = (index: number, field: keyof Medication, value: string) => {
        const newMeds = [...medications];
        newMeds[index][field] = value;
        setMedications(newMeds);
    };

    // Shared helper: keep hospital_patient_reviews in sync with the latest prescription review date.
    // Called from all prescription save paths. Non-critical — errors are warned, never thrown.
    const upsertReviewFromPrescription = async (
        patientId: string,
        prescriptionId: string,
        reviewDate: string | null,
        testsToReview: string | null,
        specialistsToReview: string | null
    ) => {
        if (!doctor.hospital_id) return;
        try {
            // Find the most recent pending/rescheduled review for this patient with THIS doctor.
            // Per-doctor scoping — patient-only matching can repoint the wrong doctor's review.
            const { data: existing } = await (supabase as any)
                .from('hospital_patient_reviews')
                .select('id')
                .eq('hospital_id', doctor.hospital_id)
                .eq('patient_id', patientId)
                .eq('doctor_id', doctor.id)
                .in('status', ['pending', 'rescheduled'])
                .order('next_review_date', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (existing?.id) {
                // Update existing review to latest prescription date
                await (supabase as any)
                    .from('hospital_patient_reviews')
                    .update({
                        next_review_date: reviewDate,
                        tests_to_review: testsToReview || null,
                        specialists_to_review: specialistsToReview || null,
                        source_prescription_id: prescriptionId,
                        status: 'pending',
                        cancelled_at: null,
                        completed_at: null,
                        updated_at: new Date().toISOString(),
                    })
                    .eq('id', existing.id);
            } else {
                // No active review — create one from this prescription
                await (supabase as any)
                    .from('hospital_patient_reviews')
                    .insert({
                        hospital_id: doctor.hospital_id,
                        patient_id: patientId,
                        doctor_id: doctor.id,
                        source_prescription_id: prescriptionId,
                        next_review_date: reviewDate,
                        tests_to_review: testsToReview || null,
                        specialists_to_review: specialistsToReview || null,
                        status: 'pending',
                    });
            }
        } catch (err) {
            console.warn('Review sync from prescription failed (non-critical):', err);
        }
    };

    const setPreparingIndicator = async (queueId: string) => {
        await (supabase as any)
            .from('hospital_queues')
            .update({ preparing_by: actorDisplayName })
            .eq('id', queueId);
    };

    const clearPreparingIndicator = async (queueId: string | null) => {
        if (!queueId) return;
        await (supabase as any)
            .from('hospital_queues')
            .update({ preparing_by: null })
            .eq('id', queueId);
    };

    const handleConfirmPrescribe = async () => {
        if (!prescribeCandidate) return;
        const { queueItem, mode } = prescribeCandidate;
        setPrescribeCandidate(null);
        setAdmittedRxContext(false); // normal live-queue visit — keep per-queue idempotency
        await setPreparingIndicator(queueItem.id);
        setSelectedPatient({
            ...queueItem.patient,
            token_number: queueItem.token_number || queueItem.patient.token_number
        });
        setSelectedQueueId(queueItem.id);
        if (mode === 'new') {
            setShowRxModal(true);
            logViewEvent('view.patient.open', { patientId: queueItem.patient_id, queueId: queueItem.id });
        } else {
            await handlePastRxForQueueItem(queueItem);
        }
    };

    const handleSendToPharmacy = async (
        prescriptionMeds: any[],
        prescriptionNotes: string,
        reviewContext?: { nextReviewDate: string | null; testsToReview: string; specialistsToReview: string },
        callbackPatientId?: string
    ) => {
        if (!selectedPatient || !selectedQueueId) return;

        // Fix 1: Verify the patient the modal was opened for still matches the parent state.
        // If another queue interaction silently changed selectedPatient, abort immediately.
        if (callbackPatientId && callbackPatientId !== selectedPatient.id) {
            toast.error(
                `SAFETY BLOCK: Patient identity mismatch detected! The modal was for a different patient than the current selection. Prescription NOT sent. Please close and re-open the prescription.`,
                { duration: 8000 }
            );
            console.error('[PATIENT SAFETY] Identity mismatch — modal patientId:', callbackPatientId, 'selectedPatient.id:', selectedPatient.id);
            return;
        }
        if (isSendingToPharmacyRef.current) return;
        isSendingToPharmacyRef.current = true;
        const toastId = toast.loading('Sending to pharmacy...');

        // Admission documents (discharge card / in-patient Rx during a stay) must be
        // NEW rows: the per-queue upsert would overwrite the visit's original
        // prescription and keep its old created_at, hiding the document from the
        // pharmacy's today-only list. queue_id stays null (partial unique index
        // ignores NULLs); the admission queue row is kept in metadata for tracing.
        const isAdmittedDoc = showDischargeCardModal || admittedRxContext;

        // An in-patient Rx written during a stay — the admitted case that is not a
        // discharge card. Tagged in metadata so the pharmacy can badge it "IP"; without
        // a marker a token-less row would render as a bare "—" at the counter.
        const isAdmittedRx = admittedRxContext && !showDischargeCardModal;

        // Neither a discharge card nor an in-patient Rx is an OP-queue visit, so neither
        // has a token of its own. Stamping the stored token reuses a number from an
        // earlier visit, which then collides with today's OP tokens on the pharmacy
        // display board — and gets announced aloud, pulling the wrong patient to the
        // counter. Same reasoning as dialysis (see handleSendDialysisToPharmacy).
        const docTokenNumber = isAdmittedDoc ? null : selectedPatient.token_number;

        try {
            if (paActorAuthEnabled && !actorSession?.sessionToken) {
                throw new Error('Session expired. Please log in again.');
            }

            if (paActorAuthEnabled && actorSession?.sessionToken) {
                const { data, error } = await (supabase as any).rpc('doctor_save_prescription_and_send', {
                    p_hospital_id: doctor.hospital_id,
                    p_chief_doctor_id: doctor.id,
                    p_session_token: actorSession.sessionToken,
                    p_patient_id: selectedPatient.id,
                    p_queue_id: isAdmittedDoc ? null : selectedQueueId,
                    p_token_number: docTokenNumber,
                    p_medications: prescriptionMeds,
                    p_notes: prescriptionNotes,
                    p_next_review_date: reviewContext?.nextReviewDate || null,
                    p_tests_to_review: reviewContext?.testsToReview || null,
                    p_specialists_to_review: reviewContext?.specialistsToReview || null,
                    p_metadata: {
                        actorType,
                        actorDisplayName,
                        documentType: showDischargeCardModal ? 'discharge_card' : 'prescription',
                        ...(isAdmittedRx ? { visitType: 'admitted' } : {}),
                        ...(isAdmittedDoc ? { admission_queue_id: selectedQueueId } : {})
                    }
                });

                if (error) throw error;
                const row = Array.isArray(data) ? data[0] : null;
                if (!row?.saved_prescription_id) {
                    throw new Error('Prescription was not saved');
                }

                // Sync review date from this prescription (RPC path)
                await upsertReviewFromPrescription(
                    selectedPatient.id,
                    row.saved_prescription_id,
                    reviewContext?.nextReviewDate || null,
                    reviewContext?.testsToReview || null,
                    reviewContext?.specialistsToReview || null
                );

                // Newest document supersedes this doctor's older pending ones at pharmacy
                await supersedePreviousPharmacyDocs(selectedPatient.id, row.saved_prescription_id);

                toast.success('Prescription sent to Pharmacy!', { id: toastId });
                await clearPreparingIndicator(selectedQueueId);
                setShowRxModal(false);
                // Must be reset here: clearing selectedPatient only unmounts the modal.
                // A sticky flag would tag the NEXT prescription as a discharge card
                // (null token + discharge_card metadata) and re-open this modal over it.
                setShowDischargeCardModal(false);
                setPastRxQueueItem(null);
                setSelectedQueueId(null);
                setSelectedPatient(null);
                fetchQueue(true);
                setAdmittedRefreshToken(t => t + 1);
                return;
            }

            let prescriptionId: string | null = null;

            // Idempotency: one prescription per queue visit — but NOT for admission
            // documents, which are always fresh rows (see isAdmittedDoc above).
            if (!isAdmittedDoc) {
                const existingByQueue = await supabase
                    .from('hospital_prescriptions' as any)
                    .select('id, status')
                    .eq('queue_id', selectedQueueId)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();
                const existingByQueueData = existingByQueue.data as any;

                if (existingByQueueData?.id) {
                    prescriptionId = existingByQueueData.id;
                } else {
                    // Fallback if queue_id column is not yet present in DB.
                    if (existingByQueue.error && String(existingByQueue.error.message || '').toLowerCase().includes('queue_id')) {
                        const legacyMatch = await supabase
                            .from('hospital_prescriptions' as any)
                            .select('id')
                            .eq('doctor_id', doctor.id)
                            .eq('patient_id', selectedPatient.id)
                            .eq('token_number', selectedPatient.token_number)
                            .gte('created_at', getTodayISO())
                            .order('created_at', { ascending: false })
                            .limit(1)
                            .maybeSingle();
                        const legacyMatchData = legacyMatch.data as any;
                        if (legacyMatchData?.id) {
                            prescriptionId = legacyMatchData.id;
                        }
                    }
                }
            }

            if (!prescriptionId) {
                const insertWithQueue = await supabase
                    .from('hospital_prescriptions' as any)
                    .insert({
                        hospital_id: doctor.hospital_id,
                        doctor_id: doctor.id,
                        patient_id: selectedPatient.id,
                        queue_id: isAdmittedDoc ? null : selectedQueueId,
                        token_number: docTokenNumber,
                        medications: prescriptionMeds,
                        notes: prescriptionNotes,
                        next_review_date: reviewContext?.nextReviewDate || null,
                        tests_to_review: reviewContext?.testsToReview || null,
                        specialists_to_review: reviewContext?.specialistsToReview || null,
                        status: 'pending',
                        metadata: {
                            actorType,
                            actorDisplayName,
                            documentType: showDischargeCardModal ? 'discharge_card' : 'prescription',
                            ...(isAdmittedRx ? { visitType: 'admitted' } : {}),
                            ...(isAdmittedDoc ? { admission_queue_id: selectedQueueId } : {})
                        }
                    } as any)
                    .select('id')
                    .single();

                // Backward compatibility for DBs where queue_id isn't migrated yet.
                if (
                    insertWithQueue.error &&
                    (
                        String(insertWithQueue.error.message || '').toLowerCase().includes('queue_id') ||
                        String(insertWithQueue.error.message || '').toLowerCase().includes('next_review_date') ||
                        String(insertWithQueue.error.message || '').toLowerCase().includes('tests_to_review') ||
                        String(insertWithQueue.error.message || '').toLowerCase().includes('specialists_to_review')
                    )
                ) {
                    const insertLegacy = await supabase
                        .from('hospital_prescriptions' as any)
                        .insert({
                            hospital_id: doctor.hospital_id,
                            doctor_id: doctor.id,
                            patient_id: selectedPatient.id,
                            token_number: docTokenNumber,
                            medications: prescriptionMeds,
                            notes: prescriptionNotes,
                            status: 'pending',
                            // metadata is JSONB and exists on every DB version, so the
                            // document-type markers survive this degraded path — without
                            // them a token-less admitted document renders as a bare "—".
                            metadata: {
                                actorType,
                                actorDisplayName,
                                documentType: showDischargeCardModal ? 'discharge_card' : 'prescription',
                                ...(isAdmittedRx ? { visitType: 'admitted' } : {})
                            }
                        } as any)
                        .select('id')
                        .single();
                    if (insertLegacy.error) throw insertLegacy.error;
                    prescriptionId = (insertLegacy.data as any)?.id || null;
                } else {
                    if (insertWithQueue.error) throw insertWithQueue.error;
                    prescriptionId = (insertWithQueue.data as any)?.id || null;
                }
            } else {
                const updateWithStructured = await (supabase
                    .from('hospital_prescriptions') as any)
                    .update({
                        medications: prescriptionMeds,
                        notes: prescriptionNotes,
                        next_review_date: reviewContext?.nextReviewDate || null,
                        tests_to_review: reviewContext?.testsToReview || null,
                        specialists_to_review: reviewContext?.specialistsToReview || null,
                        status: 'pending'
                    })
                    .eq('id', prescriptionId);

                if (
                    updateWithStructured.error &&
                    (
                        String(updateWithStructured.error.message || '').toLowerCase().includes('next_review_date') ||
                        String(updateWithStructured.error.message || '').toLowerCase().includes('tests_to_review') ||
                        String(updateWithStructured.error.message || '').toLowerCase().includes('specialists_to_review')
                    )
                ) {
                    const updateLegacy = await (supabase
                        .from('hospital_prescriptions') as any)
                        .update({
                            medications: prescriptionMeds,
                            notes: prescriptionNotes,
                            status: 'pending'
                        })
                        .eq('id', prescriptionId);
                    if (updateLegacy.error) throw updateLegacy.error;
                } else if (updateWithStructured.error) {
                    throw updateWithStructured.error;
                }
            }

            if (!prescriptionId) throw new Error('Prescription ID missing after save');

            // Sync queue row in an idempotent way.
            const existingQueue = await (supabase as any)
                .from('hospital_pharmacy_queue')
                .select('id')
                .eq('prescription_id', prescriptionId)
                .limit(1)
                .maybeSingle();

            let queueError: any = null;
            if (existingQueue.data?.id) {
                const updateQueue = await (supabase as any)
                    .from('hospital_pharmacy_queue')
                    .update({
                        patient_name: selectedPatient.name,
                        token_number: docTokenNumber,
                        status: 'waiting'
                    })
                    .eq('id', existingQueue.data.id);
                queueError = updateQueue.error;
            } else {
                const insertQueue = await (supabase as any)
                    .from('hospital_pharmacy_queue')
                    .insert({
                        hospital_id: doctor.hospital_id,
                        prescription_id: prescriptionId,
                        patient_name: selectedPatient.name,
                        token_number: docTokenNumber,
                        status: 'waiting'
                    });
                queueError = insertQueue.error;
            }

            reportPharmacySyncFailure(queueError, 'prescription queue sync');

            // Sync review date from this prescription (normal path)
            await upsertReviewFromPrescription(
                selectedPatient.id,
                prescriptionId!,
                reviewContext?.nextReviewDate || null,
                reviewContext?.testsToReview || null,
                reviewContext?.specialistsToReview || null
            );

            // Newest document supersedes this doctor's older pending ones at pharmacy
            await supersedePreviousPharmacyDocs(selectedPatient.id, prescriptionId!);

            toast.success('Prescription sent to Pharmacy!', { id: toastId });
            await clearPreparingIndicator(selectedQueueId);
            setShowRxModal(false);
            setShowDischargeCardModal(false); // see note in the RPC path above
            setPastRxQueueItem(null);
            setSelectedQueueId(null);
            setSelectedPatient(null);
            setAdmittedRefreshToken(t => t + 1);
            await handleUpdateStatus(selectedQueueId, 'completed');
        } catch (error: any) {
            console.error('Full Error Object:', error);
            // FK violation (23503) or our explicit patient_not_found guard in the RPC:
            // the queue has stale data — patient was deleted after the queue was loaded.
            const isPatientMissing =
                error?.code === '23503' && (error?.details || '').includes('hospital_patients') ||
                (error?.message || '').startsWith('patient_not_found');
            if (isPatientMissing) {
                toast.error('Patient record not found — the queue has been refreshed. Please try again.', { id: toastId });
                fetchQueue(true);
            } else {
                toast.error(`Failed to send: ${error.message || 'Unknown error'}`, { id: toastId });
            }
        } finally {
            isSendingToPharmacyRef.current = false;
        }
    };

    // Edit & Resend: always INSERT a new prescription row
    const handleResendToPharmacy = async (
        prescriptionMeds: any[],
        prescriptionNotes: string,
        reviewContext?: { nextReviewDate: string | null; testsToReview: string; specialistsToReview: string }
    ) => {
        if (!editResendItem?.patient) return;
        if (isSendingToPharmacyRef.current) return;
        isSendingToPharmacyRef.current = true;
        const toastId = toast.loading('Resending prescription...');
        const patient = editResendItem.patient;

        // Admission documents — discharge cards and in-patient Rx — carry no OP token
        // (see docTokenNumber in handleSendToPharmacy). The `|| patient.token_number`
        // fallback below would otherwise resurrect the patient's stale token on resend,
        // including for legacy rows saved before this fix — so resending an old
        // document also cleans it up.
        const resendTokenNumber = (isDischargeCardDoc(editResendItem) || isAdmittedRxDoc(editResendItem))
            ? null
            : (editResendItem.token_number || patient.token_number);

        // Carry the visit marker across the resend, or the new row loses its "IP"/"DIA"
        // badge at the pharmacy and shows a token-less "—" instead.
        const resendVisitType = (editResendItem as any)?.metadata?.visitType;

        try {
            // Always insert a new prescription (resend = new row, queue_id = null)
            const insertResult = await supabase
                .from('hospital_prescriptions' as any)
                .insert({
                    hospital_id: doctor.hospital_id,
                    doctor_id: doctor.id,
                    patient_id: patient.id,
                    queue_id: null,
                    token_number: resendTokenNumber,
                    medications: prescriptionMeds,
                    notes: prescriptionNotes,
                    next_review_date: reviewContext?.nextReviewDate || null,
                    tests_to_review: reviewContext?.testsToReview || null,
                    specialists_to_review: reviewContext?.specialistsToReview || null,
                    status: 'pending',
                    metadata: {
                        actorType,
                        actorDisplayName,
                        resent_from: editResendItem.id,
                        documentType: (editResendItem as any)?.metadata?.documentType || 'prescription',
                        ...(resendVisitType ? { visitType: resendVisitType } : {})
                    }
                } as any)
                .select('id')
                .single();

            if (insertResult.error) {
                // Fallback for DBs missing newer columns (next_review_date, tests_to_review, etc.)
                // metadata is a JSONB column that exists on all DB versions — always include it
                // so actor attribution is never lost even when the primary insert fails.
                const fallbackInsert = await supabase
                    .from('hospital_prescriptions' as any)
                    .insert({
                        hospital_id: doctor.hospital_id,
                        doctor_id: doctor.id,
                        patient_id: patient.id,
                        token_number: resendTokenNumber,
                        medications: prescriptionMeds,
                        notes: prescriptionNotes,
                        status: 'pending',
                        metadata: {
                            actorType,
                            actorDisplayName,
                            resent_from: editResendItem.id,
                            documentType: (editResendItem as any)?.metadata?.documentType || 'prescription',
                            ...(resendVisitType ? { visitType: resendVisitType } : {})
                        }
                    } as any)
                    .select('id')
                    .single();
                if (fallbackInsert.error) throw fallbackInsert.error;
                var prescriptionId = (fallbackInsert.data as any)?.id;
            } else {
                var prescriptionId = (insertResult.data as any)?.id;
            }

            if (!prescriptionId) throw new Error('Prescription ID missing after save');

            // Cancel the old prescription so it disappears from the pharmacy view,
            // and remove it from the pharmacy queue display as well.
            const oldPrescriptionId = editResendItem?.id;
            if (oldPrescriptionId && oldPrescriptionId !== prescriptionId) {
                await (supabase
                    .from('hospital_prescriptions' as any) as any)
                    .update({ status: 'cancelled' })
                    .eq('id', oldPrescriptionId);
                await (supabase as any)
                    .from('hospital_pharmacy_queue')
                    .delete()
                    .eq('prescription_id', oldPrescriptionId);
            }

            // Add to pharmacy queue
            const resendQueueResult = await (supabase as any)
                .from('hospital_pharmacy_queue')
                .insert({
                    hospital_id: doctor.hospital_id,
                    prescription_id: prescriptionId,
                    patient_name: patient.name,
                    token_number: resendTokenNumber,
                    status: 'waiting'
                });
            reportPharmacySyncFailure(resendQueueResult?.error, 'resend queue sync');

            // Sweep any OTHER still-pending documents by this doctor for the patient
            // (the block above only cancels the direct ancestor being resent)
            await supersedePreviousPharmacyDocs(patient.id, prescriptionId);

            // Sync review date from this resent prescription
            await upsertReviewFromPrescription(
                patient.id,
                prescriptionId,
                reviewContext?.nextReviewDate || null,
                reviewContext?.testsToReview || null,
                reviewContext?.specialistsToReview || null
            );

            toast.success('Prescription resent to Pharmacy!', { id: toastId });
            setEditResendItem(null);
            // Refresh data
            if (viewMode === 'history') fetchHistory(true);
            else if (viewMode === 'past_records') fetchPastRecords(true);
        } catch (error: any) {
            console.error('Resend error:', error);
            toast.error(`Failed to resend: ${error.message || 'Unknown error'}`, { id: toastId });
        } finally {
            isSendingToPharmacyRef.current = false;
        }
    };

    // View Item for History
    const [selectedHistoryItem, setSelectedHistoryItem] = useState<any>(null);
    const [markDoneCandidate, setMarkDoneCandidate] = useState<{ queueId: string; patientName: string } | null>(null);
    const [admitCandidate, setAdmitCandidate] = useState<{ queueId: string; patientName: string; mrNumber: string | null } | null>(null);
    const [admittedRefreshToken, setAdmittedRefreshToken] = useState(0);
    const [prescribeCandidate, setPrescribeCandidate] = useState<{ queueItem: QueueItem; mode: 'new' | 'past' } | null>(null);
    // "Add to my queue": the doctor/PA gives a patient a token when reception is busy.
    const [showAddToQueue, setShowAddToQueue] = useState(false);

    const handleAddedToQueue = useCallback(async ({ queueId, tokenNumber, patientId, prescribeNow }: {
        queueId: string; tokenNumber: string; patientId: string; prescribeNow: boolean;
    }) => {
        logViewEvent('write.queue.add_patient', {
            eventCategory: 'write',
            patientId,
            queueId,
            metadata: { token_number: tokenNumber, source: 'doctor_dashboard' },
        });
        fetchQueue(true);
        if (!prescribeNow) return;
        setShowAddToQueue(false);
        try {
            const { data, error } = await withTimeout(
                (supabase
                    .from('hospital_queues' as any)
                    .select(`*, patient:hospital_patients!hospital_queues_patient_id_fkey(*)`)
                    .eq('id', queueId)
                    .single()) as any,
                10000,
                'Timed out opening the new queue entry'
            ) as { data: any; error: any };
            if (error || !data) throw error || new Error('Queue entry not found');
            setViewMode('queue');
            // Same "Prescribe for … with MR …?" check as tapping Prescribe on the row.
            setPrescribeCandidate({ queueItem: data as QueueItem, mode: 'new' });
        } catch (err) {
            console.error('Open prescription after add failed:', err);
            toast.error(`Token ${tokenNumber} added. Open it from the queue to prescribe.`);
        }
    }, [fetchQueue, logViewEvent]);

    // Edit & Resend state
    const [editResendItem, setEditResendItem] = useState<any>(null);
    const [prescriptionPickerItems, setPrescriptionPickerItems] = useState<any[]>([]);
    const [prescriptionPickerMode, setPrescriptionPickerMode] = useState<'view' | 'edit' | 'queue-prescribe' | 'dialysis-prescribe'>('view');

    // Past Rx for queue item state
    const [pastRxQueueItem, setPastRxQueueItem] = useState<any>(null);

    // ── Dialysis Rx: standalone prescription for dialysis patients ──────────
    // Dialysis patients are not part of the OP live queue — they get dialysis,
    // then a prescription. Same Rx template and pharmacy routing as the queue,
    // but the document is a standalone row (queue_id = null) tagged
    // metadata.visitType = 'dialysis' so it can be reported on separately.
    const [showDialysisPicker, setShowDialysisPicker] = useState(false);
    const [dialysisSearch, setDialysisSearch] = useState('');
    const [dialysisResults, setDialysisResults] = useState<any[]>([]);
    const [dialysisSearching, setDialysisSearching] = useState(false);
    const [dialysisSearched, setDialysisSearched] = useState(false);
    const [dialysisPatient, setDialysisPatient] = useState<any>(null);
    // A previous dialysis Rx loaded as the starting point for a NEW one — the
    // live queue's Past Rx, for dialysis. The old prescription is never touched.
    const [dialysisPrefill, setDialysisPrefill] = useState<any>(null);
    // The patient the "which previous Rx?" picker is choosing for.
    const [dialysisLoadPatient, setDialysisLoadPatient] = useState<any>(null);
    const [dialysisLoadingFor, setDialysisLoadingFor] = useState<string | null>(null);
    // patient id -> how many dialysis Rx they have had, and when the last was.
    const [dialysisHistory, setDialysisHistory] = useState<Record<string, { count: number; lastAt: string }>>({});

    // Inline registration inside the Dialysis picker (saves a trip to reception)
    const emptyDialysisForm = { name: '', dob: '', age: '', gender: '', mrNumber: 'KNH/', fatherHusbandName: '', place: '', phone: '' };
    const [dialysisRegMode, setDialysisRegMode] = useState(false);
    const [dialysisForm, setDialysisForm] = useState({ ...emptyDialysisForm });
    const [dialysisSaving, setDialysisSaving] = useState(false);

    const resetDialysisPicker = () => {
        setShowDialysisPicker(false);
        setDialysisSearch('');
        setDialysisResults([]);
        setDialysisSearched(false);
        setDialysisRegMode(false);
        setDialysisForm({ ...emptyDialysisForm });
    };

    /**
     * Register a new patient from the Dialysis flow. Mirrors reception's
     * Past-Records registration: no token (outside the OP queue) and a
     * duplicate-MR guard so the same patient can't be created twice.
     */
    const handleRegisterDialysisPatient = async () => {
        const name = dialysisForm.name.trim();
        const trimmedMr = dialysisForm.mrNumber.trim();
        const mrNumber = (trimmedMr && trimmedMr.toUpperCase() !== 'KNH/') ? trimmedMr : '';
        if (!name || !mrNumber) {
            toast.error('Name and MR number are required');
            return;
        }
        setDialysisSaving(true);
        try {
            const { data: duplicate, error: dupErr } = await (supabase as any)
                .from('hospital_patients')
                .select('id, name')
                .eq('hospital_id', doctor.hospital_id)
                .eq('mr_number', mrNumber)
                .maybeSingle();
            if (dupErr) throw dupErr;
            if (duplicate?.id) {
                toast.error(`MR number already exists (${duplicate.name}) — search for them instead`);
                setDialysisSaving(false);
                return;
            }

            const { data: created, error: insertErr } = await (supabase as any)
                .from('hospital_patients')
                .insert({
                    hospital_id: doctor.hospital_id,
                    name,
                    age: dialysisForm.age.trim() || null,
                    gender: dialysisForm.gender || null,
                    token_number: null, // dialysis patients never enter the OP queue
                    mr_number: mrNumber,
                    father_husband_name: dialysisForm.fatherHusbandName.trim() || null,
                    place: dialysisForm.place.trim() || null,
                    phone: dialysisForm.phone.trim() || null,
                })
                .select('id, name, age, gender, phone, mr_number, beanhealth_id, father_husband_name, token_number')
                .single();
            if (insertErr) throw insertErr;

            toast.success(`${created.name} registered`);
            setDialysisPrefill(null);
            setDialysisPatient(created);   // straight into the prescription
            resetDialysisPicker();
        } catch (err: any) {
            console.error('Dialysis registration failed:', err);
            toast.error(err?.message || 'Could not register patient');
        } finally {
            setDialysisSaving(false);
        }
    };

    // Search registered patients by name or MR number (registration stays with reception)
    const runDialysisSearch = useCallback(async (term: string) => {
        const q = term.trim();
        if (!q) { setDialysisResults([]); setDialysisSearched(false); return; }
        setDialysisSearching(true);
        try {
            const escaped = q.replace(/[%_]/g, (m) => `\\${m}`);
            const { data, error } = await supabase
                .from('hospital_patients' as any)
                .select('id, name, age, gender, phone, mr_number, beanhealth_id, father_husband_name, token_number')
                .eq('hospital_id', doctor.hospital_id)
                .or(`name.ilike.%${escaped}%,mr_number.ilike.%${escaped}%`)
                .order('name', { ascending: true })
                .limit(25);
            if (error) throw error;
            const rows = (data as any[]) || [];
            setDialysisResults(rows);

            // Mark which results have had a dialysis Rx before, so the PA can see
            // at a glance who has one to load. Best-effort: a failure here only
            // hides the badges — New Rx and Load previous still work.
            const ids = rows.map(r => r.id).filter(Boolean);
            if (ids.length) {
                try {
                    const hist = await withTimeout(
                        (supabase
                            .from('hospital_prescriptions' as any)
                            .select('patient_id, created_at')
                            .eq('hospital_id', doctor.hospital_id)
                            .in('patient_id', ids)
                            .eq('metadata->>visitType', 'dialysis')
                            .order('created_at', { ascending: false })
                            .limit(1000)) as any,
                        10000,
                        'Timed out loading dialysis history'
                    ) as { data: any[] | null; error: any };
                    if (hist.error) throw hist.error;
                    const summary = summariseDialysisHistory(hist.data || []);
                    setDialysisHistory(prev => {
                        const next = { ...prev };
                        for (const id of ids) {
                            if (summary[id]) next[id] = summary[id];
                            else delete next[id];
                        }
                        return next;
                    });
                } catch (histErr) {
                    console.warn('Dialysis history summary failed (badges hidden):', histErr);
                }
            }
        } catch (err) {
            console.error('Dialysis patient search failed:', err);
            toast.error('Could not search patients');
            setDialysisResults([]);
        } finally {
            setDialysisSearching(false);
            setDialysisSearched(true);
        }
    }, [doctor.hospital_id]);

    const startNewDialysisRx = (p: any) => {
        setDialysisPrefill(null);
        setDialysisPatient(p);
        resetDialysisPicker();
    };

    /**
     * Load one of the patient's previous dialysis Rx into a NEW prescription —
     * the same thing Past Rx does for the live queue. Every doctor's dialysis Rx
     * for the patient is offered (the PA writes under the chief), newest first;
     * with only one there is nothing to choose, so it opens straight away.
     */
    const loadPreviousDialysisRx = async (p: any) => {
        if (dialysisLoadingFor) return;
        setDialysisLoadingFor(p.id);
        try {
            const res = await withTimeout(
                (supabase
                    .from('hospital_prescriptions' as any)
                    .select('*, patient:hospital_patients(*), doctor:hospital_doctors(name)')
                    .eq('hospital_id', doctor.hospital_id)
                    .eq('patient_id', p.id)
                    .eq('metadata->>visitType', 'dialysis')
                    .order('created_at', { ascending: false })
                    .limit(20)) as any,
                12000,
                'Timed out loading previous dialysis prescriptions'
            ) as { data: any[] | null; error: any };
            if (res.error) throw res.error;
            const rows = res.data || [];
            if (rows.length === 0) {
                toast.error('No previous dialysis prescription for this patient — start a new one');
                return;
            }
            resetDialysisPicker();
            if (rows.length === 1) {
                setDialysisPrefill(asRxTemplate(rows[0]));
                setDialysisPatient(p);
            } else {
                setDialysisLoadPatient(p);
                setPrescriptionPickerMode('dialysis-prescribe');
                setPrescriptionPickerItems(rows);
            }
        } catch (err: any) {
            console.error('Load previous dialysis Rx failed:', err);
            toast.error(err?.message || 'Could not load previous dialysis prescriptions');
        } finally {
            setDialysisLoadingFor(null);
        }
    };

    const closePrescriptionPicker = () => {
        setPrescriptionPickerItems([]);
        setDialysisLoadPatient(null);
    };

    // Debounced search while the picker is open
    useEffect(() => {
        if (!showDialysisPicker) return;
        const t = setTimeout(() => { runDialysisSearch(dialysisSearch); }, 350);
        return () => clearTimeout(t);
    }, [dialysisSearch, showDialysisPicker, runDialysisSearch]);

    const handleSendDialysisToPharmacy = async (
        prescriptionMeds: any[],
        prescriptionNotes: string,
        reviewContext?: { nextReviewDate: string | null; testsToReview: string; specialistsToReview: string }
    ) => {
        if (!dialysisPatient) return;
        if (isSendingToPharmacyRef.current) return;
        isSendingToPharmacyRef.current = true;
        const toastId = toast.loading('Sending dialysis prescription...');
        const patient = dialysisPatient;

        try {
            // Standalone document — never tied to an OP queue row
            const baseRow: any = {
                hospital_id: doctor.hospital_id,
                doctor_id: doctor.id,
                patient_id: patient.id,
                queue_id: null,
                // No OP token — dialysis patients are outside the live queue, and
                // reusing their stored token would collide with today's OP tokens.
                token_number: null,
                medications: prescriptionMeds,
                notes: prescriptionNotes,
                status: 'pending',
                metadata: {
                    actorType,
                    actorDisplayName,
                    documentType: 'prescription',
                    visitType: 'dialysis',
                    // Which earlier Rx this one was started from, if any. Not
                    // resent_from: that means "replaces", and this replaces nothing.
                    ...(dialysisPrefill?.id ? { loaded_from: dialysisPrefill.id } : {}),
                },
            };

            let insertResult = await supabase
                .from('hospital_prescriptions' as any)
                .insert({
                    ...baseRow,
                    next_review_date: reviewContext?.nextReviewDate || null,
                    tests_to_review: reviewContext?.testsToReview || null,
                    specialists_to_review: reviewContext?.specialistsToReview || null,
                } as any)
                .select('id')
                .single();

            // Fallback for DBs missing the newer review columns
            if (insertResult.error) {
                insertResult = await supabase
                    .from('hospital_prescriptions' as any)
                    .insert(baseRow)
                    .select('id')
                    .single();
            }
            if (insertResult.error) throw insertResult.error;

            const prescriptionId = (insertResult.data as any)?.id;
            if (!prescriptionId) throw new Error('Prescription ID missing after save');

            // Route to pharmacy exactly like a live-queue prescription
            const dialysisQueueResult = await (supabase as any)
                .from('hospital_pharmacy_queue')
                .insert({
                    hospital_id: doctor.hospital_id,
                    prescription_id: prescriptionId,
                    patient_name: patient.name,
                    token_number: null, // dialysis has no OP token — shown as "DIA" at pharmacy
                    status: 'waiting',
                });
            reportPharmacySyncFailure(dialysisQueueResult?.error, 'dialysis queue sync');

            await upsertReviewFromPrescription(
                patient.id,
                prescriptionId,
                reviewContext?.nextReviewDate || null,
                reviewContext?.testsToReview || null,
                reviewContext?.specialistsToReview || null
            );

            await supersedePreviousPharmacyDocs(patient.id, prescriptionId);

            toast.success('Dialysis prescription sent to Pharmacy!', { id: toastId });
            setDialysisPatient(null);
            setDialysisPrefill(null);
            if (viewMode === 'history') fetchHistory(true);
            else if (viewMode === 'past_records') fetchPastRecords(true);
        } catch (error: any) {
            console.error('Dialysis send error:', error);
            toast.error(`Failed to send: ${error.message || 'Unknown error'}`, { id: toastId });
        } finally {
            isSendingToPharmacyRef.current = false;
        }
    };

    // Fix 3 & 5: Track whether any prescription modal is open.
    // Used to (a) block queue button clicks and (b) suppress background refetches.
    const isAnyModalOpen = showRxModal || showDischargeCardModal || !!pastRxQueueItem || prescriptionPickerItems.length > 0 || !!editResendItem || !!selectedHistoryItem || !!prescribeCandidate || !!dialysisPatient || showDialysisPicker;

    // Fix 5: Keep the ref in sync so interval/realtime closures see the latest value
    useEffect(() => { isModalOpenRef.current = isAnyModalOpen; }, [isAnyModalOpen]);


    /**
     * Patient Feedback, Team & Audit, settings and reload. Rendered in the header
     * below xl (under Dialysis Rx / BeanHealth AI) and beside the tabs on wide
     * screens. Icon-only on a phone; the name is in the title and aria-label.
     */
    const toolBtn = 'inline-flex items-center justify-center gap-1.5 p-2 sm:px-3 sm:py-2 bg-white rounded-2xl border border-gray-200 transition-all shadow-sm text-sm font-bold whitespace-nowrap';
    const renderToolButtons = () => (
        <div className="flex items-center gap-2 flex-wrap">
            {/* Chief doctors only — see canViewFeedback. Same register as
                Past Records ▸ Reports ▸ Patient Feedback, one click instead of three. */}
            {canViewFeedback && (
                <button
                    onClick={() => setShowFeedbackModal(true)}
                    className={`${toolBtn} text-gray-700 hover:text-orange-700 hover:border-orange-200`}
                    title="Patient Feedback"
                    aria-label="Patient Feedback"
                >
                    <svg className="w-5 h-5 sm:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M21 12c0 4.418-4.03 8-9 8a9.86 9.86 0 01-4-.83L3 20l1.4-3.72A7.6 7.6 0 013 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
                    <span className="hidden sm:inline">Patient Feedback</span>
                </button>
            )}
            {canManageTeamAudit && (
                <button
                    onClick={() => setShowTeamAuditModal(true)}
                    className={`${toolBtn} text-gray-700 hover:text-blue-700 hover:border-blue-200`}
                    title="Team & Audit"
                    aria-label="Team & Audit"
                >
                    <svg className="w-5 h-5 sm:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                    <span className="hidden sm:inline">Team &amp; Audit</span>
                </button>
            )}
            <button
                onClick={() => setShowSettingsModal(true)}
                className={`p-2 sm:p-2.5 bg-white text-gray-500 hover:text-blue-600 rounded-2xl border border-gray-200 hover:border-blue-200 transition-all shadow-sm flex-shrink-0 ${currentDoctor.signature_url ? '' : 'animate-pulse ring-2 ring-blue-500/20'}`}
                title="Doctor Settings & Signature"
                aria-label="Doctor Settings & Signature"
            >
                <div className="relative">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                    {!currentDoctor.signature_url && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-blue-500 rounded-full border border-white"></span>
                    )}
                </div>
            </button>
            <button
                onClick={() => viewMode === 'queue' ? fetchQueue() : fetchHistory()}
                className="p-2 sm:p-2.5 bg-white text-gray-400 hover:text-gray-900 rounded-2xl border border-gray-200 hover:border-gray-300 transition-all shadow-sm flex-shrink-0"
                title="Reload"
                aria-label="Reload"
            >
                <svg className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
            </button>
        </div>
    );

    return (
        <div className="min-h-screen bg-gray-100 dark:bg-black font-sans selection:bg-secondary-100 selection:text-secondary-900">
            {/* Nav - Floating Glassmorphism Header */}
            <div className="sticky top-0 z-50 flex justify-center pointer-events-none px-4 sm:px-6">
                <div className="absolute top-0 left-0 right-0 h-20 bg-gradient-to-b from-gray-100 via-gray-100/80 to-transparent dark:from-black dark:via-black/80 dark:to-transparent pointer-events-none" />

                <header className="pointer-events-auto relative mt-2 sm:mt-4 w-full max-w-7xl h-16 sm:h-20 bg-white/80 dark:bg-[#8AC43C]/[0.08] backdrop-blur-xl saturate-150 rounded-2xl sm:rounded-3xl border border-gray-200 dark:border-[#8AC43C]/15 flex items-center transition-all duration-300 shadow-sm md:shadow-2xl dark:shadow-[0_0_20px_rgba(138,196,60,0.1)]">
                    <div className="w-full flex items-center justify-between px-4 sm:px-6 lg:px-8">
                        {/* Left Section - Back + BeanHealth Logo & Enterprise Tagline */}
                        <div className="flex items-center gap-2 sm:gap-4 overflow-hidden">
                            <button
                                onClick={onBack}
                                className="p-2 sm:p-3 text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10 rounded-full transition-all flex-shrink-0 active:scale-95"
                                title="Back to Doctors List"
                            >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                </svg>
                            </button>
                            <div className="w-px h-8 bg-gray-200 dark:bg-white/10 flex-shrink-0" />

                            <div
                                onClick={onBack}
                                className="flex items-center gap-2.5 cursor-pointer active:scale-95 transition-transform group/logo"
                            >
                                <div className="h-8 w-8 sm:h-10 sm:w-10 rounded-full flex items-center justify-center flex-shrink-0 bg-white dark:bg-white/5 border border-gray-100 dark:border-white/10 shadow-[0_2px_10px_rgba(0,0,0,0.05)] transition-all duration-300">
                                    <LogoIcon className="w-6 h-6 sm:w-8 sm:h-8 transition-transform duration-300" />
                                </div>
                                <div className="flex flex-col justify-center min-w-0">
                                    <h2 className="text-sm sm:text-lg md:text-xl font-bold leading-none tracking-tight">
                                        <span className="text-primary-500 dark:text-[#e6b8a3]">Bean</span>
                                        <span className="text-secondary-500">Health</span>
                                    </h2>
                                    <p className="text-[7px] sm:text-[9px] font-bold text-[#717171] dark:text-[#a0a0a0] tracking-[0.2em] mt-0.5 uppercase truncate">Enterprise Portal</p>
                                </div>
                            </div>
                        </div>

                        {/* Right Section - Hospital Logo & Name */}
                        <div className="flex items-center gap-1.5 sm:gap-4 flex-shrink-0">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center overflow-hidden border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-sm">
                                    {hospitalLogo ? (
                                        <img
                                            src={hospitalLogo}
                                            alt="Hospital"
                                            className="w-full h-full object-cover"
                                        />
                                    ) : (
                                        <span className="text-xs sm:text-sm font-bold text-gray-700 dark:text-gray-300">H</span>
                                    )}
                                </div>
                                <div className="hidden md:block text-right">
                                    <p className="text-sm font-bold text-gray-900 dark:text-white leading-none">
                                        {formatDoctorName(currentDoctor.name)}
                                    </p>
                                    <p className="text-[10px] font-bold text-[#717171] dark:text-[#a0a0a0] tracking-wide mt-1 uppercase leading-none">{currentDoctor.specialty || 'GENERAL MEDICINE'}</p>
                                    {paActorAuthEnabled && (
                                        <div className="mt-2 inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-blue-50 text-blue-700 text-[10px] font-bold border border-blue-100">
                                            <span>{actorType === 'chief' ? 'Chief' : `Jr. ${actorDisplayName}`}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </header>
            </div>

            <div className="max-w-7xl mx-auto px-3 sm:px-6 py-6 sm:py-8">
                {/* Title & Controls Section */}
                <div className="flex flex-col gap-4 mb-6 sm:mb-8 md:mb-10">
                    {/* Row 1: Title + CKD button */}
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                        <div>
                            <h2 className="text-xl sm:text-2xl md:text-3xl font-bold text-gray-900 tracking-tight">
                                {formatDoctorName(currentDoctor.name)}
                            </h2>
                            <p className="text-sm sm:text-base md:text-lg text-gray-700 mt-1">Manage your patient queue and consultations</p>
                            {paActorAuthEnabled && (
                                <div className="mt-2 inline-flex items-center px-3 py-1 rounded-full bg-blue-50 border border-blue-100 text-blue-700 text-xs font-bold">
                                    {actorType === 'chief' ? 'Logged in as Chief' : `Logged in as Jr. ${actorDisplayName}`}
                                </div>
                            )}
                        </div>
                        <div className="flex flex-col items-stretch sm:items-end gap-3 w-full sm:w-auto flex-shrink-0">
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3 w-full sm:w-auto">
                        <button
                            onClick={() => setShowDialysisPicker(true)}
                            className="inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 bg-cyan-600 text-white rounded-xl border border-cyan-600 hover:bg-cyan-700 transition-all shadow-sm shadow-cyan-600/25 text-xs sm:text-sm font-bold whitespace-nowrap w-full sm:w-auto"
                            title="Send a prescription for a dialysis patient (not in the OP queue)"
                        >
                            <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3c3.2 3.4 5 6.1 5 8.4A5 5 0 017 11.4C7 9.1 8.8 6.4 12 3z" />
                            </svg>
                            <span className="uppercase tracking-wide">Dialysis Rx</span>
                        </button>
                        <button
                            onClick={() => setViewMode('ckd_snapshot')}
                            className="relative group overflow-hidden rounded-xl w-full sm:w-auto flex-shrink-0"
                            style={{ background: 'linear-gradient(135deg, #9333ea, #ec4899)', padding: '2px' }}
                        >
                            <div
                                className="absolute inset-[-2px] rounded-xl opacity-75 group-hover:opacity-100 transition-opacity"
                                style={{
                                    background: 'linear-gradient(90deg, #ff0000, #ff7f00, #ffff00, #00ff00, #0000ff, #8b00ff, #ff0000)',
                                    backgroundSize: '400% 400%',
                                    animation: 'rainbow-slide 3s linear infinite',
                                    zIndex: 0
                                }}
                            />
                            <div className="relative flex items-center justify-center gap-2 px-4 sm:px-6 py-2.5 sm:py-3 bg-gradient-to-r from-purple-600 to-pink-500 rounded-[10px] text-white font-bold text-xs sm:text-sm z-10 whitespace-nowrap">
                                <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                                </svg>
                                <span className="uppercase tracking-wide">BeanHealth AI</span>
                            </div>
                        </button>
                        </div>
                        {/* Below xl the tool buttons live here, so the tabs below get a full row. */}
                        <div className="xl:hidden flex sm:justify-end">{renderToolButtons()}</div>
                        </div>
                    </div>

                    {/* Row 2: tabs. Below xl the tool buttons sit in the header above, so the
                        tabs get the full width: five equal segments (3 + 2 on a phone) and no
                        sideways scroll strip hiding behind other buttons. */}
                    <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
                        <div className="bg-white p-1 rounded-2xl border border-gray-200 shadow-sm grid grid-cols-3 sm:grid-cols-5 gap-1 w-full xl:max-w-3xl">
                            <button
                                onClick={() => setViewMode('queue')}
                                className={`px-2 md:px-4 py-2 rounded-xl text-center text-xs md:text-sm font-bold transition-all duration-200 whitespace-nowrap ${viewMode === 'queue' ? 'bg-black text-white shadow-md' : 'text-gray-700 hover:text-black hover:bg-gray-50'}`}
                            >
                                Active Queue
                            </button>
                            <button
                                onClick={() => setViewMode('history')}
                                className={`px-2 md:px-4 py-2 rounded-xl text-center text-xs md:text-sm font-bold transition-all duration-200 whitespace-nowrap ${viewMode === 'history' ? 'bg-black text-white shadow-md' : 'text-gray-700 hover:text-black hover:bg-gray-50'}`}
                            >
                                History Log
                            </button>
                            <button
                                onClick={() => setViewMode('past_records')}
                                className={`px-2 md:px-4 py-2 rounded-xl text-center text-xs md:text-sm font-bold transition-all duration-200 whitespace-nowrap ${viewMode === 'past_records' ? 'bg-black text-white shadow-md' : 'text-gray-700 hover:text-black hover:bg-gray-50'}`}
                            >
                                Past Records
                            </button>
                            <button
                                onClick={() => setViewMode('admitted')}
                                className={`px-2 md:px-4 py-2 rounded-xl text-center text-xs md:text-sm font-bold transition-all duration-200 whitespace-nowrap ${viewMode === 'admitted' ? 'bg-rose-600 text-white shadow-md' : 'text-gray-700 hover:text-rose-700 hover:bg-rose-50'}`}
                            >
                                Admitted
                            </button>
                            <button
                                onClick={() => setViewMode('transplant')}
                                className={`px-2 md:px-4 py-2 rounded-xl text-center text-xs md:text-sm font-bold transition-all duration-200 whitespace-nowrap ${viewMode === 'transplant' ? 'bg-teal-600 text-white shadow-md' : 'text-gray-700 hover:text-teal-700 hover:bg-teal-50'}`}
                                title="Kidney and liver transplant recipients, with their own follow-up list"
                            >
                                Transplant
                            </button>
                        </div>
                        <div className="hidden xl:flex">{renderToolButtons()}</div>
                    </div>
                </div>
            </div>

            {/* Rainbow animation keyframes - injected via style tag */}
            <style>{`
                @keyframes rainbow-slide {
                    0% { background-position: 0% 50%; }
                    100% { background-position: 400% 50%; }
                }
            `}</style>

            {viewMode === 'ckd_snapshot' ? (
                <EnterpriseCKDSnapshotView
                    doctor={doctor}
                    onBack={() => setViewMode('queue')}
                />
            ) : viewMode === 'past_records' ? (
                <DoctorPastRecordsPanel
                    key="past_records"
                    doctor={currentDoctor}
                    canViewFeedback={canViewFeedback}
                    onBack={() => setViewMode('queue')}
                    onViewPrescription={handleViewPrescription}
                    onEditResend={handleEditResendPrescription}
                />
            ) : viewMode === 'transplant' ? (
                <DoctorPastRecordsPanel
                    key="transplant"
                    cohort="transplant"
                    doctor={currentDoctor}
                    onBack={() => setViewMode('queue')}
                    onViewPrescription={handleViewPrescription}
                    onEditResend={handleEditResendPrescription}
                />
            ) : viewMode === 'admitted' ? (
                <AdmittedPatientsPanel
                    key={`admitted-${admittedRefreshToken}`}
                    hospitalId={currentDoctor.hospital_id}
                    doctor={currentDoctor}
                    enablePrescribe={true}
                    enableDischargeCard={true}
                    onPrescribe={handlePrescribeAdmitted}
                    onDischargeCard={handleDischargeCardAdmitted}
                    onEditResend={handleEditResendPrescription}
                    onReturnedToQueue={() => fetchQueue(true)}
                    actorDisplayName={actorDisplayName}
                    clinicLogo={hospitalLogo || undefined}
                />
            ) : (
                <div className="bg-white rounded-3xl shadow-xl shadow-gray-100/50 border border-gray-100 overflow-hidden min-h-[500px]">
                    {viewMode === 'queue' ? (
                        <>
                            <div className="px-4 sm:px-8 py-4 sm:py-6 border-b border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
                                <div className="flex items-center gap-3">
                                    <h3 className="font-bold text-gray-900 text-lg">Current Queue</h3>
                                    <div className="relative flex items-center">
                                        <svg className="absolute left-2.5 w-4 h-4 text-gray-400 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                        </svg>
                                        <input
                                            type="text"
                                            value={queueSearch}
                                            onChange={e => setQueueSearch(e.target.value)}
                                            placeholder="Name or MR…"
                                            className="pl-8 pr-8 py-1.5 text-sm rounded-lg border border-gray-200 bg-white focus:outline-none focus:ring-2 focus:ring-gray-300 w-44"
                                        />
                                        {queueSearch && (
                                            <button
                                                onClick={() => setQueueSearch('')}
                                                className="absolute right-2 text-gray-400 hover:text-gray-600"
                                            >
                                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                                </svg>
                                            </button>
                                        )}
                                    </div>
                                    <span className="text-sm font-medium text-gray-700 sm:hidden">{queue.length} waiting</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 sm:gap-3 mt-3 sm:mt-0 w-full sm:w-auto">
                                    <button
                                        onClick={() => setShowAddToQueue(true)}
                                        className="flex-1 sm:flex-none px-3 sm:px-4 py-2 text-xs sm:text-sm font-bold text-white bg-gray-900 rounded-xl hover:bg-black shadow-lg shadow-gray-900/20 transition-all hover:-translate-y-0.5 flex items-center justify-center gap-1.5 sm:gap-2 shrink-0 min-w-[120px]"
                                        title="Give a patient a token when reception is busy"
                                    >
                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                        </svg>
                                        <span>Add Patient</span>
                                    </button>
                                    <button
                                        onClick={() => setShowManageDrugsModal(true)}
                                        className="flex-1 sm:flex-none px-3 sm:px-4 py-2 text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-purple-500 to-pink-500 rounded-xl hover:from-purple-600 hover:to-pink-600 shadow-lg shadow-purple-500/25 transition-all hover:-translate-y-0.5 flex items-center justify-center gap-1.5 sm:gap-2 shrink-0 min-w-[120px]"
                                    >
                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                        </svg>
                                        <span>Manage Drugs</span>
                                    </button>
                                    <button
                                        onClick={() => setShowManageDiagnosesModal(true)}
                                        className="flex-1 sm:flex-none px-3 sm:px-4 py-2 text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-emerald-500 to-teal-500 rounded-xl hover:from-emerald-600 hover:to-teal-600 shadow-lg shadow-emerald-500/25 transition-all hover:-translate-y-0.5 flex items-center justify-center gap-1.5 sm:gap-2 shrink-0 min-w-[120px]"
                                    >
                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                        </svg>
                                        <span>Manage Diag</span>
                                    </button>
                                    <span className="hidden sm:inline text-sm font-medium text-gray-700 ml-2">{queue.length} Patients Waiting</span>
                                </div>
                            </div>

                            {loading ? (
                                <div className="p-20 text-center">
                                    <div className="animate-spin w-8 h-8 border-2 border-gray-300 border-t-black rounded-full mx-auto mb-4"></div>
                                    <p className="text-gray-700">Loading active patients...</p>
                                </div>
                            ) : queue.length === 0 ? (
                                <div className="p-24 text-center flex flex-col items-center justify-center">
                                    <div className="w-16 h-16 bg-gray-50 rounded-2xl flex items-center justify-center mb-4 text-gray-600">
                                        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
                                    </div>
                                    <h3 className="text-lg font-bold text-gray-900">Queue is Empty</h3>
                                    <p className="text-gray-700 mt-1">No patients are currently waiting for consultation.</p>
                                </div>
                            ) : (
                                <div className={`divide-y divide-gray-50 ${isAnyModalOpen ? 'pointer-events-none opacity-60' : ''}`}>
                                    {queue.filter(item => {
                                        if (!queueSearch.trim()) return true;
                                        const q = queueSearch.toLowerCase();
                                        return item.patient.name?.toLowerCase().includes(q) || item.patient.mr_number?.toLowerCase().includes(q);
                                    }).map((item) => (
                                        <div key={item.id} className="p-5 sm:p-6 md:p-8 hover:bg-gray-50 transition-colors group">
                                            <div className="flex flex-col min-[500px]:grid min-[500px]:grid-cols-[minmax(0,1fr)_240px] md:grid-cols-[minmax(0,1fr)_380px] lg:grid-cols-[minmax(0,1fr)_500px] min-[500px]:items-start gap-4">
                                                <div className="flex items-center gap-4 sm:gap-6">
                                                    <div className={`w-14 h-12 sm:w-16 sm:h-12 rounded-xl flex items-center justify-center font-bold text-base shadow-sm flex-shrink-0 px-2
                                                        ${item.status === 'pending' ? 'bg-orange-50 text-orange-600' :
                                                            item.status === 'in_progress' ? 'bg-blue-50 text-blue-600' : 'bg-emerald-50 text-emerald-600'}`}>
                                                        {item.token_number || item.patient.token_number}
                                                    </div>
                                                    <div>
                                                        <h4 className="text-lg font-bold text-gray-900">{item.patient.name}</h4>
                                                        {item.patient.mr_number && (
                                                            <div
                                                                className="text-sm font-extrabold text-indigo-700 tracking-wide"
                                                                style={{ textShadow: '0 0 8px rgba(99,102,241,0.55), 0 0 2px rgba(99,102,241,0.4)' }}
                                                            >
                                                                {item.patient.mr_number}
                                                            </div>
                                                        )}
                                                        {item.preparing_by && (
                                                            <div className="mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-xs font-bold">
                                                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                                                                {item.preparing_by} preparing
                                                            </div>
                                                        )}
                                                        {item.added_by && (
                                                            <div className="mt-0.5 ml-1 inline-flex items-center px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-xs font-bold" title="Added from this dashboard, not at reception">
                                                                Added by {item.added_by}
                                                            </div>
                                                        )}
                                                        <div className="mt-2 flex flex-wrap items-center gap-2">
                                                            <span className="inline-flex items-center px-2 py-1 rounded-lg bg-gray-100 text-gray-700 text-xs font-bold">
                                                                {/[a-zA-Z]/.test(String(item.patient.age ?? '')) ? String(item.patient.age) : `${item.patient.age} yrs`}
                                                            </span>
                                                            {(() => {
                                                                const metrics = queueMetricsByPatientId[item.patient_id];
                                                                if (queueMetricsLoading && !metrics) {
                                                                    return (
                                                                        <span className="inline-flex items-center px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold">
                                                                            Syncing metrics...
                                                                        </span>
                                                                    );
                                                                }
                                                                if (!metrics) {
                                                                    return (
                                                                        <span className="inline-flex items-center px-2 py-1 rounded-lg bg-gray-100 text-gray-500 text-xs font-bold">
                                                                            Metrics unavailable
                                                                        </span>
                                                                    );
                                                                }
                                                                if (!metrics.profileConfigured) {
                                                                    return (
                                                                        <span className="inline-flex items-center px-2 py-1 rounded-lg bg-violet-50 text-violet-700 text-xs font-bold border border-violet-100">
                                                                            {metrics.profileLabel} pending
                                                                        </span>
                                                                    );
                                                                }

                                                                const availabilityClass = metrics.availability === 'complete'
                                                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                                                                    : metrics.availability === 'partial'
                                                                        ? 'bg-amber-50 text-amber-700 border border-amber-100'
                                                                        : 'bg-rose-50 text-rose-700 border border-rose-100';
                                                                const availabilityLabel = metrics.availability === 'complete'
                                                                    ? 'Metrics complete'
                                                                    : metrics.availability === 'partial'
                                                                        ? 'Metrics partial'
                                                                        : 'No metrics today';
                                                                return (
                                                                    <span className={`inline-flex items-center px-2 py-1 rounded-lg text-xs font-bold ${availabilityClass}`}>
                                                                        {availabilityLabel}
                                                                    </span>
                                                                );
                                                            })()}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="w-full min-[500px]:w-auto mt-2 min-[500px]:mt-0">
                                                    <button
                                                        onClick={() => setActionsMenuQueueId(prev => prev === item.id ? null : item.id)}
                                                        className="w-full min-[500px]:w-auto px-5 py-2.5 text-sm font-bold text-white bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 rounded-xl hover:from-indigo-700 hover:via-violet-700 hover:to-fuchsia-700 shadow-lg shadow-violet-500/30 transition-all flex items-center justify-center gap-2 whitespace-nowrap"
                                                    >
                                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                                                        </svg>
                                                        <span>Actions</span>
                                                        <svg className={`w-4 h-4 transition-transform ${actionsMenuQueueId === item.id ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                        </svg>
                                                    </button>

                                                    {actionsMenuQueueId === item.id && (
                                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mt-2 animate-fade-in">
                                                    <button
                                                        onClick={() => setPrescribeCandidate({ queueItem: item, mode: 'new' })}
                                                        className="px-4 sm:px-5 py-2.5 sm:py-2.5 text-sm font-bold text-emerald-700 bg-emerald-50 rounded-xl hover:bg-emerald-100 border border-emerald-100 transition-colors flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap"
                                                    >
                                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                                        <span className="hidden xs:inline">Prescribe</span>
                                                        <span className="xs:hidden">Prescribe</span>
                                                    </button>

                                                    <button
                                                        onClick={() => setAdmitCandidate({
                                                            queueId: item.id,
                                                            patientName: item.patient.name,
                                                            mrNumber: item.patient.mr_number || null,
                                                        })}
                                                        className="px-4 sm:px-5 py-2.5 sm:py-2.5 text-sm font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl hover:bg-rose-100 transition-all whitespace-nowrap"
                                                    >
                                                        Admit
                                                    </button>

                                                    <button
                                                        onClick={() => setMarkDoneCandidate({ queueId: item.id, patientName: item.patient.name })}
                                                        className="px-4 sm:px-5 py-2.5 sm:py-2.5 text-sm font-bold text-gray-900 bg-gray-100 rounded-xl hover:bg-gray-200 transition-colors whitespace-nowrap"
                                                    >
                                                        Mark Done
                                                    </button>

                                                    <button
                                                        onClick={() => setPrescribeCandidate({ queueItem: item, mode: 'past' })}
                                                        className="px-4 sm:px-5 py-2.5 sm:py-2.5 text-sm font-bold text-indigo-700 bg-indigo-50 rounded-xl hover:bg-indigo-100 border border-indigo-100 transition-colors flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap"
                                                    >
                                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                        </svg>
                                                        <span>Past Rx</span>
                                                    </button>

                                                    <button
                                                        onClick={() => toggleQueuePatientMetrics(item.patient_id)}
                                                        className="px-4 sm:px-5 py-2.5 text-sm font-bold text-slate-700 bg-slate-50 rounded-xl hover:bg-slate-100 border border-slate-200 transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
                                                    >
                                                        <span>Patient Metrics</span>
                                                        <svg className={`w-4 h-4 transition-transform ${expandedQueuePatientIds.has(item.patient_id) ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                        </svg>
                                                    </button>
                                                    </div>
                                                    )}
                                                </div>
                                            </div>

                                            {expandedQueuePatientIds.has(item.patient_id) && (
                                                <div className="mt-4 bg-gradient-to-br from-slate-50 to-white border border-slate-200 rounded-2xl p-4 sm:p-5 animate-fade-in">
                                                    {queueMetricsByPatientId[item.patient_id] && !queueMetricsByPatientId[item.patient_id].profileConfigured ? (
                                                        <div className="rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-violet-700 text-sm font-medium">
                                                            This department does not have a configured queue metrics profile yet. Nephrology is isolated and active; other departments can be added with their own adapter.
                                                        </div>
                                                    ) : (
                                                        <QueuePatientMetricsPanel
                                                            hospitalId={doctor.hospital_id}
                                                            patientId={item.patient_id}
                                                            patientName={item.patient.name}
                                                            appAccessEnabled={item.patient.app_access_enabled}
                                                            metrics={queueMetricsByPatientId[item.patient_id]}
                                                            onSaved={() => refreshQueueMetrics()}
                                                        />
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    ) : viewMode === 'history' ? (
                        <>
                            <div className="px-8 py-6 border-b border-gray-100 bg-gray-50/50 flex justify-between items-center">
                                <h3 className="font-bold text-gray-900">Today's History</h3>
                                <span className="text-sm font-medium text-gray-700">{historyList.length} Completed</span>
                            </div>

                            {loading ? (
                                <div className="p-20 text-center text-gray-700">Loading history...</div>
                            ) : historyList.length === 0 ? (
                                <div className="p-24 text-center flex flex-col items-center justify-center">
                                    <p className="text-gray-700 font-medium">No completed patients today</p>
                                </div>
                            ) : (
                                <div className="divide-y divide-gray-50">
                                    {historyList.map((item) => (
                                        <div key={item.id} className="p-5 sm:p-6 md:p-8 hover:bg-gray-50 transition-colors border-b border-gray-50 last:border-0">
                                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                                                <div className="flex flex-col gap-1">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <div className="font-bold text-base sm:text-lg text-gray-900">{item.patient?.name}</div>
                                                        {item.patient?.mr_number && (
                                                            <div className="text-xs font-bold text-gray-700">{item.patient.mr_number}</div>
                                                        )}
                                                        {(() => {
                                                            const prescription = Array.isArray(item.prescription) ? item.prescription[0] : item.prescription;
                                                            const prescribedBy = prescription?.metadata?.actorDisplayName;
                                                            if (!prescribedBy) return null;
                                                            return (
                                                                <div className="text-xs font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100">
                                                                    Rx by {prescribedBy}
                                                                </div>
                                                            );
                                                        })()}
                                                    </div>
                                                    <div className="flex items-center gap-2 text-sm text-gray-600">
                                                        {item.admission_status === 'admitted' ? (
                                                            <span className="font-bold bg-rose-50 text-rose-700 px-1.5 py-0.5 rounded text-xs border border-rose-200 uppercase tracking-wide">Admitted</span>
                                                        ) : (
                                                            <span className="font-mono bg-gray-100 px-1.5 py-0.5 rounded text-gray-700 text-xs">#{item.token_number || item.patient?.token_number}</span>
                                                        )}
                                                        <span className="w-1 h-1 bg-gray-300 rounded-full"></span>
                                                        <span>{new Date(item.updated_at || item.created_at).toLocaleTimeString()}</span>
                                                        {(() => {
                                                            const prescription = Array.isArray(item.prescription) ? item.prescription[0] : item.prescription;
                                                            if (prescription?.dispensed_at) {
                                                                return (
                                                                    <>
                                                                        <span className="w-1 h-1 bg-emerald-400 rounded-full"></span>
                                                                        <span className="text-xs text-emerald-700 font-medium bg-emerald-50 px-2 py-0.5 rounded-full">
                                                                            Dispensed {new Date(prescription.dispensed_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
                                                                        </span>
                                                                    </>
                                                                );
                                                            }
                                                            return null;
                                                        })()}
                                                    </div>
                                                </div>

                                                <div className="flex items-center justify-between w-full sm:w-auto gap-3">
                                                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium capitalize bg-green-100 text-green-800">
                                                        Completed
                                                    </span>
                                                    <div className="flex items-center gap-2">
                                                        <button
                                                            onClick={() => handleViewPrescription(item)}
                                                            className="px-4 py-2 text-sm font-medium text-purple-600 bg-purple-50 rounded-lg hover:bg-purple-100 flex items-center gap-1 transition-colors whitespace-nowrap"
                                                        >
                                                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                                            View PDF
                                                        </button>
                                                        <button
                                                            onClick={() => handleEditResend(item)}
                                                            className="px-4 py-2 text-sm font-medium text-amber-700 bg-amber-50 rounded-lg hover:bg-amber-100 flex items-center gap-1 transition-colors whitespace-nowrap"
                                                        >
                                                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                                                            Edit & Resend
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    ) : (
                        <>
                            {/* Patient Database Header */}
                            <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <svg className="w-5 h-5 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                                        <h3 className="text-sm font-bold text-gray-800">My Patients</h3>
                                    </div>
                                    {pastRecordsTotal > 0 && (
                                        <span className="text-xs text-gray-500 font-medium bg-white px-3 py-1 rounded-full border border-gray-200">
                                            {pastRecords.length} of {pastRecordsTotal} patients
                                        </span>
                                    )}
                                </div>
                                <form onSubmit={handleSearchPastRecords} className="relative w-full sm:max-w-md">
                                    <input
                                        type="text"
                                        placeholder="Search patient by name..."
                                        className="w-full pl-10 pr-20 py-2.5 bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-sm"
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                    />
                                    <svg className="w-5 h-5 text-gray-400 absolute left-3 top-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                    </svg>
                                    <button
                                        type="submit"
                                        className="absolute right-1.5 top-1.5 px-3 py-1.5 bg-gray-900 text-white text-xs font-bold rounded-lg hover:bg-black transition-colors"
                                    >
                                        Search
                                    </button>
                                </form>
                            </div>

                            {loading ? (
                                <div className="p-20 text-center text-gray-700">Loading patients...</div>
                            ) : pastRecords.length === 0 ? (
                                <div className="p-24 text-center flex flex-col items-center justify-center">
                                    <svg className="w-16 h-16 text-gray-200 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                                    <p className="text-gray-700 font-medium">No patients found</p>
                                    <p className="text-gray-400 text-sm mt-1">Try a different search term</p>
                                </div>
                            ) : (
                                <div>
                                    {/* Table Header - Hidden on mobile */}
                                    <div className="hidden md:grid grid-cols-[3rem_1.5fr_0.5fr_1fr_1fr_0.5fr_2rem] gap-4 px-6 py-3 bg-gray-50 border-b border-gray-200 text-[11px] font-bold text-gray-500 uppercase tracking-wider sticky top-0 z-10">
                                        <span>#</span>
                                        <span>Patient Name</span>
                                        <span>Age</span>
                                        <span>Phone</span>
                                        <span>MR #</span>
                                        <span>Visits</span>
                                        <span></span>
                                    </div>
                                    {/* Patient Rows */}
                                    <div className="divide-y divide-gray-100">
                                        {pastRecords.map((patient, index) => {
                                            // Smart initial: skip MR./MRS./MS./DR. prefix
                                            const nameForInitial = (patient.name || '').replace(/^(MR\.|MRS\.|MS\.|DR\.)\s*/i, '').trim();
                                            const initial = nameForInitial.charAt(0)?.toUpperCase() || '?';
                                            return (
                                                <div key={patient.id}>
                                                    <div
                                                        className={`flex flex-col md:grid md:grid-cols-[3rem_1.5fr_0.5fr_1fr_1fr_0.5fr_2rem] gap-2 md:gap-4 p-4 md:px-6 md:py-4 cursor-pointer transition-all duration-150 items-start md:items-center ${expandedPatientId === patient.id ? 'bg-blue-50/60 border-l-4 border-l-blue-400' : 'hover:bg-gray-50/80 border-l-4 border-l-transparent'}`}
                                                        onClick={() => setExpandedPatientId(expandedPatientId === patient.id ? null : patient.id)}
                                                    >
                                                        {/* Mobile: Top Row with # and Name */}
                                                        <div className="flex items-center justify-between w-full md:w-auto md:contents">
                                                            <span className="text-xs text-gray-400 font-medium hidden md:block">{index + 1}</span>

                                                            <div className="flex items-center gap-3 min-w-0 flex-1">
                                                                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center text-white font-bold text-sm shrink-0 shadow-sm">
                                                                    {initial}
                                                                </div>
                                                                <div className="flex flex-col md:block min-w-0">
                                                                    <p className="font-semibold text-gray-900 text-sm truncate">{patient.name}</p>
                                                                    {/* Mobile-only sub-details */}
                                                                    <p className="text-xs text-gray-500 md:hidden">
                                                                        {/[a-zA-Z]/.test(String(patient.age ?? '')) ? String(patient.age) : `${patient.age} yrs`} • {patient.phone || 'No phone'}
                                                                    </p>
                                                                </div>
                                                            </div>

                                                            {/* Mobile Chevron */}
                                                            <svg className={`w-5 h-5 text-gray-400 md:hidden transition-transform duration-200 ${expandedPatientId === patient.id ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                            </svg>
                                                        </div>

                                                        {/* Desktop Columns / Mobile Data Grid */}
                                                        <span className="text-sm text-gray-700 hidden md:block">{patient.age || '—'}</span>
                                                        <span className="text-sm text-gray-700 font-mono hidden md:block">{patient.phone || '—'}</span>

                                                        {/* Mobile: MR & Visits Row */}
                                                        <div className="flex items-center gap-4 w-full md:contents mt-2 md:mt-0 pl-[3.25rem] md:pl-0">
                                                            <div className="flex-1 md:hidden">
                                                                <p className="text-[10px] text-gray-400 uppercase font-bold">MR Number</p>
                                                                <p className="text-xs font-mono text-gray-700">{patient.mr_number || '—'}</p>
                                                            </div>
                                                            <span className="text-xs text-gray-700 font-medium truncate min-w-0 hidden md:block" title={patient.mr_number || ''}>{patient.mr_number || '—'}</span>

                                                            <div className="flex-1 md:flex-none">
                                                                <p className="text-[10px] text-gray-400 uppercase font-bold md:hidden">Visits</p>
                                                                <span className="text-sm font-semibold text-blue-600">{patient.prescriptions?.length || 0}</span>
                                                            </div>
                                                        </div>

                                                        {/* Desktop Chevron */}
                                                        <svg className={`w-4 h-4 text-gray-400 hidden md:block transition-transform duration-200 ${expandedPatientId === patient.id ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                        </svg>
                                                    </div>

                                                    {/* Expanded: Prescription History */}
                                                    {expandedPatientId === patient.id && (
                                                        <div className="bg-gray-50 border-t border-gray-100">
                                                            {patient.prescriptions?.length > 0 ? (
                                                                <div className="px-6 py-4 space-y-2">
                                                                    <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-2">Prescription History</p>
                                                                    {patient.prescriptions.map((rx: any) => (
                                                                        <div key={rx.id} className="bg-white rounded-lg p-3 border border-gray-100 hover:border-gray-200 transition-colors">
                                                                            <div className="flex items-center justify-between gap-2">
                                                                                <div className="min-w-0">
                                                                                    <div className="flex items-center gap-2 flex-wrap">
                                                                                        <span className="text-xs font-semibold text-gray-800">
                                                                                            {new Date(rx.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                                                                                            <span className="text-gray-400 font-normal ml-1">
                                                                                                {new Date(rx.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                                                                                            </span>
                                                                                        </span>
                                                                                        {rx.status === 'dispensed' && (
                                                                                            <span className="text-[10px] font-bold text-green-600 bg-green-50 px-1.5 py-0.5 rounded">✓ Dispensed</span>
                                                                                        )}
                                                                                    </div>
                                                                                </div>
                                                                                <button
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        setRxViewPatient(patient);
                                                                                        setRxViewPrescription(rx);
                                                                                    }}
                                                                                    className="shrink-0 px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 text-blue-600 hover:bg-blue-50 transition-colors"
                                                                                >
                                                                                    View Rx
                                                                                </button>
                                                                            </div>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            ) : (
                                                                <div className="px-5 py-4 text-center">
                                                                    <p className="text-xs text-gray-400">No prescriptions recorded</p>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                    {hasMorePastRecords && (
                                        <div className="p-4 text-center border-t border-gray-100">
                                            <button
                                                onClick={handleLoadMorePastRecords}
                                                disabled={isLoadingMorePast}
                                                className="px-6 py-2.5 bg-gray-100 text-gray-700 font-bold text-sm rounded-xl hover:bg-gray-200 transition-colors border border-gray-200 disabled:opacity-50"
                                            >
                                                {isLoadingMorePast ? 'Loading...' : 'Load More Patients'}
                                            </button>
                                        </div>
                                    )}
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* View Rx Modal — Past Records — route to discharge card or prescription based on metadata */}
            {rxViewPrescription && rxViewPatient && (() => {
                const isDischargeCard = isDischargeCardDoc(rxViewPrescription);
                const commonProps = {
                    doctor,
                    patient: {
                        ...rxViewPatient,
                        // Admission documents have no OP token; the patient-level fallback
                        // would otherwise supply a stale one from an earlier visit.
                        token_number: (isDischargeCard || isAdmittedRxDoc(rxViewPrescription))
                            ? ''
                            : (rxViewPrescription.token_number || rxViewPatient.token_number),
                    },
                    onClose: () => { setRxViewPrescription(null); setRxViewPatient(null); },
                    readOnly: true,
                    forcePrint: true,
                    existingData: rxViewPrescription,
                    clinicLogo: doctor.avatar_url || undefined,
                };
                return isDischargeCard ? (
                    <DischargeCardModal {...commonProps} />
                ) : (
                    <PrescriptionModal {...commonProps} />
                );
            })()}

            {/* Prescription Modal - Active */}
            {showRxModal && selectedPatient && (
                <PrescriptionModalSelector
                    doctor={currentDoctor}
                    patient={selectedPatient}
                    onClose={() => {
                        clearPreparingIndicator(selectedQueueId);
                        setShowRxModal(false);
                        setSelectedQueueId(null);
                        setSelectedPatient(null);
                        setAdmittedRefreshToken(t => t + 1);
                    }}
                    onSendToPharmacy={handleSendToPharmacy}
                    clinicLogo={hospitalLogo || undefined}
                    actorAttribution={{ actorType, actorDisplayName }}
                    forceMobile={true}
                    onPrintOpen={() => {
                        logViewEvent('print.preview.open', {
                            eventCategory: 'print',
                            patientId: selectedPatient.id,
                            queueId: selectedQueueId || null,
                        });
                    }}
                />
            )}

            {/* Discharge Card Modal - Active (Admitted Patients flow) */}
            {showDischargeCardModal && selectedPatient && (
                <DischargeCardModal
                    doctor={currentDoctor}
                    patient={selectedPatient}
                    onClose={() => {
                        clearPreparingIndicator(selectedQueueId);
                        setShowDischargeCardModal(false);
                        setSelectedQueueId(null);
                        setSelectedPatient(null);
                        setAdmittedRefreshToken(t => t + 1);
                    }}
                    onSendToPharmacy={handleSendToPharmacy}
                    clinicLogo={hospitalLogo || undefined}
                    actorAttribution={{ actorType, actorDisplayName }}
                    forceMobile={true}
                    onPrintOpen={() => {
                        logViewEvent('print.preview.open', {
                            eventCategory: 'print',
                            patientId: selectedPatient.id,
                            queueId: selectedQueueId || null,
                            type: 'discharge_card',
                        } as any);
                    }}
                />
            )}

            {/* History Modal - Read Only — route to discharge card or prescription based on metadata */}
            {selectedHistoryItem && (() => {
                const isDischargeCard = isDischargeCardDoc(selectedHistoryItem);
                const commonProps = {
                    doctor: currentDoctor,
                    patient: {
                        ...selectedHistoryItem.patient,
                        // Admission documents have no OP token; the patient-level fallback
                        // would otherwise supply a stale one from an earlier visit.
                        token_number: (isDischargeCard || isAdmittedRxDoc(selectedHistoryItem))
                            ? ''
                            : (selectedHistoryItem.token_number || selectedHistoryItem.patient?.token_number)
                    },
                    onClose: () => setSelectedHistoryItem(null),
                    readOnly: true,
                    forcePrint: true,
                    existingData: selectedHistoryItem,
                    clinicLogo: hospitalLogo || undefined,
                    onPrintOpen: () => {
                        logViewEvent('print.preview.open', {
                            eventCategory: 'print',
                            patientId: selectedHistoryItem.patient_id || null,
                            queueId: selectedHistoryItem.queue_id || null,
                            prescriptionId: selectedHistoryItem.id || null,
                        });
                    },
                };
                return isDischargeCard ? (
                    <DischargeCardModal {...commonProps} />
                ) : (
                    <PrescriptionModalSelector {...commonProps} />
                );
            })()}

            {/* Prescription Picker Modal */}
            {prescriptionPickerItems.length > 0 && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={closePrescriptionPicker}>
                    <div
                        className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-scale-in"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="bg-gradient-to-r from-blue-500 to-indigo-600 px-6 py-5 flex items-center gap-3">
                            <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
                                <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                </svg>
                            </div>
                            <div>
                                <h3 className="text-lg font-bold text-white">{prescriptionPickerMode === 'dialysis-prescribe' ? 'Previous Dialysis Prescriptions' : 'Multiple Prescriptions Found'}</h3>
                                <p className="text-blue-100 text-sm">
                                    {prescriptionPickerMode === 'dialysis-prescribe' && dialysisLoadPatient?.name ? `${dialysisLoadPatient.name} · ` : ''}
                                    {prescriptionPickerItems.length} prescriptions — {prescriptionPickerMode === 'dialysis-prescribe' ? 'select one to load into a new dialysis prescription' : prescriptionPickerMode === 'queue-prescribe' ? 'select one to load into new prescription' : prescriptionPickerMode === 'view' ? 'select one to view' : 'select one to edit & resend'}
                                </p>
                            </div>
                        </div>

                        <div className="max-h-[50vh] overflow-y-auto divide-y divide-gray-100">
                            {prescriptionPickerItems.map((rx: any, idx: number) => {
                                const meds = Array.isArray(rx.medications) ? rx.medications : [];
                                const medSummary = meds.slice(0, 3).map((m: any) => m.name || '').filter(Boolean).join(', ');
                                // A real resend carries resent_from. "No queue visit" alone is
                                // not one: every dialysis Rx and discharge card has none.
                                const isResent = !!rx.metadata?.resent_from;
                                const isDialysis = rx.metadata?.visitType === 'dialysis';
                                return (
                                    <div key={rx.id} className="px-6 py-4 hover:bg-gray-50 transition-colors cursor-pointer flex items-center justify-between gap-4"
                                        onClick={() => {
                                            if (prescriptionPickerMode === 'view') {
                                                setPrescriptionPickerItems([]);
                                                setSelectedHistoryItem(rx);
                                            } else if (prescriptionPickerMode === 'edit') {
                                                setPrescriptionPickerItems([]);
                                                setEditResendItem(rx);
                                            } else if (prescriptionPickerMode === 'dialysis-prescribe') {
                                                // New dialysis Rx started from this one; the old one stays as it is
                                                const forPatient = dialysisLoadPatient;
                                                closePrescriptionPicker();
                                                if (forPatient) {
                                                    setDialysisPrefill(asRxTemplate(rx));
                                                    setDialysisPatient(forPatient);
                                                }
                                            } else {
                                                // 'queue-prescribe' mode
                                                setPrescriptionPickerItems([]);
                                                setPastRxQueueItem(rx);
                                            }
                                        }}
                                    >
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="font-bold text-sm text-gray-900">
                                                    {new Date(rx.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}
                                                </span>
                                                <span className="text-xs text-gray-500">
                                                    {new Date(rx.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                                                </span>
                                                {isDialysis && (
                                                    <span className="text-[10px] font-bold text-cyan-700 bg-cyan-50 px-1.5 py-0.5 rounded border border-cyan-200">Dialysis</span>
                                                )}
                                                {isResent && (
                                                    <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">Resent</span>
                                                )}
                                                {idx === 0 && (
                                                    <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">Latest</span>
                                                )}
                                                {rx.status === 'dispensed' && (
                                                    <span className="text-[10px] font-bold text-green-600 bg-green-50 px-1.5 py-0.5 rounded">✓ Dispensed</span>
                                                )}
                                            </div>
                                            {prescriptionPickerMode === 'dialysis-prescribe' && rx.doctor?.name && (
                                                <p className="text-[11px] text-gray-400 mt-0.5">By {rx.doctor.name}</p>
                                            )}
                                            {medSummary && (
                                                <p className="text-xs text-gray-500 mt-1 truncate">
                                                    💊 {medSummary}{meds.length > 3 ? ` +${meds.length - 3} more` : ''}
                                                </p>
                                            )}
                                        </div>
                                        <div className="shrink-0">
                                            <span className={`px-3 py-1.5 rounded-lg text-xs font-bold ${prescriptionPickerMode === 'view' ? 'bg-purple-50 text-purple-600' : (prescriptionPickerMode === 'queue-prescribe' || prescriptionPickerMode === 'dialysis-prescribe') ? 'bg-indigo-50 text-indigo-700' : 'bg-amber-50 text-amber-700'}`}>
                                                {prescriptionPickerMode === 'view' ? 'View' : (prescriptionPickerMode === 'queue-prescribe' || prescriptionPickerMode === 'dialysis-prescribe') ? 'Load' : 'Edit'} →
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="px-6 py-4 border-t border-gray-100 bg-gray-50">
                            <button
                                onClick={closePrescriptionPicker}
                                className="w-full px-4 py-2.5 bg-gray-200 text-gray-700 font-bold rounded-xl text-sm hover:bg-gray-300 transition-colors"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Edit & Resend Modal — Editable */}
            {editResendItem && (() => {
                const isDischargeResend = isDischargeCardDoc(editResendItem);
                const editResendPatient = {
                    ...editResendItem.patient,
                    // Admission documents carry no token; the patient-level fallback would
                    // otherwise resurrect a stale one from an earlier OP visit.
                    token_number: (isDischargeResend || isAdmittedRxDoc(editResendItem))
                        ? ''
                        : (editResendItem.token_number || editResendItem.patient?.token_number)
                };
                const onPrintOpen = () => {
                    logViewEvent('print.preview.open', {
                        eventCategory: 'print',
                        patientId: editResendItem.patient_id || null,
                        prescriptionId: editResendItem.id || null,
                    });
                };
                return isDischargeResend ? (
                    <DischargeCardModal
                        doctor={currentDoctor}
                        patient={editResendPatient}
                        onClose={() => setEditResendItem(null)}
                        readOnly={false}
                        existingData={editResendItem}
                        onSendToPharmacy={handleResendToPharmacy}
                        clinicLogo={hospitalLogo || undefined}
                        actorAttribution={{ actorType, actorDisplayName }}
                        forceMobile={true}
                        onPrintOpen={onPrintOpen}
                    />
                ) : (
                    <PrescriptionModalSelector
                        doctor={currentDoctor}
                        patient={editResendPatient}
                        onClose={() => setEditResendItem(null)}
                        readOnly={false}
                        existingData={editResendItem}
                        onSendToPharmacy={handleResendToPharmacy}
                        clinicLogo={hospitalLogo || undefined}
                        actorAttribution={{ actorType, actorDisplayName }}
                        forceMobile={true}
                        onPrintOpen={onPrintOpen}
                    />
                );
            })()}

            {/* Dialysis patient picker — search registered patients, or register a new one inline */}
            {showDialysisPicker && (
                <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={e => { if (e.target === e.currentTarget) resetDialysisPicker(); }}>
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
                        <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-cyan-600 flex items-center justify-center flex-shrink-0">
                                <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3c3.2 3.4 5 6.1 5 8.4A5 5 0 017 11.4C7 9.1 8.8 6.4 12 3z" />
                                </svg>
                            </div>
                            <div className="min-w-0">
                                <p className="text-sm font-bold text-gray-900">{dialysisRegMode ? 'Register Dialysis Patient' : 'Dialysis Prescription'}</p>
                                <p className="text-[11px] text-gray-400">{dialysisRegMode ? 'New patient — no OP token is created' : 'Search the patient, then prescribe as usual'}</p>
                            </div>
                            <button onClick={resetDialysisPicker} className="ml-auto w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-700">
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                        </div>

                        {dialysisRegMode ? (
                            <>
                                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div className="sm:col-span-2">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Patient Name <span className="text-rose-500">*</span></label>
                                            <input
                                                autoFocus
                                                type="text"
                                                value={dialysisForm.name}
                                                onChange={e => setDialysisForm(f => ({ ...f, name: e.target.value.toUpperCase() }))}
                                                className="w-full mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none"
                                            />
                                        </div>
                                        <div className="sm:col-span-2">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">MR Number <span className="text-rose-500">*</span></label>
                                            <input
                                                type="text"
                                                value={dialysisForm.mrNumber}
                                                onChange={e => setDialysisForm(f => ({ ...f, mrNumber: e.target.value.toUpperCase() }))}
                                                className="w-full mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none font-mono"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Date of Birth</label>
                                            <input
                                                type="date"
                                                value={dialysisForm.dob}
                                                onChange={e => {
                                                    const dob = e.target.value;
                                                    let computedAge = '';
                                                    if (dob) {
                                                        const birth = new Date(dob);
                                                        const today = new Date();
                                                        let totalMonths = (today.getFullYear() - birth.getFullYear()) * 12 + (today.getMonth() - birth.getMonth());
                                                        if (today.getDate() < birth.getDate()) totalMonths--;
                                                        if (totalMonths < 0 || totalMonths > 1800) computedAge = '';
                                                        else if (totalMonths < 1) {
                                                            const days = Math.max(0, Math.floor((today.getTime() - birth.getTime()) / 86400000));
                                                            computedAge = `${days} day${days === 1 ? '' : 's'}`;
                                                        } else if (totalMonths < 12) computedAge = `${totalMonths} month${totalMonths === 1 ? '' : 's'}`;
                                                        else {
                                                            const years = Math.floor(totalMonths / 12);
                                                            computedAge = `${years} year${years === 1 ? '' : 's'}`;
                                                        }
                                                    }
                                                    setDialysisForm(f => ({ ...f, dob, age: computedAge }));
                                                }}
                                                className="w-full mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Age</label>
                                            <input
                                                type="text"
                                                value={dialysisForm.age}
                                                onChange={e => setDialysisForm(f => ({ ...f, age: e.target.value }))}
                                                placeholder="e.g. 54 years"
                                                className="w-full mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Gender</label>
                                            <select
                                                value={dialysisForm.gender}
                                                onChange={e => setDialysisForm(f => ({ ...f, gender: e.target.value }))}
                                                className="w-full mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none bg-white"
                                            >
                                                <option value="">Select</option>
                                                <option value="M">Male</option>
                                                <option value="F">Female</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Phone</label>
                                            <input
                                                type="tel"
                                                value={dialysisForm.phone}
                                                onChange={e => setDialysisForm(f => ({ ...f, phone: e.target.value }))}
                                                className="w-full mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">S/o · W/o</label>
                                            <input
                                                type="text"
                                                value={dialysisForm.fatherHusbandName}
                                                onChange={e => setDialysisForm(f => ({ ...f, fatherHusbandName: e.target.value.toUpperCase() }))}
                                                className="w-full mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Place</label>
                                            <input
                                                type="text"
                                                value={dialysisForm.place}
                                                onChange={e => setDialysisForm(f => ({ ...f, place: e.target.value.toUpperCase() }))}
                                                className="w-full mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none"
                                            />
                                        </div>
                                    </div>
                                </div>
                                <div className="px-5 py-3 border-t border-gray-100 bg-gray-50/60 flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setDialysisRegMode(false)}
                                        className="px-4 py-2 text-sm font-semibold text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50"
                                    >
                                        Back to search
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleRegisterDialysisPatient}
                                        disabled={dialysisSaving}
                                        className="ml-auto px-5 py-2 text-sm font-bold text-white bg-cyan-600 rounded-lg hover:bg-cyan-700 disabled:opacity-50"
                                    >
                                        {dialysisSaving ? 'Saving…' : 'Register & Prescribe'}
                                    </button>
                                </div>
                            </>
                        ) : (
                        <>
                        <div className="px-5 py-3 border-b border-gray-100 bg-gray-50/60">
                            <div className="relative">
                                <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                                <input
                                    autoFocus
                                    type="text"
                                    value={dialysisSearch}
                                    onChange={e => setDialysisSearch(e.target.value)}
                                    placeholder="Search by name or MR number…"
                                    className="w-full pl-9 pr-3 py-2.5 text-sm border border-gray-200 rounded-xl bg-white focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/20 outline-none"
                                />
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto px-3 py-3">
                            {dialysisSearching ? (
                                <p className="text-center text-sm text-gray-400 py-10">Searching…</p>
                            ) : !dialysisSearch.trim() ? (
                                <p className="text-center text-sm text-gray-400 py-10">Type a name or MR number to begin.</p>
                            ) : dialysisResults.length === 0 && dialysisSearched ? (
                                <div className="text-center py-8 px-4">
                                    <p className="text-sm font-semibold text-gray-700">No patient found</p>
                                    <p className="text-xs text-gray-500 mt-2 mb-4 leading-relaxed">
                                        Not registered yet? Add them here — no need to go to reception.
                                    </p>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const q = dialysisSearch.trim();
                                            const looksLikeMr = /\d/.test(q) && q.includes('/');
                                            setDialysisForm({
                                                ...emptyDialysisForm,
                                                name: looksLikeMr ? '' : q.toUpperCase(),
                                                mrNumber: looksLikeMr ? q.toUpperCase() : 'KNH/',
                                            });
                                            setDialysisRegMode(true);
                                        }}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold text-white bg-cyan-600 rounded-lg hover:bg-cyan-700"
                                    >
                                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" /></svg>
                                        Register New Patient
                                    </button>
                                </div>
                            ) : (
                                <div className="space-y-1.5">
                                    {dialysisResults.map((p: any) => {
                                        const hist = dialysisHistory[p.id];
                                        const loading = dialysisLoadingFor === p.id;
                                        return (
                                            <div
                                                key={p.id}
                                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 hover:border-cyan-300 hover:bg-cyan-50/30 transition-all"
                                            >
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <span className="text-sm font-bold text-gray-900">{p.name}</span>
                                                    {p.mr_number && <span className="text-[11px] font-mono font-bold text-gray-500">{p.mr_number}</span>}
                                                    {p.age != null && p.age !== '' && (
                                                        <span className="text-[11px] text-gray-400">
                                                            {/[a-zA-Z]/.test(String(p.age)) ? String(p.age) : `${p.age} yrs`}
                                                        </span>
                                                    )}
                                                </div>
                                                {p.father_husband_name && (
                                                    <p className="text-[11px] text-gray-500 mt-0.5">{p.gender === 'F' ? 'W/o' : 'S/o'} {p.father_husband_name}</p>
                                                )}
                                                <div className="mt-2 flex items-center gap-2 flex-wrap">
                                                    {hist ? (
                                                        <span className="text-[11px] font-bold text-cyan-800 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-full">
                                                            {hist.count} dialysis Rx · last {new Date(hist.lastAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                                                        </span>
                                                    ) : (
                                                        <span className="text-[11px] font-semibold text-gray-400">No previous dialysis Rx</span>
                                                    )}
                                                    <span className="ml-auto flex items-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => startNewDialysisRx(p)}
                                                            className="px-3 py-1.5 text-xs font-bold text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
                                                        >
                                                            New Rx
                                                        </button>
                                                        {hist && (
                                                            <button
                                                                type="button"
                                                                onClick={() => loadPreviousDialysisRx(p)}
                                                                disabled={!!dialysisLoadingFor}
                                                                className="px-3 py-1.5 text-xs font-bold text-white bg-cyan-600 rounded-lg hover:bg-cyan-700 disabled:opacity-60"
                                                            >
                                                                {loading ? 'Loading…' : 'Load previous Rx'}
                                                            </button>
                                                        )}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                        {/* Always available — the searched patient may exist under a different spelling */}
                        <div className="px-5 py-3 border-t border-gray-100 bg-gray-50/60">
                            <button
                                type="button"
                                onClick={() => {
                                    const q = dialysisSearch.trim();
                                    const looksLikeMr = /\d/.test(q) && q.includes('/');
                                    setDialysisForm({
                                        ...emptyDialysisForm,
                                        name: looksLikeMr ? '' : q.toUpperCase(),
                                        mrNumber: looksLikeMr ? q.toUpperCase() : 'KNH/',
                                    });
                                    setDialysisRegMode(true);
                                }}
                                className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-700 hover:text-cyan-800"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" /></svg>
                                Register new patient
                            </button>
                        </div>
                        </>
                        )}
                    </div>
                </div>
            )}

            {/* Dialysis prescription modal — same template/routing as the live queue */}
            {dialysisPatient && (
                <PrescriptionModalSelector
                    doctor={currentDoctor}
                    // Blank the token — a dialysis visit has no OP token, and the
                    // patient's stored one belongs to an earlier queue visit.
                    patient={{ ...dialysisPatient, token_number: '' }}
                    onClose={() => { setDialysisPatient(null); setDialysisPrefill(null); }}
                    readOnly={false}
                    // A loaded previous Rx pre-fills the form; sending still creates a NEW one
                    existingData={dialysisPrefill || undefined}
                    onSendToPharmacy={handleSendDialysisToPharmacy}
                    clinicLogo={hospitalLogo || undefined}
                    actorAttribution={{ actorType, actorDisplayName }}
                    forceMobile={true}
                    onPrintOpen={() => {
                        logViewEvent('print.preview.open', {
                            eventCategory: 'print',
                            patientId: dialysisPatient.id,
                            type: 'dialysis',
                        } as any);
                    }}
                />
            )}

            {/* Past Rx Queue Modal — pre-filled from history, sends as new queue prescription */}
            {pastRxQueueItem && selectedPatient && (
                <PrescriptionModalSelector
                    doctor={currentDoctor}
                    patient={{
                        ...selectedPatient,
                        token_number: selectedPatient.token_number
                    }}
                    onClose={() => { clearPreparingIndicator(selectedQueueId); setPastRxQueueItem(null); }}
                    readOnly={false}
                    existingData={pastRxQueueItem}
                    onSendToPharmacy={handleSendToPharmacy}
                    clinicLogo={hospitalLogo || undefined}
                    actorAttribution={{ actorType, actorDisplayName }}
                    forceMobile={true}
                    onPrintOpen={() => {
                        logViewEvent('print.preview.open', {
                            eventCategory: 'print',
                            patientId: selectedPatient?.id || null,
                            prescriptionId: pastRxQueueItem?.id || null,
                        });
                    }}
                />
            )}

            {/* Settings Modal - For Signature */}
            {showSettingsModal && (
                <DoctorSettingsModal
                    doctor={currentDoctor}
                    onClose={() => setShowSettingsModal(false)}
                    onUpdate={refreshDoctorProfile}
                />
            )}

            {/* Manage Drugs Modal */}
            {showManageDrugsModal && (
                <ManageDrugsModal
                    doctorId={currentDoctor.id}
                    hospitalId={currentDoctor.hospital_id}
                    onClose={() => setShowManageDrugsModal(false)}
                />
            )}

            {showManageDiagnosesModal && (
                <ManageDiagnosesModal
                    doctorId={currentDoctor.id}
                    hospitalId={currentDoctor.hospital_id}
                    onClose={() => setShowManageDiagnosesModal(false)}
                />
            )}

            <FeedbackRegisterModal
                isOpen={showFeedbackModal && canViewFeedback}
                onClose={() => setShowFeedbackModal(false)}
                hospitalId={currentDoctor.hospital_id}
                doctorId={currentDoctor.id}
                doctorName={currentDoctor.name}
            />

            {showTeamAuditModal && canManageTeamAudit && actorSession?.sessionToken && (
                <DoctorTeamAuditModal
                    isOpen={showTeamAuditModal}
                    onClose={() => setShowTeamAuditModal(false)}
                    hospitalId={currentDoctor.hospital_id}
                    chiefDoctorId={currentDoctor.id}
                    sessionToken={actorSession.sessionToken}
                />
            )}

            {showAddToQueue && (
                <AddToQueueModal
                    hospitalId={currentDoctor.hospital_id}
                    doctorId={currentDoctor.id}
                    doctorName={formatDoctorName(currentDoctor.name)}
                    addedBy={actorDisplayName}
                    onClose={() => setShowAddToQueue(false)}
                    onAdded={handleAddedToQueue}
                />
            )}

            {prescribeCandidate && (
                <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
                    <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6">
                        <h3 className="text-lg font-bold text-gray-900 mb-2">Prescribe for Patient?</h3>
                        <p className="text-sm text-gray-600 mb-6">
                            Do you want to prescribe for{' '}
                            <span className="font-bold text-gray-900">{prescribeCandidate.queueItem.patient.name}</span>
                            {' '}with MR{' '}
                            <span className="font-mono font-bold text-gray-900">
                                {prescribeCandidate.queueItem.patient.mr_number || 'N/A'}
                            </span>?
                        </p>
                        <div className="flex items-center justify-end gap-3">
                            <button
                                onClick={() => setPrescribeCandidate(null)}
                                className="px-4 py-2 text-sm font-semibold text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-100"
                            >
                                No, Cancel
                            </button>
                            <button
                                onClick={handleConfirmPrescribe}
                                className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
                            >
                                Yes, Proceed
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <TwoStepConfirmModal
                isOpen={Boolean(markDoneCandidate)}
                title="Mark Patient As Done?"
                description={markDoneCandidate ? `${markDoneCandidate.patientName} will be moved to completed history.` : ''}
                continueLabel="Continue"
                confirmLabel="Yes, Mark Done"
                onCancel={() => setMarkDoneCandidate(null)}
                onConfirm={() => {
                    if (!markDoneCandidate) return;
                    handleUpdateStatus(markDoneCandidate.queueId, 'completed');
                    setMarkDoneCandidate(null);
                }}
            />

            {/* Admit Patient confirmation — admits without prescription */}
            {admitCandidate && (
                <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
                    <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6">
                        <div className="flex items-center gap-2 mb-3">
                            <div className="w-8 h-8 rounded-lg bg-rose-100 flex items-center justify-center">
                                <svg className="w-5 h-5 text-rose-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                                </svg>
                            </div>
                            <h3 className="text-lg font-bold text-gray-900">Admit this patient?</h3>
                        </div>
                        <p className="text-sm text-gray-600 mb-6">
                            Do you want to admit{' '}
                            <span className="font-bold text-gray-900">{admitCandidate.patientName}</span>
                            {admitCandidate.mrNumber ? (
                                <>
                                    {' '}(MR <span className="font-mono font-bold text-gray-900">{admitCandidate.mrNumber}</span>)
                                </>
                            ) : null}
                            ? No prescription will be issued. The patient will move to the
                            {' '}<span className="font-semibold text-rose-700">Admitted Patients</span> list until discharged.
                        </p>
                        <div className="flex items-center justify-end gap-3">
                            <button
                                onClick={() => setAdmitCandidate(null)}
                                className="px-4 py-2 text-sm font-semibold text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-100"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={() => {
                                    const c = admitCandidate;
                                    setAdmitCandidate(null);
                                    if (c) handleAdmitPatient(c.queueId);
                                }}
                                className="px-4 py-2 text-sm font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700 shadow-sm"
                            >
                                Confirm Admit
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default EnterpriseDoctorDashboard;
