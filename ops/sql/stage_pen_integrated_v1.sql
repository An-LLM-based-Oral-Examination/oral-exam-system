-- Stage a new inactive official version. Never replace the current structure or existing tickets.
DO $pen$
DECLARE
  base record;
  blueprint uuid;
  writing uuid;
  label text;
BEGIN
  FOR base IN
    SELECT e.*, c.code FROM public.exam_structures e JOIN public.courses c ON c.id=e.course_id
    WHERE e.structure_kind='OFFICIAL' AND e.is_active
      AND c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
  LOOP
    label := 'PEN Integrated v1 - ' || base.code;
    IF EXISTS (SELECT FROM public.exam_structures WHERE course_id=base.course_id AND name=label) THEN
      CONTINUE;
    END IF;
    INSERT INTO public.course_question_types
      (id,course_id,code,name,description,display_order,is_active,created_by,created_at,updated_at,archetype_code)
    SELECT gen_random_uuid(),base.course_id,t.code,t.title,t.title,t.ord,true,base.created_by,now(),now(),t.kind
    FROM (VALUES
      ('READ_ALOUD_CLOZE','Read aloud and complete',4,'ORAL_CLOZE_READ_ALOUD'),
      ('READING_MULTI_ORAL','Reading and oral responses',5,'STIMULUS_MULTI_ORAL'),
      ('LISTENING_SPEAKING','Listening and speaking',2,'STIMULUS_MULTI_ORAL'),
      ('ENGLISH_WRITING','English writing',6,'TEXT_WRITING'),
      ('ORAL_REPRODUCTION','Oral reproduction',7,'ORAL_REPRODUCTION'),
      ('AI_ROLEPLAY','AI roleplay',8,'AI_ROLEPLAY'),
      ('AUDIO_QA','Audio Q&A',3,'AUDIO_PROMPT_ORAL')
    ) t(code,title,ord,kind)
    WHERE NOT EXISTS (SELECT FROM public.course_question_types q WHERE q.course_id=base.course_id AND q.code=t.code);

    blueprint := gen_random_uuid();
    writing := gen_random_uuid();
    INSERT INTO public.exam_structures
      (id,course_id,created_by,name,structure_kind,version,parent_structure_id,total_questions,
       easy_count,medium_count,hard_count,duration_minutes,required_set_count,bloom_distribution,is_active,created_at)
    SELECT blueprint,base.course_id,base.created_by,label,'OFFICIAL',max(version)+1,base.id,
      8,2,4,2,60,base.required_set_count,'{}'::jsonb,false,now()
    FROM public.exam_structures WHERE course_id=base.course_id;

    INSERT INTO public.exam_structure_sections
      (id,structure_id,order_index,title,duration_minutes,allow_slot_carry_over,has_strict_slot_timers)
    SELECT gen_random_uuid(),blueprint,s.ord,s.title,s.minutes,false,false
    FROM (VALUES (1,'Read aloud',5),(2,'Reading and listening',17),(3,'Writing',30),(4,'Speaking',8)) s(ord,title,minutes);

    INSERT INTO public.exam_structure_slots
      (id,section_id,structure_id,slot_order_in_section,global_order_index,question_type_id,
       difficulty,bloom_level,max_points,input_mode,has_follow_up,max_follow_up_questions,
       allow_notepad,context_source_slot_id,duration_seconds,grading_mode,keep_stimulus_visible,max_audio_plays,
       max_sub_items,min_sub_items,prep_seconds,item_groups_json,roleplay_rules_json)
    SELECT CASE WHEN t.pos=5 THEN writing ELSE gen_random_uuid() END,s.id,blueprint,t.ord,t.pos,q.id,
      t.difficulty,t.bloom,t.points,'VoiceOnly',t.pos=7,CASE WHEN t.pos=7 THEN 2 ELSE 0 END,
      t.pos=4,CASE WHEN t.pos=6 THEN writing END,t.duration,t.grading,t.pos NOT IN (6,8),t.plays,t.items,t.items,t.prep,
      CASE WHEN t.code='LISTENING_SPEAKING' THEN '[{"code":"LISTEN","label":"Listening","count":3,"weight":1},{"code":"BOTH","label":"Reading and Listening","count":2,"weight":2}]'::jsonb END,
      CASE WHEN t.code='AI_ROLEPLAY' THEN '{"minCues":2,"maxCues":5}'::jsonb END
    FROM (VALUES
      (1,1,1,'READ_ALOUD_CLOZE','easy',NULL::text,1.0,NULL::integer,'AUDIO_NATIVE_RUBRIC',NULL,0,NULL::integer),
      (2,1,2,'READ_ALOUD_CLOZE','easy',NULL::text,1.0,NULL::integer,'AUDIO_NATIVE_RUBRIC',NULL,0,NULL::integer),
      (3,2,1,'READING_MULTI_ORAL','medium',NULL::text,1.2,NULL::integer,'AUDIO_NATIVE_RUBRIC',NULL,3,NULL::integer),
      (4,2,2,'LISTENING_SPEAKING','medium',NULL::text,2.8,NULL::integer,'AUDIO_NATIVE_RUBRIC',2,5,NULL::integer),
      (5,3,1,'ENGLISH_WRITING','hard',NULL::text,2.0,NULL::integer,'TEXT_RUBRIC',NULL,0,NULL::integer),
      (6,4,1,'ORAL_REPRODUCTION','medium',NULL::text,0.4,NULL::integer,'CROSS_BLOCK_CHECK',NULL,0,NULL::integer),
      (7,4,2,'AI_ROLEPLAY','hard',NULL::text,0.8,NULL::integer,'AUDIO_NATIVE_RUBRIC',NULL,0,NULL::integer),
      (8,4,3,'AUDIO_QA','medium',NULL::text,0.8,NULL::integer,'AUDIO_NATIVE_RUBRIC',2,2,NULL::integer)
    ) t(pos,part,ord,code,difficulty,bloom,points,duration,grading,plays,items,prep)
    JOIN public.exam_structure_sections s ON s.structure_id=blueprint AND s.order_index=t.part
    JOIN public.course_question_types q ON q.course_id=base.course_id AND q.code=t.code AND q.is_active;
    IF (SELECT count(*) FROM public.exam_structure_slots WHERE structure_id=blueprint) <> 8 THEN
      RAISE EXCEPTION 'Invalid PEN type catalog for %',base.code;
    END IF;
  END LOOP;

  -- Idempotent backfill for previously staged inactive PEN Integrated v1 blueprints (keeps is_active = false)
  UPDATE public.exam_structure_slots sl
  SET item_groups_json = '[{"code":"LISTEN","label":"Listening","count":3,"weight":1},{"code":"BOTH","label":"Reading and Listening","count":2,"weight":2}]'::jsonb
  FROM public.exam_structures es
  JOIN public.courses c ON c.id = es.course_id
  JOIN public.course_question_types qt ON qt.course_id = c.id AND qt.code = 'LISTENING_SPEAKING'
  WHERE sl.structure_id = es.id
    AND sl.question_type_id = qt.id
    AND es.structure_kind = 'OFFICIAL'
    AND es.is_active = FALSE
    AND es.name = ('PEN Integrated v1 - ' || c.code)
    AND c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
    AND sl.min_sub_items = 5
    AND sl.max_sub_items = 5
    AND sl.item_groups_json IS NULL;

  UPDATE public.exam_structure_slots sl
  SET roleplay_rules_json = '{"minCues":2,"maxCues":5}'::jsonb
  FROM public.exam_structures es
  JOIN public.courses c ON c.id = es.course_id
  JOIN public.course_question_types qt ON qt.course_id = c.id AND qt.code = 'AI_ROLEPLAY'
  WHERE sl.structure_id = es.id
    AND sl.question_type_id = qt.id
    AND es.structure_kind = 'OFFICIAL'
    AND es.is_active = FALSE
    AND es.name = ('PEN Integrated v1 - ' || c.code)
    AND c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
    AND sl.roleplay_rules_json IS NULL;

  UPDATE public.exam_structure_slots sl
  SET grading_mode = 'AUDIO_NATIVE_RUBRIC',
      input_mode = 'VoiceOnly',
      transcript_buffer_seconds = NULL
  FROM public.exam_structures es
  JOIN public.courses c ON c.id = es.course_id
  JOIN public.course_question_types qt ON qt.course_id = c.id
  WHERE sl.structure_id = es.id
    AND sl.question_type_id = qt.id
    AND es.structure_kind = 'OFFICIAL'
    AND es.is_active = FALSE
    AND es.name = ('PEN Integrated v1 - ' || c.code)
    AND c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
    AND qt.code IN ('READ_ALOUD_CLOZE', 'READING_MULTI_ORAL', 'LISTENING_SPEAKING', 'AI_ROLEPLAY', 'AUDIO_QA')
    AND (sl.grading_mode IS DISTINCT FROM 'AUDIO_NATIVE_RUBRIC' OR sl.input_mode IS DISTINCT FROM 'VoiceOnly' OR sl.transcript_buffer_seconds IS NOT NULL);

  UPDATE public.exam_structure_slots sl
  SET keep_stimulus_visible = FALSE,
      input_mode = 'VoiceOnly',
      transcript_buffer_seconds = NULL
  FROM public.exam_structures es
  JOIN public.courses c ON c.id = es.course_id
  JOIN public.course_question_types qt ON qt.course_id = c.id AND qt.code = 'ORAL_REPRODUCTION'
  WHERE sl.structure_id = es.id
    AND sl.question_type_id = qt.id
    AND es.structure_kind = 'OFFICIAL'
    AND es.is_active = FALSE
    AND es.name = ('PEN Integrated v1 - ' || c.code)
    AND c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
    AND (sl.keep_stimulus_visible = TRUE OR sl.input_mode IS DISTINCT FROM 'VoiceOnly' OR sl.transcript_buffer_seconds IS NOT NULL);

  UPDATE public.exam_structure_sections sec
  SET has_strict_slot_timers = FALSE,
      allow_slot_carry_over = FALSE
  FROM public.exam_structures es
  JOIN public.courses c ON c.id = es.course_id
  WHERE sec.structure_id = es.id
    AND es.structure_kind = 'OFFICIAL'
    AND es.is_active = FALSE
    AND es.name = ('PEN Integrated v1 - ' || c.code)
    AND c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
    AND (sec.has_strict_slot_timers = TRUE OR sec.allow_slot_carry_over = TRUE);

  UPDATE public.exam_structure_slots sl
  SET clo_id = NULL,
      bloom_level = NULL,
      duration_seconds = NULL,
      prep_seconds = NULL
  FROM public.exam_structures es
  JOIN public.courses c ON c.id = es.course_id
  WHERE sl.structure_id = es.id
    AND es.structure_kind = 'OFFICIAL'
    AND es.is_active = FALSE
    AND es.name = ('PEN Integrated v1 - ' || c.code)
    AND c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
    AND (sl.clo_id IS NOT NULL OR sl.bloom_level IS NOT NULL OR sl.duration_seconds IS NOT NULL OR sl.prep_seconds IS NOT NULL);
END $pen$;
