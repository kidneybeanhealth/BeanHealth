/**
 * "Add to my queue" — the doctor/PA dashboard's way to give a patient a token
 * when reception is too busy to.
 *
 * Search first: most patients who reach the doctor without a token are
 * returning patients, and a quick new-patient form would create a second record
 * that splits their history. A new record is offered only after a search, and an
 * MR number already on file is refused with that patient offered instead.
 *
 * The token comes from the same database function reception uses
 * (queueRegistrationService → queue_add_patient), so the two screens can never
 * hand out the same number. The row lands in the normal queue tagged
 * "Added by …", so reception, billing and the pharmacy see it as usual.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
    addPatientToQueue,
    AlreadyInQueueError,
    completeEarlyReview,
    createQueuePatient,
    fetchTodayQueueEntries,
    MrNumberExistsError,
    searchQueueCandidates,
    type QueueCandidate,
    type TodayQueueEntry,
} from '../../services/queueRegistrationService';

interface AddToQueueModalProps {
    hospitalId: string;
    doctorId: string;
    doctorName: string;
    /** Who is doing this, shown on the queue row: the PA's name or the doctor's. */
    addedBy: string;
    onClose: () => void;
    /** Called once the row exists. `prescribeNow` = open the prescription straight away. */
    onAdded: (result: { queueId: string; tokenNumber: string; patientId: string; prescribeNow: boolean }) => void;
}

type Mode = 'search' | 'new' | 'done';

const EMPTY_FORM = { name: '', age: '', gender: '', mrNumber: 'KNH/', fatherHusbandName: '', phone: '', place: '' };

const isActive = (e: TodayQueueEntry) => e.status === 'pending' || e.status === 'in_progress';

