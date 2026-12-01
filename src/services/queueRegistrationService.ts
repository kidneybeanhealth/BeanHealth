/**
 * Putting a patient in the OP queue — shared by Reception and the doctor/PA
 * dashboard ("Add to my queue").
 *
 * The token number is chosen by the database (`queue_add_patient`, see
 * sql/20261201_queue_add_patient.sql) under a per-hospital lock. Reception used
 * to pick max+1 from the queue it had loaded, which let two screens hand out the
 * same token; the pharmacy board then announced it for the wrong patient.
 *
 * If this build reaches a database that does not have the function yet, it falls
 * back to the old client-side numbering so registration keeps working.
 */
import { supabase } from '../lib/supabase';
import { withTimeout } from '../utils/requestUtils';

const TIMEOUT_MS = 15000;

export class TokenTakenError extends Error {
    constructor(public readonly token: string, public readonly nextFree: string | null) {
        super(`Token #${token} is already in use today${nextFree ? ` — next free is #${nextFree}` : ''}.`);
        this.name = 'TokenTakenError';
    }
}

export class AlreadyInQueueError extends Error {
    constructor() {
        super('This patient is already waiting in this doctor\'s queue.');
        this.name = 'AlreadyInQueueError';
    }
}

export interface AddToQueueInput {
    patientId: string;
    doctorId: string;
    hospitalId: string;
    /** Blank = let the database pick the next token. */
    tokenNumber?: string | null;
    /** Also write the token onto hospital_patients (false when the patient is already in another doctor's queue today). */
    setPatientToken?: boolean;
    /** Who added the row when it was not reception, e.g. "Dr. X" or a PA's name. */
    addedBy?: string | null;
}

export interface AddToQueueResult {
    queueId: string;
    tokenNumber: string;
    queueNumber: number;
}

const isMissingFunction = (error: any) =>
    error?.code === 'PGRST202'
    || (/queue_add_patient/.test(String(error?.message || '')) && /not find|does not exist/i.test(String(error?.message || '')));

const todayStartIso = () => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
};

export async function addPatientToQueue(input: AddToQueueInput): Promise<AddToQueueResult> {
    const requested = (input.tokenNumber || '').trim() || null;
    const setPatientToken = input.setPatientToken !== false;

    const { data, error } = await withTimeout(
        (supabase as any).rpc('queue_add_patient', {
            p_patient_id: input.patientId,
            p_doctor_id: input.doctorId,
            p_token_number: requested,
            p_set_patient_token: setPatientToken,
            p_added_by: input.addedBy || null,
        }) as Promise<{ data: any; error: any }>,
        TIMEOUT_MS,
        'Adding to the queue timed out. Check the queue before trying again.'
    );

    if (!error) {
        return {
            queueId: data?.queue_id,
            tokenNumber: String(data?.token_number ?? ''),
            queueNumber: Number(data?.queue_number ?? 0),
        };
    }

    const message = String(error?.message || '');
    if (message.includes('token_taken')) throw new TokenTakenError(requested || '', error?.details || null);
    if (message.includes('already_in_queue')) throw new AlreadyInQueueError();
    if (message.includes('doctor_not_found')) throw new Error('That doctor is not part of this hospital.');
    if (message.includes('patient_not_found')) throw new Error('Patient record not found.');
    if (!isMissingFunction(error)) throw new Error(message || 'Could not add to the queue');

    console.warn('[queueRegistration] queue_add_patient missing — using legacy numbering');
    return legacyAddPatientToQueue({ ...input, tokenNumber: requested, setPatientToken });
}

/** The pre-1 Dec 2026 path: numbers chosen in the browser, no lock. */
async function legacyAddPatientToQueue(input: AddToQueueInput): Promise<AddToQueueResult> {
    const since = todayStartIso();
    const { data: today, error: todayError } = await withTimeout(
        (supabase as any)
            .from('hospital_queues')
            .select('token_number, status, doctor_id, queue_number')
            .eq('hospital_id', input.hospitalId)
            .gte('created_at', since) as Promise<{ data: any[] | null; error: any }>,
        TIMEOUT_MS,
        'Loading today\'s queue timed out'
    );
    if (todayError) throw todayError;
    const rows = today || [];
    const numeric = rows
        .map(r => parseInt(String(r.token_number ?? '').trim(), 10))
        .filter(n => !isNaN(n) && n > 0);
    const nextFree = String((numeric.length ? Math.max(...numeric) : 0) + 1);

    let token = (input.tokenNumber || '').trim();
    if (token) {
        const taken = rows.some(r => String(r.token_number ?? '').trim() === token && r.status !== 'cancelled');
        if (taken) throw new TokenTakenError(token, nextFree);
    } else {
        token = nextFree;
    }
    const queueNumber = rows
        .filter(r => r.doctor_id === input.doctorId)
        .reduce((max, r) => Math.max(max, Number(r.queue_number) || 0), 0) + 1;

    const { data, error } = await withTimeout(
        (supabase as any)
            .from('hospital_queues')
            .insert({
                hospital_id: input.hospitalId,
                patient_id: input.patientId,
                doctor_id: input.doctorId,
                queue_number: queueNumber,
                token_number: token,
                status: 'pending',
            })
            .select('id')
            .single() as Promise<{ data: any; error: any }>,
        TIMEOUT_MS,
        'Adding to the queue timed out. Check the queue before trying again.'
    );
    if (error) throw error;

    if (input.setPatientToken !== false) {
        await (supabase as any).from('hospital_patients').update({ token_number: token }).eq('id', input.patientId);
    }
    return { queueId: data?.id, tokenNumber: token, queueNumber };
}

