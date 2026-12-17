"""승인된 학교 소속과 공개 범위를 재사용하는 나이스 서버 연결."""
import hmac
import os
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/"collections"))
from _hwpx_basic import SupabaseClient, CheckError, parse_json, _token, SHA256
from _provider import Provider, NeisError, query
from _class_hours import profile as hours_profile, read_curriculum, read_hours
from _internal_timetable import effective, import_profile, preview, read_files, school_key
import _internal_store as store


class Client(SupabaseClient):
    def public_rpc(self,name,args,authorization):
        if name not in ("workhub_neis_status", "workhub_school_admin_readiness"):
            raise CheckError("INVALID_INPUT",400)
        return parse_json(self._request("POST","/rest/v1/rpc/"+name,args,authorization=authorization,maximum=4000000))

    def server_rpc(self,name,args):
        if name not in ("workhub_neis_refresh_targets","workhub_neis_claim","workhub_neis_finish"):
            raise CheckError("INVALID_INPUT",400)
        return parse_json(self._request("POST","/rest/v1/rpc/"+name,args,maximum=4000000))


def refresh(client,provider,school_id,kind,year,start,end):
    args={"p_school_id":school_id,"p_kind":kind,"p_year":year,"p_from":start,"p_to":end}
    claim=client.server_rpc("workhub_neis_claim",args)
    if not claim.get("leaseId"):
        return {"status":claim.get("reason","recent")}
    try:
        items=provider.read(kind,claim["source"],start,end,year)
    except NeisError as error:
        client.server_rpc("workhub_neis_finish",{**args,"p_lease_id":claim["leaseId"],"p_items":None,"p_error":error.code})
        return {"status":"kept","errorCode":error.code}
    return client.server_rpc("workhub_neis_finish",{**args,"p_lease_id":claim["leaseId"],"p_items":items,"p_error":None})


def _admin(client, member, school_id, authorization):
    result = client.public_rpc("workhub_school_admin_readiness", {"p_member_id": member}, authorization)
    return (isinstance(result, dict) and result.get("kind") == "workhub-school-admin"
            and type(result.get("schemaVersion")) is int and result["schemaVersion"] == 1
            and result.get("schoolId") == school_id and result.get("memberId") == member
            and "error" not in result and isinstance(result.get("data"), dict)
            and result["data"].get("available") is True)


def class_hours(payload, authorization, client):
    config = hours_profile()
    reading = payload["kind"] == "class_hours"
    checking = ("year", "from", "to") if reading else ("year",)
    if type(payload["year"]) is not int or any(payload[key] != config[key] for key in checking):
        raise NeisError("INVALID_INPUT")
    # N1 시간표 조회와 같은 학교·소속·관리 권한을 확인한다. 권한 확인에는 하루만 요청하며
    # 시간표 범위를 늘리거나 캐시 갱신을 요청하지 않는다. RPC가 돌려준 원문도 사용하지 않는다.
    member = payload["memberId"]
    scope = {"kind": "timetable", "year": config["year"], "from": config["from"], "to": config["from"]}
    args = {"p_member_id": member, **{"p_" + key: value for key, value in scope.items()}}

    def school():
        status = client.public_rpc("workhub_neis_status", args, authorization)
        if (not isinstance(status, dict) or status.get("contract") != "neis.v1"
                or status.get("configured") is not True or any(status.get(k) != v for k, v in scope.items())):
            raise NeisError("NOT_READY")
        source = status.get("source")
        school_id = status.get("schoolId")
        if (status.get("canManage") is not True or status.get("memberId") != member
                or not isinstance(school_id, str) or not school_id.strip()
                or not isinstance(source, dict) or any(source.get(k) != config[k] for k in ("officeCode", "schoolCode"))):
            raise CheckError("FORBIDDEN", 403)
        return school_id

    school_id = school()

    def verify():
        if school() != school_id or not _admin(client, member, school_id, authorization):
            raise CheckError("FORBIDDEN", 403)

    can_confirm = _admin(client, member, school_id, authorization)
    if not reading and not can_confirm:
        raise CheckError("FORBIDDEN", 403)
    internal_config = import_profile(config)
    books = None if reading else read_files(payload["files"], internal_config)
    base = read_hours(config)
    current = store.load(client, internal_config, school_key(school_id, config))
    if not reading:
        review, candidate = preview(internal_config, base, current, books, school_id, member)
        verify()
        if payload["kind"] == "internal_confirm":
            if review["locked"] or not hmac.compare_digest(payload["token"], review["token"]):
                raise CheckError("CONFLICT", 409)
            store.append(client, internal_config, candidate)
            verify()
            review.update(version=candidate["version"], confirmedAt=candidate["confirmedAt"], locked=True)
        return {"data": review}

    rows = effective(base, current)
    curriculum = read_curriculum(config)
    if school() != school_id:
        raise CheckError("FORBIDDEN", 403)
    internal = {k: current[k] for k in ("version", "confirmedAt", "ranges")}
    data = {"contract": "class-hours.v1", "schoolId": school_id, "memberId": member,
            "year": config["year"], "cutoff": min(config["cutoff"], rows[-1][0]),
            "coverageEnd": rows[-1][0], "rows": rows, "internal": {**internal, "canConfirm": can_confirm}}
    if curriculum is not None:
        data["curriculum"] = curriculum
    return {"data": data}