const AddToQueueModal: React.FC<AddToQueueModalProps> = ({ hospitalId, doctorId, doctorName, addedBy, onClose, onAdded }) => {
    const [mode, setMode] = useState<Mode>('search');
    const [term, setTerm] = useState('');
    const [results, setResults] = useState<QueueCandidate[]>([]);
    const [today, setToday] = useState<Record<string, TodayQueueEntry[]>>({});
    const [searching, setSearching] = useState(false);
    const [searched, setSearched] = useState(false);
    const [selected, setSelected] = useState<QueueCandidate | null>(null);
    const [form, setForm] = useState(EMPTY_FORM);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [mrClash, setMrClash] = useState<QueueCandidate | null>(null);
    const [done, setDone] = useState<{ queueId: string; tokenNumber: string; patientId: string; name: string } | null>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const searchSeq = useRef(0);

    useEffect(() => { searchRef.current?.focus(); }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !submitting) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, submitting]);

    // Debounced search; a slower earlier search never overwrites a later one.
    useEffect(() => {
        if (mode !== 'search') return;
        const q = term.trim();
        if (q.length < 2) { setResults([]); setSearched(false); return; }
        const seq = ++searchSeq.current;
        const t = setTimeout(async () => {
            setSearching(true);
            setError(null);
            try {
                const rows = await searchQueueCandidates(hospitalId, q);
                if (seq !== searchSeq.current) return;
                setResults(rows);
                try {
                    const entries = await fetchTodayQueueEntries(hospitalId, rows.map(r => r.id));
                    if (seq === searchSeq.current) setToday(entries);
                } catch { /* badges only */ }
            } catch (err: any) {
                if (seq === searchSeq.current) setError(err?.message || 'Search failed');
            } finally {
                if (seq === searchSeq.current) { setSearching(false); setSearched(true); }
            }
        }, 300);
        return () => clearTimeout(t);
    }, [term, mode, hospitalId]);

    const selectedEntries = selected ? (today[selected.id] || []) : [];
    const waitingHere = selectedEntries.find(e => e.doctorId === doctorId && isActive(e));
    const seenHereToday = selectedEntries.find(e => e.doctorId === doctorId && !isActive(e));
    const otherDoctor = selectedEntries.find(e => e.doctorId !== doctorId && isActive(e));

    const add = async (patient: QueueCandidate, isNew: boolean, prescribeNow: boolean) => {
        setSubmitting(true);
        setError(null);
        try {
            const added = await addPatientToQueue({
                hospitalId,
                patientId: patient.id,
                doctorId,
                tokenNumber: null,
                // Already in another doctor's queue today: keep that visit's token on the
                // patient record, as reception does on its duplicate override.
                setPatientToken: !(!isNew && otherDoctor),
                addedBy,
            });
            if (!isNew) await completeEarlyReview(hospitalId, patient.id);
            const result = { queueId: added.queueId, tokenNumber: added.tokenNumber, patientId: patient.id };
            if (prescribeNow) {
                onAdded({ ...result, prescribeNow: true });
                return;
            }
            setDone({ ...result, name: patient.name });
            setMode('done');
            onAdded({ ...result, prescribeNow: false });
        } catch (err: any) {
            if (err instanceof AlreadyInQueueError) {
                setError(`${patient.name} is already waiting in your queue.`);
            } else {
                setError(err?.message || 'Could not add to the queue');
            }
        } finally {
            setSubmitting(false);
        }
    };

    const submitNew = async (prescribeNow: boolean) => {
        setError(null);
        setMrClash(null);
        if (!form.name.trim() || !form.age.trim()) {
            setError('Name and age are required.');
            return;
        }
        setSubmitting(true);
        let patient: QueueCandidate;
        try {
            patient = await createQueuePatient(hospitalId, form);
        } catch (err: any) {
            setSubmitting(false);
            if (err instanceof MrNumberExistsError) {
                setMrClash(err.existing);
                setError(err.message);
            } else {
                setError(err?.message || 'Could not save the patient');
            }
            return;
        }
        await add(patient, true, prescribeNow);
    };

    const startNew = () => {
        const q = term.trim();
        // Carry the search over: digits/slashes look like an MR number, anything else a name.
        const looksLikeMr = /\d/.test(q);
        setForm({
            ...EMPTY_FORM,
            name: looksLikeMr ? '' : q,
            mrNumber: looksLikeMr ? q.toUpperCase() : EMPTY_FORM.mrNumber,
        });
        setSelected(null);
        setError(null);
        setMrClash(null);
        setMode('new');
    };

    const useClash = () => {
        if (!mrClash) return;
        setResults([mrClash]);
        setTerm(mrClash.mr_number || mrClash.name);
        setSelected(mrClash);
        setMrClash(null);
        setError(null);
        setMode('search');
        fetchTodayQueueEntries(hospitalId, [mrClash.id]).then(setToday).catch(() => {});
    };

    const ageLabel = (p: QueueCandidate) => {
        const a = String(p.age ?? '').trim();
        if (!a) return null;
        return /[a-z]/i.test(a) ? a : `${a} yrs`;
    };

    const badgeFor = (p: QueueCandidate) => {
        const entries = today[p.id] || [];
        const here = entries.find(e => e.doctorId === doctorId && isActive(e));
        if (here) return { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', text: `In your queue · #${here.tokenNumber || '—'}` };
        const other = entries.find(e => isActive(e));
        if (other) return { cls: 'bg-amber-50 text-amber-700 border-amber-200', text: `Waiting for ${other.doctorName || 'another doctor'} · #${other.tokenNumber || '—'}` };
        if (entries.length) return { cls: 'bg-gray-50 text-gray-600 border-gray-200', text: 'Seen today' };
        return null;
    };

    const input = 'w-full px-3 py-2.5 rounded-xl border border-gray-200 bg-white text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-gray-300';
    const label = 'block text-xs font-bold text-gray-600 mb-1';

    return (
        <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
            <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden" role="dialog" aria-modal="true" aria-labelledby="add-to-queue-title">
                <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-gray-100 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h2 id="add-to-queue-title" className="text-lg font-bold text-gray-900">Add to my queue</h2>
                        <p className="text-sm text-gray-600 mt-0.5">Gives the patient a token for {doctorName}, as reception would.</p>
                    </div>
                    <button onClick={onClose} disabled={submitting} className="p-2 -mr-2 -mt-1 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 disabled:opacity-40" aria-label="Close">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4">
                    {mode === 'search' && (
                        <>
                            <div className="relative">
                                <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                                <input
                                    ref={searchRef}
                                    value={term}
                                    onChange={(e) => { setTerm(e.target.value); setSelected(null); setError(null); }}
                                    placeholder="Search name or MR number"
                                    className={`${input} pl-9`}
                                    autoComplete="off"
                                />
                            </div>

                            {searching && <p className="text-sm text-gray-500 mt-3">Searching…</p>}

                            {!searching && results.length > 0 && (
                                <ul className="mt-3 divide-y divide-gray-100 border border-gray-100 rounded-2xl overflow-hidden">
                                    {results.map((p) => {
                                        const badge = badgeFor(p);
                                        const isSel = selected?.id === p.id;
                                        return (
                                            <li key={p.id}>
                                                <button
                                                    onClick={() => { setSelected(isSel ? null : p); setError(null); }}
                                                    className={`w-full text-left px-4 py-3 transition-colors ${isSel ? 'bg-indigo-50 shadow-[inset_3px_0_0_0_rgb(79,70,229)]' : 'hover:bg-gray-50'}`}
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="font-bold text-gray-900 truncate">{p.name}</span>
                                                        {p.mr_number && <span className="font-mono text-xs font-bold text-indigo-700 shrink-0">{p.mr_number}</span>}
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs text-gray-600">
                                                        {ageLabel(p) && <span>{ageLabel(p)}</span>}
                                                        {p.gender && <span>{p.gender}</span>}
                                                        {p.father_husband_name && <span className="truncate">S/o W/o {p.father_husband_name}</span>}
                                                        {p.place && <span className="truncate">{p.place}</span>}
                                                        {badge && <span className={`px-1.5 py-0.5 rounded-md border font-bold ${badge.cls}`}>{badge.text}</span>}
                                                    </div>
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}

                            {!searching && searched && results.length === 0 && (
                                <p className="text-sm text-gray-600 mt-4">No patient matches “{term.trim()}”.</p>
                            )}

                            {(searched || term.trim().length >= 2) && !searching && (
                                <button onClick={startNew} className="mt-4 text-sm font-bold text-indigo-700 hover:text-indigo-900">
                                    + New patient{results.length ? ' (not in the list)' : ''}
                                </button>
                            )}
                            {!searched && term.trim().length < 2 && (
                                <p className="text-xs text-gray-500 mt-3">Search first, so a returning patient keeps one record.</p>
                            )}
                        </>
                    )}

                    {mode === 'new' && (
                        <div className="space-y-3">
                            <button onClick={() => { setMode('search'); setError(null); setMrClash(null); }} className="text-sm font-bold text-gray-600 hover:text-gray-900">← Back to search</button>
                            <div>
                                <label className={label} htmlFor="atq-name">Name *</label>
                                <input id="atq-name" className={input} value={form.name} onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))} autoFocus />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className={label} htmlFor="atq-age">Age *</label>
                                    <input id="atq-age" className={input} value={form.age} onChange={(e) => setForm(f => ({ ...f, age: e.target.value }))} inputMode="numeric" />
                                </div>
                                <div>
                                    <label className={label} htmlFor="atq-gender">Gender</label>
                                    <select id="atq-gender" className={input} value={form.gender} onChange={(e) => setForm(f => ({ ...f, gender: e.target.value }))}>
                                        <option value="">—</option>
                                        <option value="Male">Male</option>
                                        <option value="Female">Female</option>
                                        <option value="Other">Other</option>
                                    </select>
                                </div>
                            </div>
                            <div>
                                <label className={label} htmlFor="atq-mr">MR number</label>
                                <input id="atq-mr" className={`${input} font-mono`} value={form.mrNumber} onChange={(e) => setForm(f => ({ ...f, mrNumber: e.target.value }))} />
                            </div>
                            <div>
                                <label className={label} htmlFor="atq-so">S/o or W/o</label>
                                <input id="atq-so" className={input} value={form.fatherHusbandName} onChange={(e) => setForm(f => ({ ...f, fatherHusbandName: e.target.value }))} />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className={label} htmlFor="atq-phone">Phone</label>
                                    <input id="atq-phone" className={input} value={form.phone} onChange={(e) => setForm(f => ({ ...f, phone: e.target.value }))} inputMode="tel" />
                                </div>
                                <div>
                                    <label className={label} htmlFor="atq-place">Place</label>
                                    <input id="atq-place" className={input} value={form.place} onChange={(e) => setForm(f => ({ ...f, place: e.target.value }))} />
                                </div>
                            </div>
                            <p className="text-xs text-gray-500">Reception can add the address later.</p>
                        </div>
                    )}

                    {mode === 'done' && done && (
                        <div className="text-center py-6">
                            <div className="mx-auto w-24 h-20 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-3xl font-black text-indigo-700">{done.tokenNumber}</div>
                            <p className="mt-4 text-base font-bold text-gray-900">{done.name}</p>
                            <p className="text-sm text-gray-600 mt-1">Token {done.tokenNumber} is in your queue. Reception will see it too.</p>
                        </div>
                    )}

                    {error && (
                        <div className="mt-4 px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700" role="alert">
                            {error}
                            {mrClash && (
                                <button onClick={useClash} className="block mt-1.5 font-bold text-rose-800 underline">Use {mrClash.name} instead</button>
                            )}
                        </div>
                    )}
                </div>

                {mode === 'search' && selected && (
                    <div className="px-5 sm:px-6 py-4 border-t border-gray-100 bg-gray-50/70">
                        {waitingHere ? (
                            <p className="text-sm font-bold text-emerald-700">Already waiting in your queue as #{waitingHere.tokenNumber || '—'}.</p>
                        ) : (
                            <>
                                {otherDoctor && (
                                    <p className="text-xs text-amber-700 mb-2">Also waiting for {otherDoctor.doctorName || 'another doctor'} as #{otherDoctor.tokenNumber || '—'}. This adds a separate token for you.</p>
                                )}
                                {!otherDoctor && seenHereToday && (
                                    <p className="text-xs text-gray-600 mb-2">You saw this patient earlier today. This adds a new token.</p>
                                )}
                                <div className="flex flex-col-reverse sm:flex-row gap-2">
                                    <button disabled={submitting} onClick={() => add(selected, false, false)} className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-sm font-bold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
                                        Add to queue
                                    </button>
                                    <button disabled={submitting} onClick={() => add(selected, false, true)} className="flex-1 px-4 py-2.5 rounded-xl bg-gray-900 text-sm font-bold text-white hover:bg-black disabled:opacity-50">
                                        {submitting ? 'Adding…' : 'Add and prescribe'}
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                )}

                {mode === 'new' && (
                    <div className="px-5 sm:px-6 py-4 border-t border-gray-100 bg-gray-50/70 flex flex-col-reverse sm:flex-row gap-2">
                        <button disabled={submitting} onClick={() => submitNew(false)} className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-sm font-bold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
                            Save and add to queue
                        </button>
                        <button disabled={submitting} onClick={() => submitNew(true)} className="flex-1 px-4 py-2.5 rounded-xl bg-gray-900 text-sm font-bold text-white hover:bg-black disabled:opacity-50">
                            {submitting ? 'Saving…' : 'Save, add and prescribe'}
                        </button>
                    </div>
                )}

                {mode === 'done' && (
                    <div className="px-5 sm:px-6 py-4 border-t border-gray-100 flex gap-2">
                        <button onClick={onClose} className="flex-1 px-4 py-2.5 rounded-xl bg-gray-900 text-sm font-bold text-white hover:bg-black">Done</button>
                    </div>
                )}
            </div>
        </div>
    );
};

export default AddToQueueModal;
