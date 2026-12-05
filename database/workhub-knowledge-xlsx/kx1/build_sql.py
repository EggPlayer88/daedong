"""P4 확정본은 읽기만 하고 학교 자료 XLSX 증분을 생성한다. 운영 접속 없음."""
from pathlib import Path
import hashlib
import json
import re

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
A = (ROOT/'database/workhub/p4/P4-01_자료_문서_모델.sql').read_text('utf-8')
B = (ROOT/'database/workhub/p4/P4-02_자료_문서_공개함수_Storage.sql').read_text('utf-8')


def function(source, name):
    m = re.search(r'CREATE (?:OR REPLACE )?FUNCTION '+re.escape(name)+r'\(.*?\$\$.*?\$\$;', source, re.S)
    if not m:
        raise ValueError(name)
    return m.group()


def digest(sql):
    return hashlib.md5(sql.split('$$')[1].encode()).hexdigest()


def once(sql, old, new):
    if sql.count(old) != 1:
        raise ValueError(old)
    return sql.replace(old, new)


signatures = {
    'p4_kprepare': 'workhub_private.p4_kprepare(workhub_private.actor_context,jsonb,text,boolean)',
    'p4_kresult_ok': 'workhub_private.p4_kresult_ok(jsonb,workhub.knowledge_files)',
    'p4_kclaim': 'workhub_private.p4_kclaim(workhub_private.actor_context,text,text)',
    'p4_kfinish': 'workhub_private.p4_kfinish(workhub_private.actor_context,text,text,text,uuid,jsonb)',
}
original = {name: function(B, 'workhub_private.'+name) for name in signatures}
preserved = {
    'workhub_private.p4_file_name(jsonb)': function(A, 'workhub_private.p4_file_name'),
    'workhub_private.p4_file_claim_ok(jsonb)': function(B, 'workhub_private.p4_file_claim_ok'),
    'workhub_private.p4_knowledge_file_guard()': function(A, 'workhub_private.p4_knowledge_file_guard'),
    'workhub_private.p4_kcommit(workhub_private.actor_context,jsonb,text,boolean)': function(B, 'workhub_private.p4_kcommit'),
    'workhub_private.p4_koriginal(workhub_private.actor_context,text,integer)': function(B, 'workhub_private.p4_koriginal'),
    'workhub_storage.knowledge_insertable(text)': function(B, 'workhub_storage.knowledge_insertable'),
    'public.workhub_knowledge_import_readiness(text)': function(B, 'public.workhub_knowledge_import_readiness'),
}
guards = {**{signatures[n]: digest(v) for n, v in original.items()}, **{n: digest(v) for n, v in preserved.items()},
          'workhub_storage.knowledge_readable(text,uuid)': '8bc5e3e6ef6762573f8230127b0dd70d'}

prepare = original['p4_kprepare'].replace('workhub_private.p4_file_claim_ok(p_file)', 'workhub_private.kx1_file_claim_ok(p_file)')
prepare = once(prepare, "IF (p_file ->> 'bytes')::bigint > v_max", "IF lower(p_file ->> 'name') LIKE '%.xlsx' THEN\n    IF NOT workhub_private.kx1_ready(p_ctx.school_id) THEN RAISE EXCEPTION 'NOT_READY'; END IF;\n    v_max := least(v_max, 20971520);\n  END IF;\n  IF (p_file ->> 'bytes')::bigint > v_max")
prepare = once(prepare, "|| v_id || '/original.hwpx'", "|| v_id || '/original.' || CASE WHEN lower(p_file ->> 'name') LIKE '%.xlsx' THEN 'xlsx' ELSE 'hwpx' END")
result = once(original['p4_kresult_ok'], 'BEGIN\n', "BEGIN\n  IF lower(f.name) LIKE '%.xlsx' THEN RETURN workhub_private.kx1_result_ok(p, f); END IF;\n")
claim = once(original['p4_kclaim'], "IF NOT workhub_private.p4_ready(p_ctx.school_id, 'knowledge_import') THEN", "IF lower(f.name) LIKE '%.xlsx' AND NOT workhub_private.kx1_ready(p_ctx.school_id) THEN RAISE EXCEPTION 'NOT_READY'; END IF;\n  IF NOT workhub_private.p4_ready(p_ctx.school_id, 'knowledge_import') THEN")
finish = once(original['p4_kfinish'], "IF NOT workhub_private.p4_ready(p_ctx.school_id, 'knowledge_import') THEN", "IF lower(f.name) LIKE '%.xlsx' AND NOT workhub_private.kx1_ready(p_ctx.school_id) THEN RAISE EXCEPTION 'NOT_READY'; END IF;\n  IF NOT workhub_private.p4_ready(p_ctx.school_id, 'knowledge_import') THEN")
finish = once(finish, "f.id, f.school_id, f.version, 'hwpx_text_v1', f.sha256", "f.id, f.school_id, f.version, p_result #>> '{extraction,profile}', f.sha256")
readiness = function(B, 'public.workhub_knowledge_import_readiness').replace('workhub_knowledge_import_readiness', 'workhub_knowledge_document_readiness')
readiness = once(readiness, "'knowledge_import')));", "'knowledge_import'), 'extensions', CASE WHEN workhub_private.kx1_ready(ctx.school_id) THEN jsonb_build_array('hwpx','xlsx') ELSE jsonb_build_array('hwpx') END));")

