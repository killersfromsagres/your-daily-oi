"""Index all episodes and continuous live variants without account URLs."""
import re,sys,json,gzip,base64,hashlib,unicodedata,collections
from pathlib import Path
from urllib.parse import urlsplit
ROOT=Path('src/data/owned-extra')
def norm(s):
    return re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower()).strip()
def safe(s,n=240):
    s=re.sub(r'[\x00-\x1f\x7f]',' ',s).strip()[:n]
    if re.search(r'https?://',s,re.I):raise ValueError('URL in metadata')
    return s
def blob(data):
    return base64.b64encode(gzip.compress(json.dumps(data,ensure_ascii=False,separators=(',',':')).encode(),mtime=0)).decode()
def save(name,data):
    chunks=blob(data)
    paths=[]
    for i in range(0,len(chunks),60000):
        path=ROOT/f'{name}-{i//60000:03d}.json';path.write_text(json.dumps(chunks[i:i+60000])+'\n')
        paths.append(path)
    return paths
def main():
    series={};episodes=collections.defaultdict(list);marks=collections.defaultdict(collections.Counter)
    live={};credentials=set();raw_series=collections.Counter();raw_live=collections.Counter();s_count=l_count=0
    with open(sys.argv[1],encoding='utf-8-sig',errors='replace') as file:
      for raw in file:
        if raw.startswith('#EXTINF:'):meta=raw;continue
        if not raw.startswith(('http://','https://')):continue
        u=urlsplit(raw.strip());p=u.path.split('/')
        if u.hostname!='teleflixhd.club':raise ValueError('Unexpected host')
        a=dict(re.findall(r'([\w-]+)="([^"]*)"',meta))
        group=safe(a.get('group-title',''),100);title=safe(meta.rsplit('",',1)[-1],300)
        artu=urlsplit(a.get('tvg-logo',''))
        artm=re.fullmatch(r'/t/p/(?:original|w\d+)/([A-Za-z0-9_-]{5,100}\.(?:jpg|jpeg|png|webp))',artu.path,re.I)
        art=artm[1] if artu.hostname=='image.tmdb.org' and artm else ''
        if len(p)==5 and p[1]=='series':
            credentials.update(p[2:4]);filename=p[4]
            if not re.fullmatch(r'\d{1,12}\.(?:mp4|mkv|avi)',filename):raise ValueError('Bad episode ID')
            m=re.search(r'\s+S(\d+)\s*E(\d+)\b',title,re.I)
            if not m:raise ValueError('Missing episode number')
            season,ep=map(int,m.groups())
            leg='Legendadas' in group or bool(re.search(r'\[(?:L|LEG)\]',title,re.I))
            clean=safe(re.sub(r'\s*\[(?:L|LEG|DV|HDR|HDR10\+?|4K|1080P|720P)\]','',title[:m.start()],flags=re.I))
            if not clean:raise ValueError('Missing series title')
            # Episode art varies per episode; identity is full title with release year where known.
            key='owned-series-'+hashlib.sha256(norm(clean).encode()).hexdigest()[:20]
            label=safe(group.removeprefix('Series | '),80)
            row=series.setdefault(key,[key,clean,'',[],0])
            if label not in row[3]:row[3].append(label)
            if label in ('Crunchyroll','Funimation Now'):row[4]=1
            if art:marks[key][art]+=1
            episodes[key].append([season,ep,filename,1 if leg else 0])
            raw_series[filename]+=1;s_count+=1
        elif len(p)==4 and re.fullmatch(r'\d{1,12}\.ts',p[3]):
            credentials.update(p[1:3]);filename=p[3]
            quality=next((q for q in ('4K','FHD','1080P','HD','720P','SD') if re.search(r'\b'+q+r'\b',title,re.I)),'')
            # Remove only trailing encoding/quality labels, retain region, numbered channel and language.
            name=re.sub(r'\s*(?:\[(?:H26[45]|HEVC|AVC)\]|\((?:H26[45]|HEVC|AVC)\)|\b(?:4K|FHD|1080P|HD|720P|SD|H26[45]|HEVC)\b)\s*$','',title,flags=re.I).strip()
            while name:
                trimmed=re.sub(r'\s*(?:\[(?:H26[45]|HEVC|AVC)\]|\((?:H26[45]|HEVC|AVC)\)|\b(?:4K|FHD|1080P|HD|720P|SD|H26[45]|HEVC)\b)\s*$','',name,flags=re.I).strip()
                if trimmed==name:break
                name=trimmed
            name=name or title
            label=group.removeprefix('Canais | ')
            label={'Abertos':'TV Aberta','Infantis':'Infantil','Documentários':'Documentários'}.get(label,label)
            key='owned-live-'+hashlib.sha256((norm(name)+'|'+norm(label)).encode()).hexdigest()[:20]
            row=live.setdefault(key,[key,name,label,art,[]]);row[4].append([filename,quality.upper(),'H265' if re.search(r'H265|HEVC',title,re.I) else ''])
            raw_live[filename]+=1;l_count+=1
    for key,row in series.items():
        if marks[key]:row[2]=marks[key].most_common(1)[0][0]
    metadata=list(series.values());channels=list(live.values())
    ROOT.mkdir(parents=True,exist_ok=True)
    for p in ROOT.glob('*.json'):p.unlink()
    def check(data):
      payload=json.dumps(data,ensure_ascii=False)
      for token in credentials:
        if len(token)>=8 and token in payload:raise ValueError('Credential detected')
    check(metadata);check(channels)
    meta=save('series',metadata);tv=save('live',channels)
    buckets=collections.defaultdict(dict)
    for key,eps in episodes.items():buckets[int(key[len('owned-series-'):len('owned-series-')+2],16)%32][key]=eps
    loader=Path('src/server/owned-extra-data.ts')
    lines=['/* Generated metadata-only imports; episode shards loaded on demand. */']
    def fn(name,parts):
        return 'async function '+name+'(){return (await Promise.all(['+','.join(f'import("../data/owned-extra/{p.name}").then(m=>m.default)' for p in parts)+'])).join("");}'
    lines += ['export '+fn('seriesMetadata',meta),'export '+fn('liveMetadata',tv),'export async function episodeShard(n:number):Promise<string>{switch(n){']
    for bucket in range(32):
        part=buckets[bucket];check(part);paths=save(f'eps-{bucket:02d}',part)
        lines.append('case '+str(bucket)+':return (await Promise.all(['+','.join(f'import("../data/owned-extra/{p.name}").then(m=>m.default)' for p in paths)+'])).join("");')
    lines+=['default:throw new Error("Índice inválido");}}']
    loader.write_text('\n'.join(lines)+'\n')
    assert sum(len(v) for v in episodes.values())==s_count
    assert sum(len(r[4]) for r in channels)==l_count
    print(f'Episodes {s_count}, distinct IDs {len(raw_series)}, series editions {len(series)}, live entries {l_count}, channels after grouping {len(live)}, distinct live IDs {len(raw_live)}. Chunks {len(list(ROOT.glob("*.json")))}, bytes {sum(p.stat().st_size for p in ROOT.glob("*.json"))}')
if __name__=='__main__':main()
