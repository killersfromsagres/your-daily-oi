"""Generate a metadata-only VOD index. Never commit the input M3U."""
import sys, re, json, gzip, base64, hashlib, unicodedata
from pathlib import Path
from urllib.parse import urlsplit
GROUPS = {"nacional":"Nacionais","Acao":"Ação","Comedia":"Comédia","Animacao":"Animação","Ficcao":"Ficção científica","Familia":"Família","Lancamentos":"Lançamentos","Dublagem Nao Oficial":"Dublagem não oficial"}
def norm(s):
    return re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower()).strip()
def clean(s):
    return re.sub(r'[\x00-\x1f\x7f]',' ',s).strip()[:240]
def main():
    items = {}; meta = ''; credentials=set(); total=0; excluded=0
    with open(sys.argv[1], encoding='utf-8-sig', errors='replace') as file:
      for line in file:
        if line.startswith('#EXTINF:'):
            meta=line
            continue
        if not line.startswith(('http://','https://')): continue
        url=urlsplit(line.strip())
        parts=url.path.split('/')
        if len(parts)!=5 or parts[1]!='movie': continue
        if url.hostname!='teleflixhd.club': raise ValueError('Unexpected provider')
        credentials.update(parts[2:4])
        file_id=parts[4]
        if not re.fullmatch(r'\d{1,12}\.(mp4|mkv|avi)',file_id): raise ValueError('Invalid movie filename')
        attrs=dict(re.findall(r'([\w-]+)="([^"]*)"',meta))
        group=attrs.get('group-title','')
        if not (group.startswith('Filmes | ') or group in {'Documentarios','Stand Up Comedy','nacional','Esportes','Reels Shorts','Shows'}):
            excluded+=1; continue
        title=clean(attrs.get('tvg-name') or meta.rsplit('",',1)[-1])
        if not title or re.search(r'https?://',title,re.I): raise ValueError('Unsafe title')
        raw_title=title
        leg='Legendados' in group or bool(re.search(r'\[(?:L|LEG)\]',title,re.I))
        q='4K' if re.search(r'\b(?:4K|2160p)\b',title,re.I) or group.endswith(' | 4K') else '1080p' if re.search(r'\b1080p\b',title,re.I) else ''
        unsafe=bool(re.search(r'\b(?:HDCAM|CAMRIP|HDTS|TELESYNC)\b',title,re.I) or group.endswith(' | Cinema'))
        title=re.sub(r'\s*\[(?:L|LEG|DV|HDR|HDR10\+?|DOLBY VISION|4K|1080P|720P)\]','',title,flags=re.I)
        title=re.sub(r'\s+(?:4K|2160P|1080P|720P)\s*$','',title,flags=re.I).strip() or raw_title
        poster=urlsplit(attrs.get('tvg-logo',''))
        # TMDB public image path only, never provider-hosted or signed artwork.
        match=re.fullmatch(r'/t/p/(?:original|w\d+)/([A-Za-z0-9_-]{5,100}\.(?:jpg|jpeg|png|webp))',poster.path,re.I)
        art=match[1] if poster.hostname=='image.tmdb.org' and match else ''
        # Different posters can represent remakes. Never merge solely by title.
        identity=norm(title)+'|'+(art or hashlib.sha256((poster.hostname or '').encode()+poster.path.encode()).hexdigest()[:16])
        key='owned-'+hashlib.sha256(identity.encode()).hexdigest()[:20]
        row=items.setdefault(key,[key,title,art,[],[]])
        label=group.removeprefix('Filmes | ')
        label=GROUPS.get(label,label)
        if label=='Documentarios': label='Documentário'
        if label not in {'Legendados','4K','Cinema','Dublagem não oficial'} and label not in row[3]: row[3].append(label)
        source=[file_id,'leg' if leg else 'dub',q,'cinema' if unsafe else '']
        if source not in row[4]: row[4].append(source)
        total+=1
    payload=json.dumps(list(items.values()),ensure_ascii=False,separators=(',',':')).encode()
    # Verify the original account strings are not present in the generated catalog.
    for token in credentials:
        if len(token)>=8 and token.encode() in payload: raise ValueError('Account credential found in metadata')
    enc=base64.b64encode(gzip.compress(payload,mtime=0)).decode()
    out=Path('src/data/owned-vod')
    out.mkdir(parents=True,exist_ok=True)
    for old in out.glob('part-*.json'): old.unlink()
    # Independent text chunks keep Git object and worker import sizes modest.
    for i in range(0,len(enc),60000):
        (out/f'part-{i//60000:03d}.json').write_text(json.dumps(enc[i:i+60000])+'\n')
    print(f'Imported {total} movie/special rows; {len(items)} distinct editions; excluded {excluded} non-movie VOD entries; {len(enc)} bytes compressed/base64.')
if __name__=='__main__': main()
