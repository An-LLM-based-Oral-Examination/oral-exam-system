-- psql -X -v ON_ERROR_STOP=1 -f tests/shift-exam-distribution.sql
-- Uses the migrated trigger function with transaction-local fixtures.
BEGIN;
CREATE TEMP TABLE official_exam_sessions AS TABLE public.official_exam_sessions WITH NO DATA;
CREATE TEMP TABLE real_exam_session_shifts AS TABLE public.real_exam_session_shifts WITH NO DATA;
CREATE TEMP TABLE official_exam_session_sets AS TABLE public.official_exam_session_sets WITH NO DATA;
CREATE TEMP TABLE student_exam_tickets AS TABLE public.student_exam_tickets WITH NO DATA;

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.student_exam_tickets'::regclass
                   AND tgname='validate_exam_distribution' AND tgenabled <> 'D') THEN
        RAISE EXCEPTION 'Missing ticket distribution guard';
    END IF;
END $$;
CREATE TRIGGER validate_exam_distribution BEFORE INSERT OR UPDATE OF shift_id,session_set_id,is_shared_distribution
    ON student_exam_tickets FOR EACH ROW EXECUTE FUNCTION public.validate_exam_distribution();

DO $test$
DECLARE
    sid uuid := gen_random_uuid();
    ids uuid[] := ARRAY(SELECT gen_random_uuid() FROM generate_series(1,4));
    papers uuid[] := ARRAY(SELECT gen_random_uuid() FROM generate_series(1,3));
    rooms uuid[] := ARRAY(SELECT gen_random_uuid() FROM generate_series(1,4));
    ticket uuid;
BEGIN
    INSERT INTO official_exam_sessions (id,exam_distribution_mode) VALUES (sid,'SHARED_PER_SHIFT');
    INSERT INTO real_exam_session_shifts (id,session_id,start_time,end_time)
        SELECT id,sid,now(),now()+interval '1 hour' FROM unnest(rooms) id;
    INSERT INTO official_exam_session_sets (id,session_id,exam_set_id)
        SELECT id,sid,gen_random_uuid() FROM unnest(papers) id;
    INSERT INTO student_exam_tickets (id,shift_id) SELECT ids[i],rooms[i] FROM generate_series(1,4) i;
    UPDATE real_exam_session_shifts SET original_start_time=now(),original_end_time=now()+interval '1 hour' WHERE id=ANY(rooms[1:3]);
    UPDATE real_exam_session_shifts SET original_start_time=now()+interval '2 hours',original_end_time=now()+interval '3 hours' WHERE id=rooms[4];
    UPDATE student_exam_tickets SET seat_number=2,shift_id=rooms[1] WHERE id=ids[2];
    UPDATE student_exam_tickets SET session_set_id=papers[1] WHERE id=ANY(ids[1:3]);
    IF (SELECT count(*) FROM student_exam_tickets WHERE id=ANY(ids[1:3]) AND is_shared_distribution)<>3 THEN RAISE EXCEPTION 'ENT missing'; END IF;
    BEGIN
        UPDATE student_exam_tickets SET session_set_id=papers[2] WHERE id=ids[3];
        RAISE EXCEPTION 'ENT accepted two papers';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
        UPDATE student_exam_tickets SET session_set_id=papers[1] WHERE id=ids[4];
        RAISE EXCEPTION 'ENT reused paper';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    UPDATE student_exam_tickets SET session_set_id=papers[2] WHERE id=ids[4];
    UPDATE student_exam_tickets SET session_set_id=NULL WHERE id=ANY(ids[1:4]);
    UPDATE official_exam_sessions SET exam_distribution_mode='UNIQUE_PER_STUDENT' WHERE id=sid;
    UPDATE student_exam_tickets SET session_set_id=papers[1] WHERE id IN (ids[1],ids[3]);
    FOREACH ticket IN ARRAY ARRAY[ids[2],ids[4]] LOOP
        BEGIN
            UPDATE student_exam_tickets SET session_set_id=papers[1] WHERE id=ticket;
            RAISE EXCEPTION 'SE invalid duplicate';
        EXCEPTION WHEN unique_violation THEN NULL; END;
    END LOOP;
    UPDATE student_exam_tickets SET session_set_id=papers[2] WHERE id=ids[2];
    UPDATE student_exam_tickets SET session_set_id=papers[3] WHERE id=ids[4];
    RAISE NOTICE 'PASS: ENT & SE same room, other room, other slot';
END $test$;
ROLLBACK;