/**
 * A returning patient who walks in closes their earliest open review — the rule
 * reception has applied since April (see the Review Assignment Map in CLAUDE.md
 * for why "earliest, any doctor" is a known hazard). Non-critical: returns
 * whether a review was closed and never throws.
 */
export async function completeEarlyReview(hospitalId: string, patientId: string): Promise<boolean> {
    try {
        const { data: activeReview } = await (supabase as any)
            .from('hospital_patient_reviews')
            .select('id')
            .eq('hospital_id', hospitalId)
            .eq('patient_id', patientId)
            .in('status', ['pending', 'rescheduled'])
            .order('next_review_date', { ascending: true })
            .limit(1)
            .maybeSingle();
        if (!activeReview?.id) return false;
        const now = new Date().toISOString();
        const { error } = await (supabase as any)
            .from('hospital_patient_reviews')
            .update({ status: 'completed', completed_at: now, updated_at: now })
            .eq('id', activeReview.id);
        return !error;
    } catch (err) {
        console.warn('Auto-complete review failed (non-critical):', err);
        return false;
    }
}

export interface QueueCandidate {
    id: string;
    name: string;
    age: string | null;
    gender: string | null;
    mr_number: string | null;
    father_husband_name: string | null;
    phone: string | null;
    place: string | null;
}

export interface TodayQueueEntry {
    queueId: string;
    doctorId: string | null;
    doctorName: string | null;
    tokenNumber: string | null;
    status: string | null;
}

/** Name or MR search for the doctor-side "Add to my queue". */
export async function searchQueueCandidates(hospitalId: string, term: string): Promise<QueueCandidate[]> {
    const q = term.trim();
    if (!q) return [];
    // Commas and brackets end a PostgREST or() filter, so they are dropped, not escaped.
    const escaped = q.replace(/[,()]/g, ' ').replace(/[%_]/g, (m) => `\\${m}`);
    const { data, error } = await withTimeout(
        (supabase as any)
            .from('hospital_patients')
            .select('id, name, age, gender, mr_number, father_husband_name, phone, place')
            .eq('hospital_id', hospitalId)
            .or(`name.ilike.%${escaped}%,mr_number.ilike.%${escaped}%`)
            .order('name', { ascending: true })
            .limit(25) as Promise<{ data: any[] | null; error: any }>,
        TIMEOUT_MS,
        'Patient search timed out'
    );
    if (error) throw error;
    return (data || []) as QueueCandidate[];
}

/** Today's queue rows for these patients, keyed by patient id (cancelled rows left out). */
export async function fetchTodayQueueEntries(hospitalId: string, patientIds: string[]): Promise<Record<string, TodayQueueEntry[]>> {
    const ids = patientIds.filter(Boolean);
    if (!ids.length) return {};
    const { data, error } = await withTimeout(
        (supabase as any)
            .from('hospital_queues')
            .select('id, patient_id, doctor_id, token_number, status, doctor:hospital_doctors(name)')
            .eq('hospital_id', hospitalId)
            .in('patient_id', ids)
            .gte('created_at', todayStartIso()) as Promise<{ data: any[] | null; error: any }>,
        TIMEOUT_MS,
        'Loading today\'s queue timed out'
    );
    if (error) throw error;
    const out: Record<string, TodayQueueEntry[]> = {};
    for (const r of data || []) {
        if (r.status === 'cancelled') continue;
        (out[r.patient_id] ||= []).push({
            queueId: r.id,
            doctorId: r.doctor_id,
            doctorName: r.doctor?.name ?? null,
            tokenNumber: r.token_number ?? null,
            status: r.status ?? null,
        });
    }
    return out;
}

export interface NewQueuePatientInput {
    name: string;
    age: string;
    gender?: string | null;
    mrNumber?: string | null;
    fatherHusbandName?: string | null;
    phone?: string | null;
    place?: string | null;
}

export class MrNumberExistsError extends Error {
    constructor(public readonly existing: QueueCandidate) {
        super(`MR number ${existing.mr_number} already belongs to ${existing.name}.`);
        this.name = 'MrNumberExistsError';
    }
}

/**
 * Create a patient from the doctor side. An MR number already on file is
 * refused with the existing patient attached, so the caller can offer them
 * instead of creating a duplicate record that splits their history.
 */
export async function createQueuePatient(hospitalId: string, input: NewQueuePatientInput): Promise<QueueCandidate> {
    const mr = (input.mrNumber || '').trim();
    const mrNumber = mr && mr.toUpperCase() !== 'KNH/' ? mr : null;

    if (mrNumber) {
        const { data: existing, error } = await withTimeout(
            (supabase as any)
                .from('hospital_patients')
                .select('id, name, age, gender, mr_number, father_husband_name, phone, place')
                .eq('hospital_id', hospitalId)
                .eq('mr_number', mrNumber)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle() as Promise<{ data: any; error: any }>,
            TIMEOUT_MS,
            'Checking the MR number timed out'
        );
        if (error) throw error;
        if (existing) throw new MrNumberExistsError(existing as QueueCandidate);
    }

    const { data, error } = await withTimeout(
        (supabase as any)
            .from('hospital_patients')
            .insert({
                hospital_id: hospitalId,
                name: input.name.trim(),
                age: input.age.trim() || null,
                gender: input.gender || null,
                mr_number: mrNumber,
                father_husband_name: (input.fatherHusbandName || '').trim() || null,
                phone: (input.phone || '').trim() || null,
                place: (input.place || '').trim() || null,
                token_number: null,
            })
            .select('id, name, age, gender, mr_number, father_husband_name, phone, place')
            .single() as Promise<{ data: any; error: any }>,
        TIMEOUT_MS,
        'Saving the patient timed out'
    );
    if (error) throw error;
    return data as QueueCandidate;
}
