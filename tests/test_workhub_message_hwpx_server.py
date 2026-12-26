"""메시지 파일 기본 확인의 권한 범위·실물·멱등 경계 시험."""
import copy, hashlib, importlib.util, sys, unittest
from pathlib import Path
from datetime import datetime,timedelta,timezone
ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT/'apps/main/api/messages'))
import _message_hwpx as api
spec=importlib.util.spec_from_file_location('basic_fixture',ROOT/'tests/test_workhub_hwpx_basic_server.py')
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
USER,MEMBER,FILE,OBJECT,SCHOOL=fixture.USER,fixture.MEMBER,fixture.FILE,fixture.OBJECT,fixture.SCHOOL
RAW=fixture.RAW

def env(data):return dict(contractVersion=1,schoolId=SCHOOL,memberId=MEMBER,userId=USER,ok=True,data=data)
def status(accepted=True):return dict(fileId=FILE,state='ready' if accepted else 'rejected',storageObjectId=OBJECT,file=dict(id=FILE,name='문서.hwpx',bytes=len(RAW),sha256=hashlib.sha256(RAW).hexdigest(),profile='hwpx_basic_v1') if accepted else None)
def claim():return dict(fileId=FILE,state='checking',leaseToken='original-lease-token',leaseExpiresAt=(datetime.now(timezone.utc)+timedelta(seconds=90)).isoformat(),bucket=api.BUCKET,path=f'{SCHOOL}/{MEMBER}/{FILE}/original.hwpx',storageObjectId=OBJECT,name='문서.hwpx',claimedBytes=len(RAW),claimedSha256=hashlib.sha256(RAW).hexdigest(),maxFileBytes=30*1024*1024)
class Client:
 def __init__(self):self.data=claim();self.calls=[];self.raw=RAW;self.final=None;self.response=None;self.downloads=[]
 def user(self,token):return USER
 def rpc(self,name,args):
  self.calls.append((name,copy.deepcopy(args)))
  if name.endswith('_claim'):return self.response or env(copy.deepcopy(self.data))
  return self.final or env(status(args['p_result']['accepted']))
 def download(self,bucket,path,maximum):self.downloads.append((bucket,path));return self.raw
