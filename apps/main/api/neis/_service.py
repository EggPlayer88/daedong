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
from _internal_timetable import import_profile, preview, read_files, school_key, take_assignments
from _desk_state import views, published_week, after_excel, fields, differences, last_received
import _desk as desk
import _shared_desk as shared
import _lesson_sheet as lesson_sheet
import _lesson_approval as lesson_approval
import _internal_store as store


class Client(SupabaseClient):
    def public_rpc(self,name,args,authorization):
        if name not in ("workhub_neis_status", "workhub_school_admin_readiness",
                        "workhub_timetable_readiness", "workhub_timetable_operations_readiness",
                        "workhub_teacher_roster_get", "workhub_timetable_course_hours", "workhub_timetable_dated_commit",
                        "workhub_timetable_operations_get", "workhub_timetable_operations_references"):
            raise CheckError("INVALID_INPUT",400)
        return parse_json(self._request("POST","/rest/v1/rpc/"+name,args,authorization=authorization,maximum=4000000))

    def server_rpc(self,name,args):
        if name not in ("workhub_neis_refresh_targets","workhub_neis_claim","workhub_neis_finish",
                        "workhub_timetable_dated_ready", "workhub_timetable_dated_stage"):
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


def _manager(client, member, school, authorization):
    # 관리실 화면과 같은 편성 권한을 서버에서도 검사한다.
    info = client.public_rpc("workhub_timetable_readiness", {"p_member_id": member}, authorization)
    if (not isinstance(info, dict) or info.get("contract") != "timetable.v1" or "error" in info
            or info.get("schoolId") != school or info.get("memberId") != member
            or not isinstance(info.get("data"), dict)):
        return False
    data = info["data"]
    return data.get("available") is True or (data.get("available") is False and data.get("reason") == "basis_missing")


def class_hours(payload, authorization, client, provider=None, env=None):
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
        return school_id, status.get("timetableDelegated") is True

    school_id, delegated = school()

    def can_edit():
        # 전용 위임은 로그인한 소속으로 조회한 RPC만 신뢰한다. 내보낸 Excel이나 본문은 권한 근거로 쓰지 않는다.
        check = _manager if delegated else _admin
        return check(client, member, school_id, authorization)

    def verify():
        if school() != (school_id, delegated) or not can_edit():
            raise CheckError("FORBIDDEN", 403)

    can_confirm = can_edit()
    if not reading and not can_confirm:
        raise CheckError("FORBIDDEN", 403)
    internal_config = import_profile(config)
    base = read_hours(config)
    if payload["kind"] == "desk":
        year = config["year"]

        def check_manager():
            if not _manager(client, member, school_id, authorization):
                raise CheckError("FORBIDDEN", 403)

        def guarded():
            verify()
            check_manager()

        def sync(start, end, report=None, issues=None):
            query("timetable", config, start, end, year)

            def failed():
                return desk.failed_receipt(client, internal_config, school_id, start, end, guarded)

            try:
                result = refresh(client, provider or Provider(env.get("NEIS_API_KEY")), school_id,
                                 "timetable", year, start, end)
            except NeisError:
                return failed()
            except CheckError as error:
                if error.code in ("QUERY_FAILED", "RESULT_UNKNOWN"):
                    failed()
                raise
            if result.get("status") not in ("updated", "recent"):
                return failed()
            exact = {**args, "p_from": start, "p_to": end}
            try:
                source = client.public_rpc("workhub_neis_status", exact, authorization)
            except CheckError as error:
                if error.code == "QUERY_FAILED":
                    failed()
                raise
            if (not isinstance(source, dict) or source.get("contract") != "neis.v1"
                    or source.get("configured") is not True or source.get("canManage") is not True
                    or source.get("schoolId") != school_id or not isinstance(source.get("source"), dict)
                    or any(source["source"].get(k) != config[k] for k in ("officeCode", "schoolCode"))
                    or any(source.get(k) != v for k, v in {"memberId": member, **scope, "from": start, "to": end}.items())):
                raise CheckError("FORBIDDEN", 403)
            if source.get("errorCode") or not source.get("fetchedAt"):
                return failed()
            try:
                status = desk.receive(client, internal_config, base, school_id, start, end,
                                      source["rows"], source["fetchedAt"], guarded,
                                      report=report, cached=result["status"] == "recent", issues=issues)
            except (NeisError, KeyError, TypeError, ValueError):
                return failed()
            return "recent" if result["status"] == "recent" and status == "updated" else status

        check_manager()
        if payload["action"] == "lesson_days":
            return lesson_sheet.saved_days(client, internal_config, school_id, member, payload["body"], guarded)
        if payload["action"] in lesson_approval.ACTIONS:
            return lesson_approval.run(client, internal_config, base, school_id, member, payload["action"],
                                       payload["body"], guarded,
                                       lambda name, args: client.public_rpc(name, args, authorization))
        if payload["action"] in ("shared", "share", "lesson_sheet", "save_lesson_sheet"):
            handler = shared.run if payload["action"] in ("shared", "share") else lesson_sheet.run
            return handler(client, internal_config, base, school_id, member, payload["action"], payload["body"],
                           guarded, lambda: client.public_rpc(
                               "workhub_teacher_roster_get", {"p_member_id": member}, authorization))
        def read_schedule(name, params):
            return client.public_rpc(name, {"p_member_id": member, **params}, authorization)

        return desk.run(client, internal_config, base, school_id, member, payload["action"],
                        payload["body"], guarded, sync, read_schedule)

    assignments = None
    books = None
    if not reading:
        if payload.get("includeTeachers") is True:
            if not _manager(client, member, school_id, authorization):
                raise CheckError("FORBIDDEN", 403)
            books = read_files(payload["files"], internal_config, include_teachers=True)
            assignments = take_assignments(internal_config, books)
        else:
            books = read_files(payload["files"], internal_config)
    current = store.load(client, internal_config, school_key(school_id, config))
    latest, rows = views(internal_config, base, current)
    if not reading:
        review, candidate = preview(internal_config, latest, current, books, school_id, member, working=rows)
        candidate = after_excel(internal_config, current, candidate, review, member)
        verify()
        if payload["kind"] == "internal_confirm":
            if review["locked"] or not hmac.compare_digest(payload["token"], review["token"]):
                raise CheckError("CONFLICT", 409)
            store.append(client, internal_config, candidate)
            verify()
            review.update(version=candidate["version"], confirmedAt=candidate["confirmedAt"], locked=True)
        # 미리보기에서만 돌려준다. 확인 번호·확정 응답·공개본·교시 저장에는 포함하지 않는다.
        if assignments is not None:
            if not _manager(client, member, school_id, authorization):
                raise CheckError("FORBIDDEN", 403)
            review["assignments"] = assignments
        return {"data": review}

    curriculum = read_curriculum(config)
    if school() != (school_id, delegated):
        raise CheckError("FORBIDDEN", 403)
    internal = {k: current[k] for k in ("version", "confirmedAt", "ranges")}
    data = {"contract": "class-hours.v1", "schoolId": school_id, "memberId": member,
            "year": config["year"], "cutoff": min(config["cutoff"], rows[-1][0]),
            "coverageEnd": rows[-1][0], "rows": rows, "internal": {**internal, "canConfirm": can_confirm}}
    if can_confirm and _manager(client, member, school_id, authorization):
        data["desk"] = {"sharedVersion": shared.latest_version(client, school_key(school_id, config)),
                        "pending": len(differences(internal_config, current, latest, rows)),
                        "unpublished": len(desk.publication_changes(internal_config, current, rows)),
                        "publishedAt": fields(current)["publishedAt"],
                        "receivedAt": last_received(fields(current))}
    if curriculum is not None:
        data["curriculum"] = curriculum
    return {"data": data}


