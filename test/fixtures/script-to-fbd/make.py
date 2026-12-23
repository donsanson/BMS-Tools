"""Expected outputs of the desktop S2FB converter for the made-up scripts in in/ (no site data).

    python -B make.py <folder of the desktop converter>

For every file in in/ it runs the converter's own load_file + prep and its writers, the way the
desktop app does (PIDA option on; pid_*.xml also with it off), and writes to out/<input name>/:
    result.json        programs, form, mismatches or error
    <program>.aut      the diagram, Xenta 700 device line, WITHOUT the checksum line
                       (spec 21 ruling: the Menta editor adds it on File > Save)
    FBP_<program>.xml  the EBO import file (AutFile / MappingFile written out decoded, see below)
    <program>_report.txt
The report's source line is the file name (a browser has no path).
Fixed values so a run is repeatable: today's date is 2026-01-02, block GUIDs are numbered
00000000-0000-4000-8000-000000000001..., the random type name is udt.aaaa.bbbb.
"""
import base64, datetime, gzip, json, os, re, shutil, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(sys.argv[1]))
sys.dont_write_bytecode = True
import script2fbd as S  # noqa: E402


class FixedDate(datetime.date):
    @classmethod
    def today(cls): return cls(2026, 1, 2)


S.date = FixedDate
_n = [0]
def guid():
    _n[0] += 1
    return f'00000000-0000-4000-8000-{_n[0]:012d}'
S.new_guid = guid
S.b32 = lambda n: ('a' if n == 26 else 'b') * 4


def decoded_xml(xml):
    """the gzip+base64 file contents written out, so a difference shows as text"""
    def one(m):
        raw = gzip.decompress(base64.b64decode(m.group(2))).decode('utf-8')
        return f'{m.group(1)}<![CDATA[\n{raw}\n]]>'
    return re.sub(r'(<FileContents Size="\d+">)<!\[CDATA\[([A-Za-z0-9+/=]*)\]\]>', one, xml)


def run(path, pida):
    if pida: os.environ['S2FB_PIDA'] = '1'
    else: os.environ.pop('S2FB_PIDA', None)
    progs, lib = S.load_file(path)
    work = tempfile.mkdtemp(prefix='s2fb_fx_')
    out = []
    keys = set()
    name = os.path.basename(path) + ('' if pida else '.nopida')
    dst = os.path.join(HERE, 'out', name)
    shutil.rmtree(dst, ignore_errors=True); os.makedirs(dst)
    for info in progs:
        info['lib'] = lib
        info['source'] = os.path.basename(path)     # a browser has the file name only, never a path
        _n[0] = 0
        try:
            st = S.prep(info, work, keys)
        except S.ConvErr as ex:
            out.append({'name': info['name'], 'error': str(ex)}); continue
        P = st['P']
        r = {'name': info['name'], 'key': st['key'], 'form': P.mode, 'mismatches': [list(m) for m in st['mism']]}
        out.append(r)
        if st['mism']: continue
        safe = re.sub(r'[\\/:*?"<>|]', '_', info['name'])
        title = info['descr'] or info['name']
        aut = S.aut_text(P, st['blocks'], st['W'], st['H'], None, ',TAC Xenta 700,3.7,,0,1,0', title, '')
        xml = S.ebo_xml(info['name'], info['descr'], st['blocks'], aut)
        S.report(work, safe, st, 0)
        rep = open(os.path.join(work, f'{safe}_report.txt'), encoding='utf-8').read()
        rep = rep.replace('footer : 0 (computed by the Menta editor)',
                          'checksum: added by the Menta editor when you save the program (File > Save)')
        open(os.path.join(dst, f'{safe}.aut'), 'w', encoding='ascii', newline='').write(aut)
        open(os.path.join(dst, f'FBP_{safe}.xml'), 'w', encoding='utf-8', newline='\n').write(decoded_xml(xml))
        open(os.path.join(dst, f'{safe}_report.txt'), 'w', encoding='utf-8', newline='\n').write(rep)
    shutil.rmtree(work, ignore_errors=True)
    json.dump({'functions': sorted(lib), 'programs': out}, open(os.path.join(dst, 'result.json'), 'w'), indent=1)
    return out


if __name__ == '__main__':
    for f in sorted(os.listdir(os.path.join(HERE, 'in'))):
        p = os.path.join(HERE, 'in', f)
        for pida in ((True, False) if f.startswith('pid') else (True,)):
            res = run(p, pida)
            for r in res:
                print(f'{f:28} {"" if pida else "(no PIDA) "}{r["name"]:16} ' +
                      (r['error'][:90] if 'error' in r else f'{r["form"]:6} mism={len(r["mismatches"])}'))