def execute(payload,authorization,client=None,provider=None,environ=None):
    env=os.environ if environ is None else environ
    if not isinstance(payload, dict) or not isinstance(payload.get("kind"), str):
        raise NeisError("INVALID_INPUT")
    required = {"memberId", "kind", "year"}
    if payload["kind"] in ("internal_preview", "internal_confirm"):
        required.add("files")
        if payload["kind"] == "internal_confirm":
            required.add("token")
            if not isinstance(payload.get("token"), str) or not SHA256.fullmatch(payload["token"]):
                raise NeisError("INVALID_INPUT")
    else:
        required.update(("from", "to"))
    if set(payload) != required:
        raise NeisError("INVALID_INPUT")
    if not isinstance(payload["memberId"],str) or not 1<=len(payload["memberId"])<=100:
        raise NeisError("INVALID_INPUT")
    authorization=_token(authorization)
    client=client or Client()
    if payload["kind"] in ("class_hours", "internal_preview", "internal_confirm"):
        return class_hours(payload, authorization, client)
    args={"p_member_id":payload["memberId"],"p_kind":payload["kind"],"p_year":payload["year"],"p_from":payload["from"],"p_to":payload["to"]}
    before=client.public_rpc("workhub_neis_status",args,authorization)
    if before.get("contract")!="neis.v1" or before.get("memberId")!=payload["memberId"] or not before.get("configured"):
        raise NeisError("NOT_READY")
    if payload["kind"]!="meals" and before.get("canManage") is not True:
        raise CheckError("FORBIDDEN",403)
    query(payload["kind"],before["source"],payload["from"],payload["to"],payload["year"])
    provider=provider or Provider(env.get("NEIS_API_KEY"))
    refreshed=refresh(client,provider,before["schoolId"],payload["kind"],payload["year"],payload["from"],payload["to"])
    # 외부 조회가 끝난 뒤에도 같은 로그인·현재 소속이어야 결과를 보여 준다.
    after=client.public_rpc("workhub_neis_status",args,authorization)
    if before["schoolId"]!=after.get("schoolId") or before["memberId"]!=after.get("memberId"):
        raise CheckError("FORBIDDEN",403)
    return {"data":after,"refresh":refreshed}


def cron(authorization,client=None,provider=None,environ=None,today=None):
    env=os.environ if environ is None else environ
    secret=env.get("CRON_SECRET","")
    if len(secret)<32 or not isinstance(authorization,str) or not hmac.compare_digest(authorization,"Bearer "+secret):
        raise CheckError("FORBIDDEN",403)
    client=client or Client()
    provider=provider or Provider(env.get("NEIS_API_KEY"))
    today=today or datetime.now(ZoneInfo("Asia/Seoul")).date()
    year=today.year if today.month>=3 else today.year-1
    year_start,year_end=date(year,3,1),date(year+1,3,1)-timedelta(days=1)
    month_start=today.replace(day=1)
    next_month=(month_start+timedelta(days=32)).replace(day=1)
    end_month=(next_month+timedelta(days=32)).replace(day=1)-timedelta(days=1)
    week=today-timedelta(days=today.weekday())
    targets=client.server_rpc("workhub_neis_refresh_targets",{})
    if not isinstance(targets,list) or len(targets)>1:
        raise NeisError("INVALID_RESPONSE")
    results=[]
    for school in targets:
        for kind,a,b in (("meals",month_start,end_month),("schedule",year_start,year_end),("classes",year_start,year_end),("timetable",week,week+timedelta(days=13))):
            try:
                result=refresh(client,provider,school["schoolId"],kind,year,a.isoformat(),b.isoformat())
                results.append({"kind":kind,**result})
            except (CheckError,NeisError):
                results.append({"kind":kind,"status":"failed"})
    return {"status":"completed" if all(r["status"] not in ("failed","kept") for r in results) else "partial","results":results}
