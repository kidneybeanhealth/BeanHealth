-- ============================================================================
-- One place that hands out OP tokens: queue_add_patient()
-- ============================================================================
-- Until now reception picked the token itself: max+1 of the queue it had
-- loaded, refused only if that list already held it. Nothing in the database
-- stopped two rows sharing an active token on the same day, and queue_number
-- was read-then-insert. KKC has had 3 days since August where two different
-- patients held the same active token with only one desk adding. With the
-- doctor/PA dashboard also able to add patients (1 Dec 2026), two screens
-- would race far more often, and the pharmacy board announces a token, so a
-- clash calls the wrong patient.
--
-- Every screen that puts a patient in the OP queue now calls this function.
-- A per-hospital advisory lock makes token choice and insert one step.
--
--   p_token_number  NULL/blank -> next token (max of today's tokens + 1, same
--                   rule reception's screen used, cancelled rows included in
--                   the max). A given token is accepted only if no
--                   non-cancelled row holds it today; otherwise SQLSTATE
--                   P0001 'token_taken' with the next free token in DETAIL.
--   p_set_patient_token  also stamp hospital_patients.token_number (reception
--                   skips this when the patient is already in another
--                   doctor's queue today).
--   p_added_by      shown on the queue row ("Added by …"). NULL = reception.
--
-- "Today" is IST, which is what both dashboards' browser-local midnight
-- means at KKC.
-- ============================================================================

ALTER TABLE public.hospital_queues
    ADD COLUMN IF NOT EXISTS added_by TEXT;

COMMENT ON COLUMN public.hospital_queues.added_by IS
    'Who put this row in the queue when it was not reception (e.g. "Dr. X" or a PA name). NULL = reception.';

-- The function, both dashboards and the pharmacy all read "today's rows for a
-- hospital"; there was no index for it (suggestions.md R2).
CREATE INDEX IF NOT EXISTS idx_hospital_queues_hospital_created
    ON public.hospital_queues (hospital_id, created_at);

CREATE OR REPLACE FUNCTION public.queue_add_patient(
    p_patient_id        UUID,
    p_doctor_id         UUID,
    p_token_number      TEXT    DEFAULT NULL,
    p_set_patient_token BOOLEAN DEFAULT TRUE,
    p_added_by          TEXT    DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid        UUID := auth.uid();
    v_hospital   UUID;
    v_day_start  TIMESTAMPTZ := (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata')) AT TIME ZONE 'Asia/Kolkata';
    v_requested  TEXT := NULLIF(btrim(COALESCE(p_token_number, '')), '');
    v_next       INTEGER;
    v_token      TEXT;
    v_queue_no   INTEGER;
    v_queue_id   UUID;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;

    SELECT hospital_id INTO v_hospital
    FROM hospital_patients WHERE id = p_patient_id;
    IF v_hospital IS NULL THEN
        RAISE EXCEPTION 'patient_not_found';
    END IF;

    -- Same two ownership rules as hospital_queues' own RLS policies.
    IF NOT (v_hospital = v_uid
            OR EXISTS (SELECT 1 FROM hospitals h WHERE h.id = v_hospital AND h.user_id = v_uid)) THEN
        RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM hospital_doctors d WHERE d.id = p_doctor_id AND d.hospital_id = v_hospital) THEN
        RAISE EXCEPTION 'doctor_not_found';
    END IF;

    -- One writer per hospital at a time, until this transaction ends.
    PERFORM pg_advisory_xact_lock(hashtextextended('queue_add_patient:' || v_hospital::text, 0));

    -- Two screens adding the same patient to the same doctor at once.
    IF EXISTS (
        SELECT 1 FROM hospital_queues q
        WHERE q.hospital_id = v_hospital
          AND q.patient_id = p_patient_id
          AND q.doctor_id = p_doctor_id
          AND q.created_at >= v_day_start
          AND q.status IN ('pending', 'in_progress')
    ) THEN
        RAISE EXCEPTION 'already_in_queue';
    END IF;

    SELECT COALESCE(MAX(btrim(q.token_number)::INTEGER), 0) + 1 INTO v_next
    FROM hospital_queues q
    WHERE q.hospital_id = v_hospital
      AND q.created_at >= v_day_start
      AND q.token_number ~ '^\s*[0-9]{1,9}\s*$';

    IF v_requested IS NULL THEN
        v_token := v_next::TEXT;
    ELSE
        IF EXISTS (
            SELECT 1 FROM hospital_queues q
            WHERE q.hospital_id = v_hospital
              AND q.created_at >= v_day_start
              AND btrim(q.token_number) = v_requested
              AND COALESCE(q.status, '') <> 'cancelled'
        ) THEN
            RAISE EXCEPTION 'token_taken' USING DETAIL = v_next::TEXT;
        END IF;
        v_token := v_requested;
    END IF;

    SELECT COALESCE(MAX(q.queue_number), 0) + 1 INTO v_queue_no
    FROM hospital_queues q
    WHERE q.doctor_id = p_doctor_id
      AND q.created_at >= v_day_start;

    INSERT INTO hospital_queues (hospital_id, patient_id, doctor_id, queue_number, token_number, status, added_by)
    VALUES (v_hospital, p_patient_id, p_doctor_id, v_queue_no, v_token, 'pending', NULLIF(btrim(COALESCE(p_added_by, '')), ''))
    RETURNING id INTO v_queue_id;

    IF p_set_patient_token THEN
        UPDATE hospital_patients SET token_number = v_token WHERE id = p_patient_id;
    END IF;

    RETURN jsonb_build_object(
        'queue_id', v_queue_id,
        'token_number', v_token,
        'queue_number', v_queue_no
    );
END;
$$;

REVOKE ALL ON FUNCTION public.queue_add_patient(UUID, UUID, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.queue_add_patient(UUID, UUID, TEXT, BOOLEAN, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
