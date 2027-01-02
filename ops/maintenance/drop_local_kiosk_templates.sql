-- Local EO preview only. Legacy kiosk E2E scripts need these fixtures in a separate test DB.
-- Back up both tables first. Run with psql -v apply=1 to commit, otherwise roll back.
\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply 0
\endif
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
    IF current_database() <> 'oes_eo04_preview_0102' THEN
        RAISE EXCEPTION 'Expected the local EO preview database';
    END IF;
    LOCK TABLE public.kiosk_d01_shift_template, public.kiosk_e2e_ticket_template IN ACCESS EXCLUSIVE MODE;
    IF (SELECT count(*) FROM public.kiosk_d01_shift_template) <> 1
       OR (SELECT count(*) FROM public.kiosk_e2e_ticket_template) <> 1 THEN
        RAISE EXCEPTION 'Unexpected fixture size';
    END IF;
END $$;
DROP TABLE public.kiosk_d01_shift_template, public.kiosk_e2e_ticket_template RESTRICT;
\if :apply
    COMMIT;
\else
    ROLLBACK;
\endif