prefix = """-- KX1-01: 학교 자료 XLSX 본문 추출. 기존 HWPX·질문형 양식·회원·권한·원본 자료 보존.
-- 설치와 학교 활성화는 분리한다. 이 파일만으로는 어느 학교도 XLSX 가져오기가 켜지지 않는다.
BEGIN;
DO $$ DECLARE r record; actual text;
BEGIN
 IF current_user <> 'postgres' THEN RAISE EXCEPTION 'KX1: postgres 역할이 필요합니다.'; END IF;
 IF to_regclass('workhub_private.kx1_installs') IS NOT NULL THEN RAISE EXCEPTION 'KX1: 이미 설치되었습니다. KX1-02로 확인해 주세요.'; END IF;
 FOR r IN SELECT * FROM (VALUES __GUARDS__) e(signature,hash) LOOP
  SELECT md5(replace(prosrc,chr(13),'')) INTO actual FROM pg_proc WHERE oid=to_regprocedure(r.signature) AND proowner='postgres'::regrole AND proconfig=ARRAY['search_path=""']::text[];
  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION 'KX1: 선행 함수 원문·소유자·설정 불일치: %',r.signature; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE proname IN('kx1_ready','kx1_file_claim_ok','kx1_result_ok','kx1_activation_guard','workhub_knowledge_document_readiness')) THEN RAISE EXCEPTION 'KX1: 같은 이름의 함수가 있습니다.'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid IN (__MODIFIED__) AND (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('service_role',p.oid,'EXECUTE'))) THEN RAISE EXCEPTION 'KX1: 내부 함수 실행 권한 불일치'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('p4_kprepare',true,'v'),('p4_kresult_ok',false,'i'),('p4_kclaim',true,'v'),('p4_kfinish',true,'v')) e(name,sec,vol) JOIN pg_proc p ON p.proname=e.name AND p.pronamespace='workhub_private'::regnamespace JOIN pg_language l ON l.oid=p.prolang WHERE p.prosecdef IS DISTINCT FROM e.sec OR p.provolatile::text<>e.vol OR l.lanname<>'plpgsql') THEN RAISE EXCEPTION 'KX1: 실행 속성 불일치'; END IF;
END $$;
CREATE TEMP TABLE kx1_expected_constraints (
 name text,school_id text,owner_membership_id text,id text,storage_path text,profile text,
 CONSTRAINT knowledge_files_name_check CHECK (length(name) BETWEEN 6 AND 240 AND lower(name) LIKE '%.hwpx'),
 CONSTRAINT knowledge_files_path_check CHECK (storage_path = school_id || '/' || owner_membership_id || '/' || id || '/original.hwpx'),
 CONSTRAINT knowledge_extractions_profile_check CHECK (profile = 'hwpx_text_v1')
) ON COMMIT DROP;
DO $$ DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES('workhub.knowledge_files','knowledge_files_name_check'),('workhub.knowledge_files','knowledge_files_path_check'),('workhub.knowledge_extractions','knowledge_extractions_profile_check')) e(rel,name) LOOP
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=to_regclass(r.rel) AND conname=r.name AND convalidated) IS DISTINCT FROM (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='pg_temp.kx1_expected_constraints'::regclass AND conname=r.name) THEN RAISE EXCEPTION 'KX1: 선행 제약 불일치: %',r.name; END IF;
 END LOOP;
END $$;
CREATE TABLE workhub_private.kx1_installs(batch text PRIMARY KEY CHECK(batch='KX1-01'),installed_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE workhub_private.kx1_installs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub_private.kx1_installs FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER kx1_install_immutable BEFORE UPDATE OR DELETE ON workhub_private.kx1_installs FOR EACH ROW EXECUTE FUNCTION workhub_private.forbid_change();
CREATE TABLE workhub_private.kx1_school_activations (
 school_id text PRIMARY KEY REFERENCES workhub.schools(id), active boolean NOT NULL DEFAULT false,
 approved_by_user_id uuid NOT NULL, approval_ref text NOT NULL CHECK(length(btrim(approval_ref)) BETWEEN 1 AND 200),
 deployment_ref text NOT NULL CHECK(length(btrim(deployment_ref)) BETWEEN 1 AND 200),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 stopped_at timestamptz, stopped_by_user_id uuid, stop_ref text CHECK(stop_ref IS NULL OR length(btrim(stop_ref)) BETWEEN 1 AND 200),
 CHECK((stopped_at IS NULL)=(stopped_by_user_id IS NULL) AND (stopped_at IS NULL)=(stop_ref IS NULL))
);
ALTER TABLE workhub_private.kx1_school_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub_private.kx1_school_activations FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE workhub.knowledge_files DROP CONSTRAINT knowledge_files_name_check;
ALTER TABLE workhub.knowledge_files ADD CONSTRAINT knowledge_files_name_check CHECK(length(name) BETWEEN 6 AND 240 AND (lower(name) LIKE '%.hwpx' OR lower(name) LIKE '%.xlsx'));
ALTER TABLE workhub.knowledge_files DROP CONSTRAINT knowledge_files_path_check;
ALTER TABLE workhub.knowledge_files ADD CONSTRAINT knowledge_files_path_check CHECK(storage_path = school_id || '/' || owner_membership_id || '/' || id || '/original.' || CASE WHEN lower(name) LIKE '%.xlsx' THEN 'xlsx' ELSE 'hwpx' END);
ALTER TABLE workhub.knowledge_extractions DROP CONSTRAINT knowledge_extractions_profile_check;
ALTER TABLE workhub.knowledge_extractions ADD CONSTRAINT knowledge_extractions_profile_check CHECK(profile IN('hwpx_text_v1','xlsx_text_v1'));
""".replace('__GUARDS__', ',\n'.join("('"+sig+"','"+h+"')" for sig,h in guards.items())).replace('__MODIFIED__', ','.join("to_regprocedure('"+sig+"')" for sig in signatures.values()))