def execute(payload,authorization,client=None,provider=None,environ=None):
    env=os.environ if environ is None else environ
    if not isinstance(payload, dict) or not isinstance(payload.get("kind"), str):
        raise NeisError("INVALID_INPUT")
    required = {"memberId", "kind", "year"}
    if payload["kind"] == "desk":
        required.update(("action", "body"))
    elif payload["kind"] in ("internal_preview", "internal_confirm"):
        required.add("files")
        if payload["kind"] == "internal_preview" and payload.get("includeTeachers") is True:
            required.add("includeTeachers")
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
    if payload["kind"] == "teacher_publication":
        from _teacher_publication import read_publication

        def approved(school_id, year):
            config = import_profile(hours_profile())
            if type(year) is not int or year != config["year"]:
                raise NeisError("INVALID_INPUT")
            state = store.load(client, config, school_key(school_id, config))
            return published_week(config, state, payload["from"], payload["to"])

        return read_publication(client, authorization, payload, approved)
    if payload["kind"] in ("class_hours", "internal_preview", "internal_confirm", "desk"):
        return class_hours(payload, authorization, client, provider, env)
    args={"p_member_id":payload["memberId"],"p_kind":payload["kind"],"p_year":payload["year"],"p_from":payload["from"],"p_to":payload["to"]}
    before=client.public_rpc("workhub_neis_status",args,authorization)
    if before.get("contract")!="neis.v1" or before.get("memberId")!=payload["memberId"] or not before.get("configured"):
        raise NeisError("NOT_READY")
    if payload["kind"]!="meals" and before.get("canManage") is not True:
        raise CheckError("FORBIDDEN",403)
    # 별도 원본 비교도 관리실과 같은 시간표 담당자가 요청할 때만 외부에서 받는다.
    if payload["kind"] == "timetable" and not _manager(client, payload["memberId"], before["schoolId"], authorization):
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
    targets=client.server_rpc("workhub_neis_refresh_targets",{})
    if not isinstance(targets,list) or len(targets)>1:
        raise NeisError("INVALID_RESPONSE")
    results=[]
    for school in targets:
        # 시간표는 담당자가 직접 조회한다. 급식·학사일정·학급 자료의 예약 갱신은 유지한다.
        for kind,a,b in (("meals",month_start,end_month),("schedule",year_start,year_end),("classes",year_start,year_end)):
            try:
                result=refresh(client,provider,school["schoolId"],kind,year,a.isoformat(),b.isoformat())
                results.append({"kind":kind,**result})
            except (CheckError,NeisError):
                results.append({"kind":kind,"status":"failed"})
    return {"status":"completed" if all(r["status"] not in ("failed","kept") for r in results) else "partial","results":results}
