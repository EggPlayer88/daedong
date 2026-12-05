"""확정 R1S는 읽기만 하고 XLSX 증분을 재현 가능하게 만든다. DB에는 접속하지 않는다."""
from pathlib import Path
import re, hashlib, json

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
R1S = ROOT / 'database/workhub/r1s'
A = (R1S/'R1S-01_모델_쓰기게이트.sql').read_text('utf-8')
B = (R1S/'R1S-02_공개함수_권한.sql').read_text('utf-8')

def function(source, name):
    match = re.search(r'CREATE (?:OR REPLACE )?FUNCTION '+re.escape(name)+r'\(.*?\$\$.*?\$\$;', source, re.S)
    if not match: raise ValueError(name)
    return match.group()

def body_hash(sql): return hashlib.md5(sql.split('$$')[1].encode()).hexdigest()
def once(text, old, new):
    if text.count(old) != 1: raise ValueError('교체 지점이 하나가 아닙니다: '+old)
    return text.replace(old,new)

signatures = {
 'c_require':'workhub_private.c_require(workhub_private.actor_context,text)',
 'c_file_problem':'workhub_private.c_file_problem(workhub.file_objects,jsonb,jsonb)',
 'c_prepare':'workhub_private.c_prepare(workhub_private.actor_context,jsonb,jsonb,text)',
}
originals={name:function(A,'workhub_private.'+name) for name in signatures}
preserved={
 'workhub_private.c_basic_effective(text,date)':function(A,'workhub_private.c_basic_effective'),
 'workhub_private.c_basic_readiness(text,date)':function(A,'workhub_private.c_basic_readiness'),
 'workhub_private.c_basic_claim(workhub_private.actor_context,text,text)':function(B,'workhub_private.c_basic_claim'),
 'workhub_private.c_basic_finish(workhub_private.actor_context,text,text,text,uuid,jsonb)':function(B,'workhub_private.c_basic_finish'),
 'public.workhub_collection_basic_readiness(text)':function(B,'public.workhub_collection_basic_readiness'),
 'public.workhub_file_basic_claim(uuid,text,text,text)':function(B,'public.workhub_file_basic_claim'),
 'public.workhub_file_basic_finish(uuid,text,text,text,text,uuid,jsonb)':function(B,'public.workhub_file_basic_finish'),
 'workhub_private.c_basic_member(uuid,text)':function(B,'workhub_private.c_basic_member'),
}
# 현재 OP1의 일반 교사 참여 경계를 그대로 재현한다. 초기 R1S gate로 되돌리지 않는다.
OP=(ROOT/'database/workhub-participation/op1/OP1-01_업무참여_모델과함수.sql').read_text('utf-8')
patches=json.loads(OP.split('$patches$')[1])
for entry in patches:
 if entry['signature'] in preserved:
  for old,new in entry['steps']:preserved[entry['signature']]=preserved[entry['signature']].replace(old,new)
storage=function((ROOT/'database/workhub/r1/R1-03_공개함수_Storage.sql').read_text('utf-8'),'workhub_storage.object_readable')
storage=storage.replace("v_op NOT IN ('object.upload', 'object.get_authenticated')","v_op NOT IN ('object.upload', 'object.get_authenticated', 'object.get_authenticated_info')").replace("v_op <> 'object.get_authenticated'","v_op NOT IN ('object.get_authenticated', 'object.get_authenticated_info')")
storage=storage.replace('workhub_private.member_actor(','workhub_private.op1_actor_collections(')
guards={**{signatures[n]:body_hash(s) for n,s in originals.items()},**{n:body_hash(s) for n,s in preserved.items()},
 'workhub_storage.object_readable(text)':body_hash(storage),
 'workhub_storage.document_readable(text,uuid)':'626c7b65dca171d673cdea98db7e07a6',
 'workhub_storage.knowledge_readable(text,uuid)':'8bc5e3e6ef6762573f8230127b0dd70d',
}
NT=(ROOT/'database/workhub-notifications/nt1/NT1-01_메시지_수합공개_알림.sql').read_text('utf-8')
for name in ['nt1_message_notice','nt1_collection_notice']:
 guards['workhub_private.'+name+'()']=body_hash(function(NT,'workhub_private.'+name))