helpers = (HERE/'helpers.sql.txt').read_text('utf-8')
functions = [helpers, prepare, result, claim, finish, readiness]
suffix = """
REVOKE ALL ON FUNCTION workhub_private.kx1_ready(text),workhub_private.kx1_file_claim_ok(jsonb),workhub_private.kx1_result_ok(jsonb,workhub.knowledge_files),public.workhub_knowledge_document_readiness(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION workhub_private.kx1_activation_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER kx1_activation_guard BEFORE UPDATE ON workhub_private.kx1_school_activations FOR EACH ROW EXECUTE FUNCTION workhub_private.kx1_activation_guard();
CREATE TRIGGER kx1_activation_no_delete BEFORE DELETE ON workhub_private.kx1_school_activations FOR EACH ROW EXECUTE FUNCTION workhub_private.forbid_change();
GRANT EXECUTE ON FUNCTION public.workhub_knowledge_document_readiness(text) TO authenticated;
INSERT INTO workhub_private.kx1_installs(batch) VALUES('KX1-01');
COMMIT;
SELECT 'KX1-01' AS no,'Excel 학교 자료 가져오기 설치(활성화 없음)' AS item,'ok' AS status;
"""
sql = prefix+'\n\n'+'\n\n'.join(v.replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ') for v in functions)+suffix
(HERE/'KX1-01_학교자료_엑셀_비활성설치.sql').write_text(sql,'utf-8',newline='\n')
(HERE/'sources.json').write_text(json.dumps(guards,ensure_ascii=False,indent=2)+'\n','utf-8',newline='\n')
expected = {k:v for k,v in guards.items() if k not in signatures.values()}
def attributes(definition):
    header=definition.split('$$')[0]
    return ('SECURITY DEFINER' in header, 'i' if 'IMMUTABLE' in header else 's' if 'STABLE' in header else 'v',re.search(r'LANGUAGE (\w+)',header)[1])
attrs={k:attributes(v) for k,v in preserved.items()}
attrs['workhub_storage.knowledge_readable(text,uuid)']=attributes(function(B,'workhub_storage.knowledge_readable'))
for match in re.finditer(r'CREATE (?:OR REPLACE )?FUNCTION ([\w.]+)\((.*?)\) RETURNS.*?\$\$(.*?)\$\$;',sql,re.S):
    name,args,body = match.groups()
    types = [a.strip().split()[1] for a in args.split(',')] if args.strip() else []
    expected[name+'('+','.join(types)+')'] = hashlib.md5(body.encode()).hexdigest()
    attrs[name+'('+','.join(types)+')']=attributes(match.group())
values = ','.join("('"+n+"','"+h+"',"+str(attrs[n][0]).lower()+",'"+attrs[n][1]+"','"+attrs[n][2]+"')" for n,h in expected.items())
post = """-- KX1-02: 読기 전용. 마지막 행만 info, 그 외 모두 ok여야 한다.
WITH expected(signature,hash,sec,vol,lang) AS (VALUES __VALUES__), checks(no,item,ok,value) AS (
 SELECT '01','설치 기록',EXISTS(SELECT 1 FROM workhub_private.kx1_installs WHERE batch='KX1-01'),'KX1-01'
 UNION ALL SELECT '02','함수 원문·소유자·설정',NOT EXISTS(SELECT 1 FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature) LEFT JOIN pg_language l ON l.oid=p.prolang WHERE p.oid IS NULL OR md5(replace(p.prosrc,chr(13),''))<>e.hash OR p.proowner<>'postgres'::regrole OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[] OR p.prosecdef IS DISTINCT FROM e.sec OR p.provolatile::text<>e.vol OR l.lanname<>e.lang),'원문·실행 속성 대조'
 UNION ALL SELECT '03','활성표 API 접근 차단',NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r CROSS JOIN unnest(ARRAY['workhub_private.kx1_installs','workhub_private.kx1_school_activations']) t WHERE has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE')),'직접 접근 없음'
 UNION ALL SELECT '04','내부 함수 실행 차단',NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r WHERE n.nspname='workhub_private' AND p.proname IN('kx1_ready','kx1_file_claim_ok','kx1_result_ok','kx1_activation_guard','p4_kprepare','p4_kresult_ok','p4_kclaim','p4_kfinish') AND has_function_privilege(r,p.oid,'EXECUTE')),'내부 함수'
 UNION ALL SELECT '05','준비 상태 조회 권한',has_function_privilege('authenticated','public.workhub_knowledge_document_readiness(text)','EXECUTE') AND NOT has_function_privilege('anon','public.workhub_knowledge_document_readiness(text)','EXECUTE') AND NOT has_function_privilege('service_role','public.workhub_knowledge_document_readiness(text)','EXECUTE'),'authenticated 조회만'
 UNION ALL SELECT '06','기존·새 파일 정체성 제약',NOT EXISTS(SELECT 1 FROM (VALUES('workhub.knowledge_files','knowledge_files_name_check','1e92d6900c88beed091ed61a6f750bc6'),('workhub.knowledge_files','knowledge_files_path_check','366a52942f388adc120b47bb1085bb1f'),('workhub.knowledge_extractions','knowledge_extractions_profile_check','87ac56783b3a8a1d25bcdd8846b50fa4')) e(rel,name,hash) LEFT JOIN pg_constraint c ON c.conrelid=to_regclass(e.rel) AND c.conname=e.name WHERE c.oid IS NULL OR NOT c.convalidated OR md5(pg_get_constraintdef(c.oid))<>e.hash),'이름·경로·추출 프로필 원문'
 UNION ALL SELECT '07','새 표 RLS·설치·승인 기록 불변',count(*)=2 AND bool_and(relrowsecurity) AND NOT EXISTS(SELECT 1 FROM (VALUES('workhub_private.kx1_installs','kx1_install_immutable',27,'workhub_private.forbid_change()'),('workhub_private.kx1_school_activations','kx1_activation_guard',19,'workhub_private.kx1_activation_guard()'),('workhub_private.kx1_school_activations','kx1_activation_no_delete',11,'workhub_private.forbid_change()')) e(rel,name,kind,fn) LEFT JOIN pg_trigger t ON t.tgrelid=to_regclass(e.rel) AND t.tgname=e.name WHERE t.oid IS NULL OR t.tgenabled<>'O' OR t.tgtype<>e.kind OR t.tgqual IS NOT NULL OR t.tgfoid<>to_regprocedure(e.fn)),'비공개 활성화 기록' FROM pg_class WHERE oid IN('workhub_private.kx1_installs'::regclass,'workhub_private.kx1_school_activations'::regclass)
)
SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END status,value FROM checks
UNION ALL SELECT '08','XLSX 가져오기 학교','info',jsonb_build_object('registered',count(*),'active',count(*) FILTER(WHERE active))::text FROM workhub_private.kx1_school_activations ORDER BY no;
""".replace('__VALUES__',values).replace('読기','읽기')
(HERE/'KX1-02_사후점검.sql').write_text(post,'utf-8',newline='\n')
print('KX1 SQL 생성 완료: 운영 접속 없음')
