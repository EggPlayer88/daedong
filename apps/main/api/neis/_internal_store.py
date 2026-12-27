"""기존 비공개 문서 버킷에서 학교·학년도별 확정판을 추가만 한다."""
import re

from _hwpx_basic import CheckError, parse_json
from _desk_state import unpack as decode, pack as encode

BUCKET = "workhub-document-files"
LIMIT = 3_000_000


def _prefix(scope):
    if not re.fullmatch(r"[a-f0-9]{64}", scope):
        raise CheckError("INVALID_INPUT", 400)
    return "neis-internal-v1/" + scope + "/"


def _ensure_private(client):
    info = parse_json(client._request("GET", "/storage/v1/bucket/" + BUCKET))
    if (not isinstance(info, dict) or info.get("id") != BUCKET or info.get("public") is not False
            or info.get("allowed_mime_types") not in (None, []) and "application/json" not in info["allowed_mime_types"]):
        raise CheckError("NOT_READY")


def latest_version(client, scope):
    _ensure_private(client)
    prefix = _prefix(scope)
    result = parse_json(client._request("POST", "/storage/v1/object/list/" + BUCKET, {
        "prefix": prefix, "limit": 1, "offset": 0, "sortBy": {"column": "name", "order": "desc"}}))
    if result == []:
        return 0
    if not isinstance(result, list) or len(result) != 1 or not isinstance(result[0], dict):
        raise CheckError("INVALID_RESPONSE", 502)
    name = result[0].get("name")
    if not isinstance(name, str) or not re.fullmatch(r"[0-9]{9}\.json", name) or int(name[:9]) < 1:
        raise CheckError("INVALID_RESPONSE", 502)
    return int(name[:9])


def load(client, config, scope):
    version = latest_version(client, scope)
    if not version:
        return {"version": 0, "confirmedAt": None, "ranges": [], "rows": []}
    contents = client.download(BUCKET, _prefix(scope) + f"{version:09}.json", LIMIT)
    return decode(config, parse_json(contents), scope, version)


def append(client, config, state, *, before_write=None):
    # 같은 판에는 같은 경로만 부여한다. 기본 POST(no upsert)는 이미 있으면 교체하지 않는다.
    # 두 학기·빈칸까지 한 객체에 담아 동시 확정이나 중간 실패로 반쪽만 반영되지 않게 한다.
    version = state["version"]
    if not 1 <= version <= 999999999:
        raise CheckError("CONFLICT", 409)
    packed = encode(config, state)
    import json
    if len(json.dumps(packed, ensure_ascii=False).encode()) > LIMIT or decode(config, packed, state["school"], version) != state:
        raise CheckError("INVALID_RESPONSE", 502)
    if before_write is not None:
        before_write()
    append_checked(client, state["school"], version, packed)


def append_checked(client, scope, version, packed):
    # 검산된 객체만 새 판으로 추가하고 응답 유실은 같은 경로의 원문으로 판별한다.
    if not 1 <= version <= 999999999:
        raise CheckError("CONFLICT", 409)
    name = _prefix(scope) + f"{version:09}.json"
    try:
        client._request("POST", "/storage/v1/object/" + BUCKET + "/" + name, packed)
    except CheckError as error:
        if error.code not in ("CONFLICT", "RESULT_UNKNOWN"):
            raise
        # 업로드 응답이 끊겼을 수 있으므로 같은 경로를 읽어서만 확인한다.
    saved = parse_json(client.download(BUCKET, name, LIMIT))
    if saved != packed:
        raise CheckError("CONFLICT", 409)