require=originals['c_require'].replace('workhub_private.c_basic_readiness(', 'workhub_private.xf1_readiness(').replace('workhub_private.c_basic_effective(', 'workhub_private.xf1_effective(')
file_problem=once(originals['c_file_problem'], "f.verification ->> 'profile' = p_eff ->> 'basicProfile'", "f.verification ->> 'profile' = p_eff ->> 'basicProfile'\n               OR f.extension = 'xlsx' AND f.verification ->> 'profile' = p_eff ->> 'xlsxProfile'")
# 괄호로 프로필 대조와 근거 검사의 AND 우선순위를 고정한다.
file_problem=once(file_problem,"p_eff ->> 'basicProfile' IS NOT NULL AND f.verification", "p_eff ->> 'basicProfile' IS NOT NULL AND (f.verification")
file_problem=once(file_problem,"p_eff ->> 'xlsxProfile'\n              AND", "p_eff ->> 'xlsxProfile')\n              AND")
prepare=once(originals['c_prepare'], "eff := workhub_private.c_require(p_ctx, 'write');", "eff := workhub_private.c_require(p_ctx, 'write');\n  IF v_ext = 'xlsx' AND eff ->> 'xlsxProfile' IS NOT NULL THEN\n    eff := workhub_private.xf1_file_effective(p_ctx.school_id, p_ctx.school_today);\n    IF eff IS NULL THEN RAISE EXCEPTION 'NOT_READY'; END IF;\n  END IF;")

claim=function(B,'workhub_private.c_basic_claim').replace('workhub_private.c_basic_claim(', 'workhub_private.xf1_claim(')
claim=claim.replace("'file.basic_claim'", "'file.xlsx_claim'")
claim=once(claim,"IF b.file_id IS NULL THEN", "IF b.file_id IS NULL OR b.profile <> 'xlsx_structure_v1' OR f.extension <> 'xlsx' THEN")
claim=once(claim,"eff := workhub_private.c_require(p_ctx, 'write');", "PERFORM workhub_private.c_require(p_ctx, 'write');\n  eff := workhub_private.xf1_file_effective(p_ctx.school_id, p_ctx.school_today);")
claim=claim.replace("'state', 'checking', 'leaseToken'", "'state', 'checking', 'profile', 'xlsx_structure_v1', 'leaseToken'")
finish=function(B,'workhub_private.c_basic_finish').replace('workhub_private.c_basic_finish(', 'workhub_private.xf1_finish(')
finish=finish.replace("'file.basic_finish'", "'file.xlsx_finish'").replace("'hwpx'", "'xlsx'").replace('c_hwpx', 'c_xlsx').replace('HWPX 구조','XLSX 구조')
finish=once(finish,"IF b.file_id IS NULL THEN", "IF b.file_id IS NULL OR b.profile <> 'xlsx_structure_v1' OR f.extension <> 'xlsx' THEN")
finish=once(finish,"eff := workhub_private.c_require(p_ctx, 'write');", "PERFORM workhub_private.c_require(p_ctx, 'write');\n  eff := workhub_private.xf1_file_effective(p_ctx.school_id, p_ctx.school_today);")
finish=finish.replace("'FILE_HWPX_REQUIRED_PART'", "'FILE_XLSX_REQUIRED_PART','FILE_ACTIVE_CONTENT'").replace("'application/hwp+zip'", "'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'")

public_readiness=preserved['public.workhub_collection_basic_readiness(text)'].replace('workhub_collection_basic_readiness','workhub_collection_document_readiness').replace('c_basic_readiness','xf1_readiness')
public_claim=function(B,'public.workhub_file_basic_claim').replace('workhub_file_basic_claim','workhub_file_xlsx_claim').replace('workhub_private.c_basic_claim','workhub_private.xf1_claim')
public_finish=function(B,'public.workhub_file_basic_finish').replace('workhub_file_basic_finish','workhub_file_xlsx_finish').replace('workhub_private.c_basic_finish','workhub_private.xf1_finish')

