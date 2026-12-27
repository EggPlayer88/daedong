"""교직원 첨부용 텍스트와 구형 Office 문서를 읽기 전용으로 확인한다."""
import csv
from io import BytesIO, StringIO
import re
from struct import unpack_from


def plain(data, ext):
    if ext == 'rtf':
        # 서식 및 일반 텍스트만 허용한다. 외부 참조, 개체와 바이너리 영역은 거절한다.
        return (data.startswith(b'{\\rtf1') and data.rstrip().endswith(b'}') and b'\0' not in data and
                not re.search(rb'\\(?:obj|field|fld|bin|datafield|filetbl|template|html|xmlopen|do(?:cvar|dhgt))', data, re.I))
    for encoding in ('utf-8-sig', 'utf-16', 'cp949'):
        if encoding == 'utf-16' and not data.startswith((b'\xff\xfe',b'\xfe\xff')):
            continue
        try:
            text = data.decode(encoding)
            break
        except UnicodeError:
            continue
    else:
        return False
    if not text.strip() or re.search(r'[\x00-\x08\x0b\x0e-\x1f\x7f]',text):
        return False
    if re.search(r'<\s*(?:!doctype\s+html|html|svg|script|iframe|object|hta:application)\b', text, re.I):
        return False
    if ext == 'txt':
        return True
    # 표를 열 때 수식으로 해석될 수 있는 칸은 차단한다. 부호가 붙은 숫자는 그대로 허용한다.
    for row in csv.reader(StringIO(text, newline=''), delimiter=',' if ext=='csv' else '\t', strict=True):
        for cell in row:
            value = cell.lstrip(' \t\r\n\ufeff')
            if value.startswith(('=', '+', '-', '@')) and not re.fullmatch(r'[+-]\d+(?:\.\d+)?',value):
                return False
    return True


def _workbook(raw):
    # BIFF8 통합 문서, 일반 시트만 받는다. 암호·매크로 시트와 외부 연결 기록은 제외한다.
    if not raw.startswith(b'\x09\x08\x10\x00\x00\x06\x05\x00'):
        return False
    offset, sheets = 0, 0
    while offset < len(raw):
        kind, size = unpack_from('<HH',raw,offset)
        offset += 4
        if size>8224 or offset+size>len(raw) or kind in (0x002f,0x00d3,0x01ae,0x005d):
            return False
        if kind == 0x0085:
            if size < 8 or raw[offset+5] != 0:
                return False
            sheets += 1
        if kind == 0x0809 and (size < 4 or unpack_from('<H',raw,offset+2)[0] not in (5,16)):
            return False
        if kind==size==0:
            return sheets>0 and not any(raw[offset:])
        offset += size
    return sheets>0


def legacy(data, ext, limits):
    from _inspection import hwp_inspection as cfb
    import olefile
    # 공통 복합 문서 컨테이너의 할당 체인·중복 영역·실제 길이를 먼저 확인한다.
    try:
        sectors = cfb._cfb_header(data)
        with olefile.OleFileIO(BytesIO(data), raise_defects=olefile.DEFECT_INCORRECT) as doc:
            cfb._check_allocation(doc,data,*sectors,limits)
            streams = {tuple(p) for p in doc.listdir(streams=True,storages=True)}
            allowed = {'\x05SummaryInformation','\x05DocumentSummaryInformation','\x01CompObj'}
            allowed |= {'doc':{'WordDocument','0Table','1Table','Data'},
                        'xls':{'Workbook'}, 'ppt':{'PowerPoint Document','Current User','Pictures'}}[ext]
            if any(len(p)!=1 or p[0] not in allowed for p in streams):
                return False
            if ext == 'doc':
                word = doc.openstream('WordDocument').read(32)
                if len(word)<32 or word[:2]!=b'\xec\xa5':
                    return False
                flags = unpack_from('<H',word,10)[0]
                table = '1Table' if flags & 0x200 else '0Table'
                return not flags & 0x8101 and doc.exists(table) and doc.get_size(table)>0
            if ext == 'xls':
                return _workbook(doc.openstream('Workbook').read())
            current = doc.openstream('Current User').read(20)
            raw = doc.openstream('PowerPoint Document').read()
            if len(current)<20 or current[2:4]!=b'\xf6\x0f' or current[12:16]!=b'\x5f\xc0\x91\xe3':
                return False
            # 저장소에 포함되는 VBA, OLE, 암호화 기록은 허용하지 않는다.
            offset, found = 0, False
            while offset < len(raw):
                flags, kind, size = unpack_from('<HHI',raw,offset)
                if kind in (1023,1024,4113,12052) or offset+8+size>len(raw):
                    return False
                found |= kind == 1000
                offset += 8 if flags&15 == 15 else 8+size
            return found
    except (ValueError,KeyError,IndexError,OSError,cfb._Verdict):
        return False