class Tests(unittest.TestCase):
 def call(self,c):return api.check_file(fixture.PAYLOAD,fixture.TOKEN,c)
 def error(self,c,code):
  with self.assertRaises(api.basic.CheckError) as caught:self.call(c)
  self.assertEqual(caught.exception.code,code)
 def test_01_real_content(self):
  c=Client();r=self.call(c);self.assertEqual(r['data']['file']['sha256'],hashlib.sha256(RAW).hexdigest());self.assertEqual([x[0] for x in c.calls],list(api.NAMES));self.assertEqual(c.calls[-1][1]['p_actor_user_id'],USER);self.assertNotIn('leaseToken',str(r));self.assertNotIn('path',str(r))
 def test_02_collection_bucket_rejected(self):
  c=Client();c.data['bucket']='workhub-collection-files';self.error(c,'INVALID_RESPONSE');self.assertEqual(c.downloads,[])
 def test_03_foreign_member_path_rejected(self):
  c=Client();c.data['path']=f'{SCHOOL}/other/{FILE}/original.hwpx';self.error(c,'INVALID_RESPONSE')
 def test_04_foreign_envelope(self):
  c=Client();c.response=env(c.data);c.response['userId']='another';self.error(c,'INVALID_RESPONSE')
 def test_05_short_read_is_retryable(self):
  c=Client();c.raw=RAW[:-1];self.error(c,'RESULT_UNKNOWN');self.assertEqual(len(c.calls),1)
 def test_06_hash_rejection(self):
  c=Client();c.data['claimedSha256']='0'*64;r=self.call(c);self.assertEqual(r['data']['state'],'rejected');self.assertEqual(c.calls[-1][1]['p_result']['reasonCode'],'FILE_HASH_MISMATCH')
 def test_07_finish_object_changed(self):
  c=Client();c.final=env(status());c.final['data']['storageObjectId']=USER;self.error(c,'INVALID_RESPONSE')
 def test_08_cached_result_no_download(self):
  c=Client();c.data=status();self.assertEqual(self.call(c)['data'],status());self.assertFalse(c.downloads);self.assertEqual(len(c.calls),1)
 def test_09_busy_no_recheck(self):
  c=Client();c.data['leaseToken']=None;self.assertEqual(self.call(c)['data']['state'],'pending_basic');self.assertFalse(c.downloads)
 def test_10_expired_lease(self):
  c=Client();c.data['leaseExpiresAt']='2020-01-01T00:00:00Z';self.error(c,'INVALID_RESPONSE')
 def test_11_claim_business_error(self):
  c=Client();c.response={**env({}),'ok':False,'error':{'code':'NOT_READY'}};del c.response['data'];self.error(c,'NOT_READY')
 def test_12_cached_missing_object(self):
  c=Client();c.data=status();c.data['storageObjectId']=None;self.error(c,'INVALID_RESPONSE')
 def test_13_guarded_input(self):
  with self.assertRaises(api.basic.CheckError):api.check_file({**fixture.PAYLOAD,'actorUserId':USER},fixture.TOKEN,Client())
 def test_14_rpc_allowlist(self):
  c=api.MessageClient(fixture.ENV)
  with self.assertRaises(api.basic.CheckError):c.rpc('workhub_file_basic_claim',{})
 def test_15_size_limit(self):
  c=Client();c.data['maxFileBytes']=1;self.call(c);self.assertEqual(c.calls[-1][1]['p_result']['reasonCode'],'FILE_SIZE_LIMIT');self.assertFalse(c.downloads)
 def test_16_invalid_structure(self):
  c=Client();c.raw=b'x'*len(RAW);c.data['claimedSha256']=hashlib.sha256(c.raw).hexdigest();self.call(c);self.assertEqual(c.calls[-1][1]['p_result']['reasonCode'],'FILE_SIGNATURE_MISMATCH')
 def check_new(self,ext,raw,ok):
  c=Client()
  c.raw=raw
  data=c.data
  data.update(name='교무회의.'+ext.upper(),path=data['path'].replace('.hwpx','.'+ext),claimedBytes=len(raw),claimedSha256=hashlib.sha256(raw).hexdigest())
  c.final=env(status(ok))
  if ok:
   c.final['data']['file'].update(name=data['name'],bytes=len(raw),sha256=data['claimedSha256'],profile=api.FORMATS[ext])
  response=self.call(c)
  result=c.calls[-1][1]['p_result']
  self.assertEqual(result['accepted'],ok)
  self.assertEqual(result['profile'],api.FORMATS[ext])
  self.assertEqual(response['data']['state'],'ready' if ok else 'rejected')
  self.assertEqual(len(c.downloads),1)
 def test_17_xlsx(self):
  import test_workhub_xlsx_structure_server as xl
  self.check_new('xlsx',xl.package(),True)
  self.check_new('xlsx',RAW,False)
 def test_18_pdf(self):
  from helpers.pdf_fixture import modern_pdf
  self.check_new('pdf',modern_pdf(),True)
  self.check_new('pdf',b'%PDF-1.4\nnot a document\n%%EOF',False)
 def test_19_photos(self):
  import io
  from PIL import Image
  for ext in ['png','jpg','jpeg']:
   buf=io.BytesIO()
   Image.new('RGB',(12,8),'white').save(buf,'PNG' if ext=='png' else 'JPEG')
   self.check_new(ext,buf.getvalue(),True)
   self.check_new(ext,buf.getvalue()[:-4],False)
 def test_20_path_and_profile(self):
  c=Client();c.data['name']='자료.pdf';self.error(c,'INVALID_RESPONSE');self.assertFalse(c.downloads)
  c=Client();c.data=status();c.data['file']['name']='자료.pdf';self.error(c,'INVALID_RESPONSE')
  c=Client();c.data['name']='자료.exe';c.data['path']=c.data['path'].replace('.hwpx','.exe');self.error(c,'INVALID_RESPONSE')
 def test_21_unavailable_inspector_never_finishes(self):
  from unittest.mock import patch
  import subprocess
  c=Client()
  c.data['name']='자료.pdf'
  c.data['path']=c.data['path'].replace('.hwpx','.pdf')
  for failure in [OSError(),subprocess.TimeoutExpired('검사',20)]:
   with patch('subprocess.run',side_effect=failure) as child:
    self.error(c,'RESULT_UNKNOWN')
    self.assertFalse(any('KEY' in key or 'TOKEN' in key for key in child.call_args.kwargs['env']))
  self.assertTrue(all(name.endswith('_claim') for name,_ in c.calls))
 def test_22_korean_and_office(self):
  from helpers.hwp_fixture import make_hwp,cfb
  import struct
  self.check_new('hwp',make_hwp(),True)
  self.check_new('doc',make_hwp(),False)
  for ext,folder,family,root,child in [('docx','word','wordprocessingml','document','<m:body/>'),('pptx','ppt','presentationml','presentation','')]:
   from _inspection.inspection import CT, REL, OFFICE_RELS, MAIN_TYPES
   main=folder+'/'+root+'.xml'
   parts={'[Content_Types].xml':f'<Types xmlns="{CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/{main}" ContentType="{MAIN_TYPES[ext]}"/></Types>',
          '_rels/.rels':f'<Relationships xmlns="{REL}"><Relationship Id="rId1" Type="{OFFICE_RELS[0]}officeDocument" Target="{main}"/></Relationships>',
          main:f'<m:{root} xmlns:m="http://schemas.openxmlformats.org/{family}/2006/main">{child}</m:{root}>'}
   self.check_new(ext,self.bundle(parts),True)
   self.check_new(ext,self.bundle({**parts,folder+'/vbaProject.bin':b'blocked'}),False)
  work=b'\x09\x08\x10\x00\x00\x06\x05\x00'+bytes(12)+b'\x85\x00\x08\x00'+bytes(8)+b'\x0a\x00\x00\x00'
  for ext,streams in [('doc',{'WordDocument':b'\xec\xa5'+bytes(30),'0Table':b'table'}),
                      ('xls',{'Workbook':work}),
                      ('ppt',{'Current User':bytes(2)+b'\xf6\x0f'+bytes(8)+b'\x5f\xc0\x91\xe3'+bytes(4),
                              'PowerPoint Document':struct.pack('<HHI',15,1000,0)})]:
   self.check_new(ext,cfb(streams),True)
   self.check_new(ext,cfb({**streams,'Macros/VBA':b'blocked'}),False)
 def bundle(self,items):
  from io import BytesIO
  from zipfile import ZipFile
  out=BytesIO()
  with ZipFile(out,'w') as z:
   for name,raw in items.items():z.writestr(name,raw)
  return out.getvalue()
 def test_23_text_and_tables(self):
  for ext,data in [('txt','한글 안내'.encode('cp949')),('csv','가,나\r\n1,-2'.encode()),('tsv',b'a\tb'),('rtf',br'{\rtf1 note}')]:
   self.check_new(ext,data,True)
  for ext,data in [('txt',b'MZ123'),('txt',b'<html>'),('csv',b'a,"=formula"'),('rtf',br'{\rtf1\object bad}')]:
   self.check_new(ext,data,False)
 def test_24_archive_content(self):
  self.check_new('zip',self.bundle({'교무/일정.txt':b'hello','교무/계획.csv':b'a,b'}),True)
  for name,data in [('가.exe',b'bad'),('../밖.txt',b'hello'),('a.zip',self.bundle({'b.txt':b'a'})),
                    ('가.js.txt',b'a'),('a.txt',b'MZ123'),('a.docx',b'PK\x03\x04')]:
   self.check_new('zip',self.bundle({name:data}),False)
  self.check_new('zip',self.bundle({str(n)+'.txt':b'a' for n in range(41)}),False)
 def test_25_media(self):
  from PIL import Image
  import io,struct
  for ext in ['gif','webp','bmp']:
   buf=io.BytesIO()
   Image.new('RGB',(12,8),'white').save(buf,ext.upper())
   self.check_new(ext,buf.getvalue(),True)
  def riff(k,v):return k+struct.pack('<I',len(v))+v
  def box(k,v):return struct.pack('>I',len(v)+8)+k+v
  for ext,code in [('m4a',b'soun'),('mp4',b'vide'),('mov',b'vide')]:
   track=box(b'trak',box(b'mdia',box(b'hdlr',bytes(8)+code)))
   self.check_new(ext,box(b'ftyp',b'isom'+bytes(4))+box(b'moov',track)+box(b'mdat',b'media'),True)
  self.check_new('heic',box(b'ftyp',b'heic'+bytes(4))+box(b'meta',bytes(4)+b''.join(box(k,b'field') for k in
                   (b'hdlr',b'pitm',b'iloc',b'iinf',b'iprp')))+box(b'mdat',b'image'),True)
  self.check_new('wav',riff(b'RIFF',b'WAVE'+riff(b'fmt ',struct.pack('<HHIIHH',1,1,8000,16000,2,16))+riff(b'data',bytes(20))),True)
  self.check_new('avi',riff(b'RIFF',b'AVI '+riff(b'LIST',b'hdrl'+riff(b'avih',bytes(56)))+riff(b'LIST',b'movi'+bytes(20))),True)
  self.check_new('mp3',(b'\xff\xfb\x90\x00'+bytes(413))*2,True)
  for ext in ('mp3','mp4','wav','heic','gif'):
   self.check_new(ext,b'not media',False)
 def test_26_api_runtime_dependencies(self):
  # CI는 워커도 설치한다. 워커에만 있는 패키지로 배포 누락을 가리지 않는다.
  import json
  from importlib.metadata import version
  app=ROOT/'apps/main'
  def pins(path):
   return {s.split('==')[0].lower():s.split('==')[1] for s in path.read_text(encoding='utf8').splitlines()
           if not s.startswith('#') and '==' in s}
  worker=pins(ROOT/'workers/requirements.txt')
  runtime=pins(app/'requirements.txt')
  for name in ('pypdf','pillow','olefile'):
   with self.subTest(package=name):
    self.assertEqual(runtime[name],worker[name])
    self.assertEqual(version(name),runtime[name])
  rules=json.loads((app/'vercel.json').read_text(encoding='utf8'))['functions']['api/messages/check-hwpx.py']
  for path in ('api/messages/**','api/collections/**'):self.assertIn(path,rules['includeFiles'])
 def test_27_bundle_paths_and_secrets(self):
  import os,subprocess
  from unittest.mock import patch
  from importlib.util import find_spec
  import test_workhub_xlsx_structure_server as xl
  from helpers.pdf_fixture import modern_pdf
  roots={str(Path(find_spec(name).origin).resolve().parent.parent) for name in ('lxml','pypdf','PIL','olefile')}
  with patch.dict(os.environ,{'PYTHONPATH':'unrelated-folder','SERVICE_ROLE_KEY':'synthetic','AUTH_TOKEN':'synthetic'}):
   with patch('subprocess.run',wraps=subprocess.run) as run:
    self.check_new('pdf',modern_pdf(),True)
    self.check_new('xlsx',xl.package(),True)
    self.assertEqual(len(run.call_args_list),2)
    for invocation in run.call_args_list:
     env=invocation.kwargs['env']
     self.assertEqual(set(env['PYTHONPATH'].split(os.pathsep)),roots)
     self.assertFalse({'AUTH_TOKEN','SERVICE_ROLE_KEY'} & env.keys())
 def test_28_incorrect_xlsx_result_is_not_approval(self):
  from unittest.mock import patch
  import subprocess
  with patch('subprocess.run',return_value=subprocess.CompletedProcess([],0,stdout=b'{"status":"passed"}')):
   with self.assertRaises(api.basic.CheckError) as caught:api.inspect_file(b'not a workbook','xlsx')
   self.assertEqual(caught.exception.code,'RESULT_UNKNOWN')
if __name__=='__main__':
 result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
 if result.wasSuccessful():
  for n in range(result.testsRun):print('  ✓ 메시지 첨부 서버',n+1)
 sys.exit(not result.wasSuccessful())