prefix=(HERE/'install-prefix.sql.txt').read_text('utf-8').replace('__GUARDS__',',\n'.join(" ('"+sig+"','"+h+"')" for sig,h in guards.items()))
helpers=(HERE/'helpers.sql.txt').read_text('utf-8')
functions=[helpers,require,file_problem,prepare,claim,finish,public_readiness,public_claim,public_finish]
suffix="""
REVOKE ALL ON FUNCTION public.workhub_collection_document_readiness(text),public.workhub_file_xlsx_claim(uuid,text,text,text),public.workhub_file_xlsx_finish(uuid,text,text,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workhub_collection_document_readiness(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.workhub_file_xlsx_claim(uuid,text,text,text),public.workhub_file_xlsx_finish(uuid,text,text,text,text,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION workhub_private.xf1_effective(text,date),workhub_private.xf1_readiness(text,date),workhub_private.xf1_file_effective(text,date),workhub_private.xf1_claim(workhub_private.actor_context,text,text),workhub_private.xf1_finish(workhub_private.actor_context,text,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO workhub_private.xf1_installs(batch) VALUES('XF1-01');
COMMIT;
SELECT 'XF1-01' AS no,'엑셀 수합 검사 연결 설치(학교 활성화 없음)' AS item,'ok' AS status;
"""
result=prefix+'\n\n'+'\n\n'.join(functions)+suffix
(HERE/'XF1-01_엑셀검사_비활성설치.sql').write_text(result,encoding='utf-8',newline='\n')
(HERE/'sources.json').write_text(json.dumps(guards,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
print('XF1-01 생성: 운영 접속 없음')

# 설치 전후 비교는 기존 업무 자료·권한·HWPX/다운로드/알림 함수만 담는다.
unchanged={k:v for k,v in guards.items() if k not in signatures.values()}
signature_sql=','.join("'"+n+"'" for n in unchanged)
pre="""-- 읽기 전용. XF1-01 전후 F1~F4가 같아야 한다. 활성화 뒤에는 F2가 달라진다.
SELECT 'P1' AS no,'선행 R1S·NT1 설치' AS item,CASE WHEN workhub_private.c_r1s_ok() AND to_regclass('workhub_private.nt1_installs') IS NOT NULL THEN 'ok' ELSE 'FAIL' END AS status,'설치 전후 모두 ok'::text AS value
UNION ALL SELECT 'P2','XF1 설치 여부','info',CASE WHEN to_regclass('workhub_private.xf1_installs') IS NULL THEN '미설치' ELSE '설치됨' END
UNION ALL SELECT 'F1','기존 회원·소속·역할','compare',md5(coalesce(string_agg(v::text,E'\\n' ORDER BY v::text),'')) FROM (SELECT to_jsonb(t) v FROM workhub.accounts t UNION ALL SELECT to_jsonb(t) FROM workhub.memberships t UNION ALL SELECT to_jsonb(t) FROM workhub.membership_roles t) x
UNION ALL SELECT 'F2','기존 정책·활성화·서비스 주체','compare',md5(coalesce(string_agg(v::text,E'\\n' ORDER BY v::text),'')) FROM (SELECT to_jsonb(t) v FROM workhub.policy_versions t UNION ALL SELECT to_jsonb(t) FROM workhub.basic_profile_activations t UNION ALL SELECT to_jsonb(t) FROM workhub.service_principals t UNION ALL SELECT to_jsonb(t) FROM workhub.service_principal_scopes t) x
UNION ALL SELECT 'F3','기존 수합·파일·검사·임대','compare',md5(coalesce(string_agg(v::text,E'\\n' ORDER BY v::text),'')) FROM (SELECT to_jsonb(t) v FROM workhub.collections t UNION ALL SELECT to_jsonb(t) FROM workhub.file_objects t UNION ALL SELECT to_jsonb(t) FROM workhub.file_basic_checks t UNION ALL SELECT to_jsonb(t) FROM workhub.file_basic_leases t) x
UNION ALL SELECT 'F4','HWPX·다운로드·알림 함수 원문과 권한','compare',md5(coalesce(string_agg(jsonb_build_array(p.oid::regprocedure::text,p.prosrc,p.proowner,p.proacl,p.proconfig)::text,E'\\n' ORDER BY p.oid::regprocedure::text),'')) FROM pg_proc p WHERE p.oid IN (SELECT to_regprocedure(x) FROM unnest(ARRAY[__SIGNATURES__]::text[]) x)
ORDER BY no;
""".replace('__SIGNATURES__',signature_sql)
(HERE/'XF1-00_전후점검.sql').write_text(pre,encoding='utf-8',newline='\n')

new_funcs={}
for match in re.finditer(r'CREATE (?:OR REPLACE )?FUNCTION ([\w.]+)\((.*?)\) RETURNS.*?\$\$(.*?)\$\$;',result,re.S):
 name,args,body=match.groups()
 types=[]
 for arg in args.split(','):
  types.append(arg.strip().split()[1])
 new_funcs[name+'('+','.join(types)+')']=hashlib.md5(body.encode()).hexdigest()
expect={**unchanged,**new_funcs}
values=','.join("('"+name+"','"+h+"')" for name,h in expect.items())
post="""-- XF1-02: 읽기 전용, 마지막 행만 info이며 나머지는 모두 ok여야 한다.
WITH expected(signature,hash) AS (VALUES __VALUES__), f AS (
 SELECT e.*,p.proowner,p.proconfig,p.proacl,md5(replace(p.prosrc,E'\\r\\n',E'\\n')) actual,p.oid FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
), checks(no,item,ok,value) AS (
 SELECT 'XF1-02-01','설치 기록',EXISTS(SELECT 1 FROM workhub_private.xf1_installs WHERE batch='XF1-01'),'XF1-01'
 UNION ALL SELECT 'XF1-02-02','새 함수·기존 함수 원문·소유자·설정',bool_and(actual=hash AND proowner='postgres'::regrole AND proconfig=ARRAY['search_path=""']::text[]) AND count(oid)=count(*),count(*)::text FROM f
 UNION ALL SELECT 'XF1-02-03','내부 함수 API 실행 차단',NOT EXISTS(SELECT 1 FROM f WHERE signature LIKE 'workhub_private.%' AND (has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE') OR has_function_privilege('service_role',oid,'EXECUTE'))),'직접 실행 차단'
 UNION ALL SELECT 'XF1-02-04','공개 함수 역할 분리',has_function_privilege('authenticated','public.workhub_collection_document_readiness(text)','EXECUTE') AND NOT has_function_privilege('anon','public.workhub_collection_document_readiness(text)','EXECUTE') AND NOT has_function_privilege('service_role','public.workhub_collection_document_readiness(text)','EXECUTE') AND NOT EXISTS(SELECT 1 FROM f WHERE signature LIKE 'public.workhub_file_xlsx_%' AND (NOT has_function_privilege('service_role',oid,'EXECUTE') OR has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE'))),'사용자 조회 / 서버 검사'
 UNION ALL SELECT 'XF1-02-05','별도 XLSX 프로필과 HWPX 보존',EXISTS(SELECT 1 FROM workhub.file_check_profiles WHERE profile='xlsx_structure_v1' AND extensions=ARRAY['xlsx']::text[] AND max_file_bytes=20971520 AND checks=ARRAY['size','sha256','xlsx']::text[] AND NOT malware_scan AND NOT content_validation) AND EXISTS(SELECT 1 FROM workhub.file_check_profiles WHERE profile='hwpx_basic_v1' AND extensions=ARRAY['hwpx']::text[] AND max_file_bytes=31457280 AND checks=ARRAY['size','sha256','hwpx']::text[]),'XLSX 20MiB / HWPX 원본 유지'
 UNION ALL SELECT 'XF1-02-06','설치 표 RLS·직접 접근 차단',(SELECT relrowsecurity FROM pg_class WHERE oid='workhub_private.xf1_installs'::regclass) AND NOT has_table_privilege('anon','workhub_private.xf1_installs','SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('authenticated','workhub_private.xf1_installs','SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('service_role','workhub_private.xf1_installs','SELECT,INSERT,UPDATE,DELETE') AND EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='workhub_private.xf1_installs'::regclass AND tgname='xf1_install_immutable' AND tgenabled='O' AND tgtype=27 AND tgfoid='workhub_private.forbid_change()'::regprocedure),'API 직접 접근 없음'
 UNION ALL SELECT 'XF1-02-07','검사·거절 코드 제약',count(*)=2 AND bool_and(convalidated AND conenabled),count(*)::text FROM (SELECT convalidated,contype='c' AND md5(pg_get_constraintdef(oid))='0acde7a7c4efd0f42b704ed7950f12e5' AS conenabled FROM pg_constraint WHERE conrelid='workhub.file_check_profiles'::regclass AND conname='file_check_profiles_checks_check' UNION ALL SELECT convalidated,contype='c' AND md5(pg_get_constraintdef(oid))='1f9de16c9d4ce62752c1fa48f6861e00' FROM pg_constraint WHERE conrelid='workhub.file_basic_checks'::regclass AND conname='file_basic_checks_reject_code_check') c
)
SELECT no,item,CASE WHEN ok IS TRUE THEN 'ok' ELSE 'FAIL' END AS status,value FROM checks
UNION ALL SELECT 'XF1-02-08','XLSX 학교 활성화 수','info',count(*)::text FROM workhub.basic_profile_activations WHERE profile='xlsx_structure_v1' AND state='active'
ORDER BY no;
""".replace('__VALUES__',values)
(HERE/'XF1-02_사후점검.sql').write_text(post,encoding='utf-8',newline='\n')
