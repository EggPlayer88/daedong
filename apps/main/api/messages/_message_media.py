"""일반 첨부의 컨테이너 경계를 읽기만 한다. 코덱을 실행하거나 미리보기를 만들지 않는다."""
from struct import unpack_from


def _chunks(data, start, end, limit, riff=False):
    count = 0
    while start < end:
        count += 1
        if count > limit or end-start < 8:
            raise ValueError()
        header = 8
        if riff:
            kind, length = unpack_from('<4sI', data, start)
            size = length+8
        else:
            size, kind = unpack_from('>I4s', data, start)
            if size == 1:
                size, = unpack_from('>Q', data, start+8)
                header = 16
            elif not size:
                size = end-start
        if size < header or start+size > end:
            raise ValueError()
        yield kind, start+header, start+size
        start += size + (size % 2 if riff else 0)
    if start != end:
        raise ValueError()


def _riff(data, ext, limit):
    if data[:4] != b'RIFF' or unpack_from('<I', data, 4)[0]+8 != len(data):
        return False
    if ext == 'wav' and data[8:12] == b'WAVE':
        chunks = {kind:(a,b) for kind,a,b in _chunks(data,12,len(data),limit,True)}
        a,b = chunks[b'fmt ']
        first,last = chunks[b'data']
        if b-a < 16 or first == last:
            return False
        encoding, channels, rate, _, align, _ = unpack_from('<HHIIHH',data,a)
        return encoding in (1,3,6,7,65534) and 0 < channels <= 32 and rate > 0 and align > 0
    if ext == 'avi' and data[8:12] == b'AVI ':
        lists = {data[a:a+4]:(a+4,b) for kind,a,b in _chunks(data,12,len(data),limit,True)
                 if kind == b'LIST' and b-a >= 4}
        start,end = lists[b'hdrl']
        header = any(k == b'avih' and b-a >= 56 for k,a,b in _chunks(data,start,end,limit,True))
        start,end = lists[b'movi']
        return header and end-start > 8
    return False


def _iso(data, ext, limit):
    boxes = list(_chunks(data,0,len(data),limit))
    if not boxes or boxes[0][0] != b'ftyp' or not any(k == b'mdat' and b>a for k,a,b in boxes):
        return False
    _,start,end = boxes[0]
    if end-start < 8 or end-start > 1024 or (end-start)%4:
        return False
    brands = {data[i:i+4] for i in range(start,end,4) if i != start+4}
    if ext == 'heic':
        if not brands.intersection((b'heic',b'heix',b'hevc',b'hevx')):
            return False
        for kind,a,b in boxes:
            if kind == b'meta':
                fields = {k for k,_,_ in _chunks(data,a+4,b,limit)}
                return {b'hdlr',b'pitm',b'iloc',b'iinf',b'iprp'} <= fields
        return False
    if not brands.intersection((b'isom',b'mp41',b'mp42',b'iso2',b'iso4',b'iso5',b'iso6',b'qt  ',b'M4A ',b'M4V ',b'avc1')):
        return False
    tracks = set()
    for kind,a,b in boxes:
        if kind != b'moov':
            continue
        for child,c,d in _chunks(data,a,b,limit):
            if child != b'trak':
                continue
            for entry,e,f in _chunks(data,c,d,limit):
                if entry == b'mdia':
                    for key,g,h in _chunks(data,e,f,limit):
                        if key == b'hdlr' and h-g >= 12:
                            tracks.add(data[g+8:g+12])
    return b'soun' in tracks and b'vide' not in tracks if ext=='m4a' else b'vide' in tracks


def _mp3(data):
    # ID3 이후 실제로 연속된 MPEG Layer III 프레임 두 개를 확인한다.
    offset = 0
    if data.startswith(b'ID3'):
        if len(data)<10 or any(n & 128 for n in data[6:10]):
            return False
        offset = 10 + sum(n << shift for n,shift in zip(data[6:10],(21,14,7,0)))
        if data[3] == 4 and data[5] & 16:
            offset += 10
    for _ in range(2):
        if len(data)-offset < 4:
            return False
        x,y,z,_ = data[offset:offset+4]
        version, rate, index = (y>>3)&3, (z>>2)&3, z>>4
        if x!=255 or y&0xe6!=0xe2 or version==1 or rate==3 or index in (0,15):
            return False
        sample = (44100,48000,32000)[rate] // {0:4,2:2,3:1}[version]
        kbps = ((0,32,40,48,56,64,80,96,112,128,160,192,224,256,320) if version==3
                else (0,8,16,24,32,40,48,56,64,80,96,112,128,144,160))[index]
        offset += (144000 if version==3 else 72000)*kbps//sample + ((z>>1)&1)
    return offset <= len(data)


def media(data, ext, limit):
    if ext in ('wav','avi'):
        return _riff(data,ext,limit)
    if ext in ('m4a','mp4','mov','heic'):
        return _iso(data,ext,limit)
    return ext=='mp3' and _mp3(data)
