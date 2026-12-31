-- Temporary popup review data. Run phase1_popup_review_cleanup.sql after review.
BEGIN;
UPDATE official_exam_sessions SET required_set_count = 3 WHERE id='be2999ed-eb18-77ef-8bdc-c42c75ea0c19';
INSERT INTO exam_authoring_assignments
(id,course_id,session_id,structure_id,lecturer_id,assigned_by,set_count,deadline,notes)
VALUES ('00000000-0000-0000-0000-00000000d201','00000000-0000-0000-0000-000000000e01','be2999ed-eb18-77ef-8bdc-c42c75ea0c19','00000000-0000-0000-0000-000000000e91','00000000-0000-0000-0000-000000000003','00000000-0000-0000-000b-000000000001',2,'2026-12-29T10:00:00Z','DEMO POPUP: đề giảng viên');
INSERT INTO exam_sets (id,assignment_id,structure_id,course_id,created_by,set_code,status,approved_by,approved_at,submitted_at,generated_at,is_sample_set,is_active)
VALUES
('00000000-0000-0000-0000-00000000d202','00000000-0000-0000-0000-00000000d201','00000000-0000-0000-0000-000000000e91','00000000-0000-0000-0000-000000000e01','00000000-0000-0000-0000-000000000003','DEMO-GV-ENT001-01','OFFICIAL','00000000-0000-0000-000b-000000000001',now(),now(),now(),false,true),
('00000000-0000-0000-0000-00000000d203',NULL,'00000000-0000-0000-0000-000000000e91','00000000-0000-0000-0000-000000000e01','00000000-0000-0000-0000-000000000003','DEMO-KHO-ENT001-01','OFFICIAL','00000000-0000-0000-000b-000000000001',now(),now(),now(),false,true);
COMMIT;
