"""KR1 사후 점검 생성. 입력은 격리 검증 실행기의 조회 함수뿐이다."""
from pathlib import Path

HERE=Path(__file__).resolve().parents[1]


def postcheck(query):
 signatures=['workhub_private.p6_sources(workhub_private.actor_context,workhub.assistant_requests)','workhub_private.kr1_knowledge_excerpt(text,text,text,text)','workhub_private.p6_clean(text)','workhub_private.p6_body(text,text)','workhub_private.p6_label(text,integer,text)']
 rows=query("SELECT n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')',md5(replace(p.prosrc,E'\\r\\n',E'\\n')),p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.oid=ANY(SELECT to_regprocedure(s) FROM unnest(%s::text[]) s) ORDER BY 1",(signatures,))
 assert len(rows)==5
 values=',\n'.join("('%s','%s',%s)"%(s,h,str(sd).lower()) for s,h,sd in rows)
 return (HERE/'test/postcheck.template.sql').read_text('utf-8').replace('__FUNCTIONS__',values)
