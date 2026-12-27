UPDATE workhub.timetable_lessons SET pinned=false,changed_by='publish',starts_at='2026-12-28 09:00+09',ends_at='2026-12-28 09:45+09' WHERE id='old';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(jsonb_set(basis,'{resources}',(basis->'resources')||'[{"id":"Y","kind":"teacher","label":"교사 Y"},{"id":"Z","kind":"teacher","label":"교사 Z"}]'),'{lessons,1,resourceIds,0}','"Y"') || '{"fixed":[],"unavailable":[]}';
UPDATE workhub.timetable_lessons SET teacher_ids=ARRAY['Y'], uses=jsonb_set(uses,'{0,id}','"Y"') WHERE id='hist-old';
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[],"unavailable":[],"preferences":[]}',placements='[{"lessonId":"A","slotId":"Mon"},{"lessonId":"B","slotId":"Thu"}]' WHERE id='draft-old';
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[],"unavailable":[{"day":1,"startMinute":540,"endMinute":585,"resourceId":"Y"}],"preferences":[]}' WHERE id='draft';
CREATE FUNCTION pg_temp.request(extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT workhub_private.t3_plan(ROW('school','Asia/Seoul','2026-12-20'::date,'manager','manager')::workhub_private.actor_context,
    jsonb_build_object('kind','substitute','lessonId','old','expectedVersion',l.version,'substituteTeacherId','Y','reason','연수')||extra,
    'preview','2026-12-21 10:00+09','request1') FROM workhub.timetable_lessons l WHERE id='old'
$$;
SAVEPOINT before_change;
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect(pg_temp.request()->'blockers'='[]' AND (SELECT workhub_private.t2_unavailable('pub-new',pg_temp.request()#>'{rows,0,uses}',starts_at,ends_at,'Asia/Seoul') FROM workhub.timetable_lessons WHERE id='old'),'기존 판에서 새 교사 불가 시간 미검출 재현');
ROLLBACK TO before_change;
UPDATE workhub.timetable_lessons SET teacher_ids=ARRAY['X','Z'],uses=uses||'[{"id":"Z","kind":"teacher","capacity":1}]' WHERE id='old';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{lessons,0,resourceIds}','["X","Z","C"]');
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[],"unavailable":[],"preferences":[]}' WHERE id='draft';
SELECT pg_temp.expect(pg_temp.request()#>'{rows,0,teacher_ids}'='["Y"]','기존 공동수업에서 두 명 모두 빠지는 문제 재현');
ROLLBACK TO before_change;
