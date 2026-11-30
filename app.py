import io, json, os, re, sqlite3, threading, urllib.request, urllib.error, uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from contextlib import closing
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import cloud_providers
import rubrics
import review_chat

ROOT = Path(__file__).resolve().parent
DB = ROOT / 'history.sqlite3'
MAX_BODY = 1024 * 1024
MAX_AUDIO = 10 * 1024 * 1024
_whisper_model = None
_whisper_lock = threading.Lock()
PUBLISHED = {'official_question', 'official_sample', 'adapted_sample'}

def load(name):
    with (ROOT / 'data' / (name + '.json')).open(encoding='utf-8') as f: return json.load(f)

def db():
    con = sqlite3.connect(DB, timeout=10)
    con.execute('PRAGMA secure_delete=ON')
    con.execute('CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, preset_id TEXT NOT NULL, prompt_id TEXT NOT NULL, report TEXT NOT NULL)')
    return con

def available():
    import importlib.util
    transcription = bool(os.getenv('WHISPER_MODEL')) and importlib.util.find_spec('faster_whisper') is not None
    feedback = bool(os.getenv('OLLAMA_MODEL'))
    deepgram = cloud_providers.enabled(cloud_providers.DEEPGRAM_KEY)
    opencode = cloud_providers.enabled(cloud_providers.OPENCODE_KEY)
    return {
        'transcription': transcription or deepgram,
        'ai_feedback': feedback or opencode,
        'transcription_provider': 'deepgram' if deepgram else 'local' if transcription else None,
        'feedback_provider': 'opencode_go' if opencode else 'local' if feedback else None,
        'voice_debrief': deepgram,
        'argon_chat': opencode,
    }

def count(text):
    """Count whitespace-separated tokens, matching the browser limit."""
    return len(re.findall(r"\S+", text))

def metrics(response):
    """Return descriptive measures; timing-dependent fields are estimates."""
    text = response['text']
    words = response.get('words')
    result = {'word_count': count(text)}
    elapsed = response['elapsed_seconds']
    if not words:
        return result

    duration = words[-1]['end'] - words[0]['start']
    if duration > 0:
        result['wpm'] = round(count(text) * 60 / duration)
    fillers = [
        {'word': word['word'], 'start': word['start']}
        for word in words
        if word['word'].strip(' .,!?').lower() in {'um', 'uh', 'erm'}
    ]
    result.update(
        filler_count=len(fillers),
        fillers=fillers,
        pauses=sum(1 for a, b in zip(words, words[1:]) if b['start'] - a['end'] >= 2),
        opening_latency_seconds=round(words[0]['start'], 1),
    )
    if response['ended_by'] == 'timer' and elapsed:
        result['near_cutoff'] = words[-1]['end'] >= max(0, elapsed - 3)
    return result

def find_content(preset_id, prompt_id):
    preset = next((x for x in load('presets') if x['id'] == preset_id), None)
    prompt = next((x for x in load('prompts') if x['id'] == prompt_id and preset_id in x['preset_ids']), None)
    if not preset or not prompt: raise ValueError('Unknown preset or prompt for this format.')
    return preset, prompt

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def require_local_model(model):
    """Reject remote models and incomplete metadata before requesting feedback."""
    request = urllib.request.Request(
        'http://127.0.0.1:11434/api/show',
        data=json.dumps({'model': model}).encode(),
        headers={'Content-Type': 'application/json'},
    )
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(request, timeout=10) as response:
            metadata = json.loads(response.read(1024 * 1024))
        if not isinstance(metadata, dict) or metadata.get('remote_host') or metadata.get('remote_model'):
            raise ValueError('Remote model')
        # Local model metadata includes a model definition and details object.
        if not isinstance(metadata.get('modelfile'), str) or not metadata['modelfile'].strip():
            raise ValueError('Missing local model definition')
        if not isinstance(metadata.get('details'), dict) or not metadata['details'].get('format'):
            raise ValueError('Missing local model details')
    except Exception as exc:
        raise RuntimeError('Could not verify this Ollama model is local. Check its configuration or use self-review.') from exc

def review_feedback(preset, prompt, responses, provider):
    messages, checks = rubrics.build_review(preset, prompt, responses)
    if not any(response['text'].strip() for response in responses):
        generated = {'checks': []}
    else:
        generated = cloud_providers.feedback(messages) if provider == 'opencode_go' else local_feedback(messages)
    return rubrics.verify_review(generated, checks, responses)

def local_feedback(messages):
    model = os.getenv('OLLAMA_MODEL')
    if not model: raise RuntimeError('Local AI feedback is not configured.')
    if 'cloud' in model.lower(): raise RuntimeError('Cloud models are not supported by the local Ollama adapter.')
    require_local_model(model)
    payload = json.dumps({'model': model, 'messages': messages, 'stream': False, 'format': 'json', 'options': {'temperature': 0}}).encode()
    try:
        req = urllib.request.Request('http://127.0.0.1:11434/api/chat', data=payload, headers={'Content-Type':'application/json'})
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect()).open(req, timeout=90) as res:
            body = json.loads(res.read(1024 * 1024))
        return json.loads(body['message']['content'])
    except Exception as exc:
        raise RuntimeError('Local AI feedback failed. Retry or use self-review.') from exc

def make_report(data):
    if not isinstance(data, dict): raise ValueError('Expected a JSON object.')
    preset, prompt = find_content(data.get('preset_id'), data.get('prompt_id'))
    responses = data.get('responses')
    if not isinstance(responses, list) or len(responses) != len(prompt['questions']): raise ValueError('Provide one response for each question.')
    clean=[]
    for r in responses:
        if not isinstance(r, dict) or not isinstance(r.get('text'), str) or len(r['text']) > 50000: raise ValueError('Invalid response text.')
        elapsed = r.get('elapsed_seconds'); ended = r.get('ended_by')
        if isinstance(elapsed, bool) or not isinstance(elapsed, (int,float)) or not 0 <= elapsed <= 86400 or ended not in ('timer','user','untimed'): raise ValueError('Invalid timing information.')
        if ended == 'untimed' and elapsed != 0: raise ValueError('Untimed responses must have zero elapsed seconds.')
        item = {'text':r['text'], 'elapsed_seconds':elapsed, 'ended_by':ended}
        if preset['modality'] == 'video' and 'words' in r:
            words=r['words']
            if not isinstance(words,list) or len(words)>10000: raise ValueError('Invalid word timings.')
            cleaned=[]; previous=0
            for w in words:
                if not isinstance(w,dict) or not isinstance(w.get('word'),str) or len(w['word'])>200: raise ValueError('Invalid word timings.')
                start,end=w.get('start'),w.get('end')
                if any(isinstance(n,bool) or not isinstance(n,(int,float)) for n in (start,end)) or not 0 <= start <= end <= 86400 or start < previous: raise ValueError('Invalid word timings.')
                cleaned.append({'word':w['word'],'start':start,'end':end}); previous=start
            item['words']=cleaned
        item['metrics']=metrics(item); clean.append(item)
    total=sum(x['metrics']['word_count'] for x in clean)
    if preset.get('word_limit') and total > preset['word_limit']: raise ValueError('Response exceeds the word limit.')
    ai=data.get('ai_feedback',False)
    if not isinstance(ai,bool): raise ValueError('Invalid feedback option.')
    provider = available()['feedback_provider'] if ai else None
    if ai and provider is None:
        raise RuntimeError('AI feedback is not configured. Use self-review or restart with an AI provider.')
    if provider:
        criteria = review_feedback(preset, prompt, clean, provider)
    else:
        _, checks = rubrics.build_review(preset, prompt, clean)
        criteria = rubrics.verify_review({'checks': []}, checks, clean, self_review=True)
    gaps = sorted(
        (item for item in criteria if item.get('level', 4) < 3),
        key=lambda item: (item['axis'] != 'coverage', item['level'], item['axis'] != 'program'),
    )
    steps = list(dict.fromkeys(
        (f"Question {item['question_number']}. " if len(clean) > 1 else '')
        + item.get('next_step', item['guidance'])
        for item in gaps
    ))
    if total == 0: steps.append('Try answering the prompt aloud or in writing, then review your response against the criteria.')
    elif any(not r['text'].strip() for r in clean): steps.append('Practice answering each part of the prompt.')
    if any(r['metrics'].get('near_cutoff') for r in clean): steps.append('Replay the ending and check whether your final thought is complete.')
    report={'id':str(uuid.uuid4()),'created_at':datetime.now(timezone.utc).isoformat(),'preset_id':preset['id'],'prompt_id':prompt['id'],'preset_label':preset['label'],'prompt':prompt,'responses':clean,'word_count':total,'criteria':criteria,'next_steps':steps[:2], 'feedback_mode':'local_ai' if ai else 'self_review'}
    report['modality'] = preset['modality']
    if provider:
        report['feedback_mode'] = 'opencode_go_ai' if provider == 'opencode_go' else 'local_ai'
        report['feedback_note'] = 'This review scores the specific question. School guidance informs how relevant evidence is interpreted.'
        score = rubrics.practice_score(criteria, len(clean))
        if score is not None:
            report['practice_score'] = score
            program_strengths = [item for item in criteria if item['axis'] == 'program' and item['level'] >= 3]
            strength = max(program_strengths, key=lambda item: item['level'], default=None)
            parts = [f"Your interview practice score is {score['percent']} percent. {score['band']}."]
            if strength:
                parts.append(strength['feedback'])
            if report['next_steps']:
                parts.append('For your next attempt. ' + ' '.join(report['next_steps']))
            else:
                parts.append('Try a fresh question and aim for the same level of specificity under the timer.')
            report['debrief'] = ' '.join(parts)
        else:
            report['feedback_note'] = 'Some judgments could not be verified, so this attempt has no percentage. Use the available feedback or try another attempt.'
    with closing(db()) as con, con: con.execute('INSERT INTO attempts VALUES (?,?,?,?,?)',(report['id'],report['created_at'],preset['id'],prompt['id'],json.dumps(report,ensure_ascii=False)))
    return report


def load_report(attempt_id):
    with closing(db()) as con:
        row = con.execute('SELECT report FROM attempts WHERE id=?', (attempt_id,)).fetchone()
    return json.loads(row[0]) if row else None

class Handler(BaseHTTPRequestHandler):
    server_version='InterviewPractice/1.0'
    def setup(self):
        super().setup()
        self.connection.settimeout(15)
    def log_message(self, format, *args): pass
    def send_json(self, status, obj):
        payload=json.dumps(obj,ensure_ascii=False,allow_nan=False).encode('utf-8')
        self.send_response(status); self.send_header('Content-Type','application/json; charset=utf-8'); self.send_header('Content-Length',str(len(payload))); self.send_header('Cache-Control','no-store'); self.send_header('X-Content-Type-Options','nosniff'); self.end_headers(); self.wfile.write(payload)
    def valid_host(self): return self.headers.get('Host','').lower() in (f'127.0.0.1:{self.server.server_port}', f'localhost:{self.server.server_port}')
    def safe_mutation(self):
        host=self.headers.get('Host','').lower(); origin=self.headers.get('Origin')
        return self.valid_host() and (origin is None or origin.lower() == 'http://' + host) and self.headers.get('Sec-Fetch-Site','same-origin') in ('same-origin','none')
    def read_body(self, limit):
        if self.headers.get('Transfer-Encoding'): raise ValueError('Transfer encoding is unsupported.')
        try: size=int(self.headers.get('Content-Length','-1'))
        except ValueError: raise ValueError('Invalid content length.')
        if size < 0: raise ValueError('Content length required.')
        if size > limit: raise OverflowError('Request is too large.')
        return self.rfile.read(size)
    def do_GET(self):
        if not self.valid_host(): return self.send_json(403,{'error':'Invalid host.'})
        parsed=urlparse(self.path); path=parsed.path
        try:
            if path == '/api/presets': return self.send_json(200,load('presets'))
            if path == '/api/status': return self.send_json(200,available())
            if path == '/api/history':
                with closing(db()) as con, con: rows=con.execute('SELECT report FROM attempts ORDER BY created_at DESC LIMIT 200').fetchall()
                return self.send_json(200,[json.loads(x[0]) for x in rows])
            if path == '/api/prompt':
                q=parse_qs(parsed.query); pid=q.get('preset_id',[''])[0]; pool=q.get('pool',['mixed'])[0]
                if pool not in ('mixed','published','original') or not any(p['id']==pid for p in load('presets')): raise ValueError('Invalid preset or pool.')
                candidates = [
                    prompt for prompt in load('prompts')
                    if pid in prompt.get('draw_preset_ids', prompt['preset_ids'])
                    and (
                        pool == 'mixed'
                        or (pool == 'published' and prompt['provenance'] in PUBLISHED)
                        or (pool == 'original' and prompt['provenance'] == 'original')
                    )
                ]
                if not candidates: return self.send_json(404,{'error':'No prompts in this pool.'})
                with closing(db()) as con, con:
                    counts = dict(con.execute('SELECT prompt_id, COUNT(*) FROM attempts WHERE preset_id=? GROUP BY prompt_id', (pid,)))
                least_seen = min(counts.get(prompt['id'], 0) for prompt in candidates)
                remaining = [prompt for prompt in candidates if counts.get(prompt['id'], 0) == least_seen]
                import secrets
                return self.send_json(200, {**secrets.choice(remaining), 'recycled': least_seen > 0})
            if path.startswith('/api/'): return self.send_json(404,{'error':'Not found.'})
            static=(ROOT/'static').resolve(); relative='index.html' if path=='/' else path.removeprefix('/static/') if path.startswith('/static/') else path.lstrip('/')
            target=(static/relative).resolve()
            if static not in target.parents or not target.is_file(): return self.send_json(404,{'error':'Not found.'})
            import mimetypes
            mimetypes.add_type('font/woff2','.woff2'); content=target.read_bytes(); self.send_response(200); self.send_header('Content-Type',mimetypes.guess_type(target.name)[0] or 'application/octet-stream'); self.send_header('Content-Length',str(len(content))); self.send_header('X-Content-Type-Options','nosniff'); self.send_header('Content-Security-Policy',"default-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"); self.end_headers(); self.wfile.write(content)
        except ValueError as e: self.send_json(400,{'error':str(e)})
    def do_POST(self):
        if not self.safe_mutation(): return self.send_json(403,{'error':'Invalid origin or host.'})
        try:
            if re.fullmatch(r'/api/history/[0-9a-f-]{36}/chat', self.path):
                if not cloud_providers.enabled(cloud_providers.OPENCODE_KEY):
                    return self.send_json(503, {'error': 'Argon chat requires an OpenCode Go key.'})
                if self.headers.get_content_type() != 'application/json':
                    raise ValueError('Expected JSON.')
                raw = self.read_body(128 * 1024)
                try:
                    data = json.loads(raw)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    raise ValueError('Invalid chat JSON.') from None
                report = load_report(self.path.split('/')[3])
                if not report:
                    return self.send_json(404, {'error': 'This practice attempt was not found.'})
                return self.send_json(200, {'reply': review_chat.reply(report, data)})
            if re.fullmatch(r'/api/history/[0-9a-f-]{36}/debrief', self.path):
                if not cloud_providers.enabled(cloud_providers.DEEPGRAM_KEY):
                    return self.send_json(503, {'error': 'Deepgram voice is unavailable.'})
                report = load_report(self.path.split('/')[3])
                debrief = report.get('debrief') if report else None
                if not debrief:
                    return self.send_json(404, {'error': 'This attempt has no spoken debrief.'})
                audio = cloud_providers.speak(debrief)
                self.send_response(200)
                self.send_header('Content-Type', 'audio/mpeg')
                self.send_header('Content-Length', str(len(audio)))
                self.send_header('Cache-Control', 'no-store')
                self.send_header('X-Content-Type-Options', 'nosniff')
                self.end_headers()
                self.wfile.write(audio)
                return
            if self.path == '/api/attempts':
                if self.headers.get_content_type() != 'application/json': raise ValueError('Expected JSON.')
                raw=self.read_body(MAX_BODY)
                try: data=json.loads(raw, parse_constant=lambda _: (_ for _ in ()).throw(ValueError('Invalid number.')))
                except (json.JSONDecodeError, UnicodeDecodeError): raise ValueError('Invalid JSON.')
                return self.send_json(200,make_report(data))
            if self.path == '/api/transcribe':
                provider = available()['transcription_provider']
                if not provider: return self.send_json(503,{'error':'Transcription is not configured.'})
                content_type=self.headers.get_content_type()
                if not (content_type.startswith('audio/') or content_type.startswith('video/')): raise ValueError('Expected audio or video bytes.')
                raw=self.read_body(MAX_AUDIO)
                if not raw: raise ValueError('Audio is empty.')
                if provider == 'deepgram':
                    return self.send_json(200, cloud_providers.transcribe(raw, content_type))
                try:
                    from faster_whisper import WhisperModel
                    global _whisper_model
                    with _whisper_lock:
                        if _whisper_model is None:
                            _whisper_model = WhisperModel(
                                os.environ['WHISPER_MODEL'], device='cpu',
                                compute_type='int8', local_files_only=True,
                            )
                        segments, _ = _whisper_model.transcribe(io.BytesIO(raw), word_timestamps=True)
                        segments = list(segments)
                    text = ' '.join(segment.text.strip() for segment in segments).strip()
                    words = [
                        {'word': word.word, 'start': word.start, 'end': word.end}
                        for segment in segments for word in (segment.words or [])
                    ]
                    return self.send_json(200,{'text':text,'words':words})
                except Exception: return self.send_json(503,{'error':'Local transcription failed. Check the installed model or use a transcript.'})
            return self.send_json(404,{'error':'Not found.'})
        except OverflowError as e: self.send_json(413,{'error':str(e)})
        except ValueError as e: self.send_json(400,{'error':str(e)})
        except RuntimeError as e: self.send_json(503,{'error':str(e)})
    def do_DELETE(self):
        if not self.safe_mutation(): return self.send_json(403,{'error':'Invalid origin or host.'})
        if self.path == '/api/history':
            with closing(db()) as con, con: con.execute('DELETE FROM attempts')
        elif re.fullmatch(r'/api/history/[0-9a-f-]{36}',self.path):
            with closing(db()) as con, con: con.execute('DELETE FROM attempts WHERE id=?',(self.path.rsplit('/',1)[-1],))
        else: return self.send_json(404,{'error':'Not found.'})
        self.send_json(200,{'ok':True})

def main():
    import argparse
    import getpass
    import sys

    parser = argparse.ArgumentParser()
    parser.add_argument('--cloud-keys', action='store_true', help='Prompt for Deepgram and OpenCode Go keys')
    args = parser.parse_args()
    try:
        cloud_providers.load_keys(ROOT / '.env')
    except (OSError, UnicodeError):
        parser.error('Could not read the project .env file. Save it as UTF-8 and try again.')
    except ValueError as error:
        parser.error(str(error))
    if args.cloud_keys:
        for name, label in [(cloud_providers.DEEPGRAM_KEY, 'Deepgram'), (cloud_providers.OPENCODE_KEY, 'OpenCode Go')]:
            if cloud_providers.enabled(name):
                continue
            if not sys.stdin.isatty():
                parser.error('--cloud-keys requires an interactive terminal for missing keys')
            key = getpass.getpass(f'{label} API key (hidden, Enter to skip): ').strip()
            if key:
                if not key.isascii() or not all(33 <= ord(char) <= 126 for char in key):
                    parser.error(f'{label} API key contains invalid characters.')
                os.environ[name] = key
    port=int(os.getenv('PORT','8765'))
    server=ThreadingHTTPServer(('127.0.0.1',port),Handler)
    print(f'Interview Practice: http://127.0.0.1:{server.server_port}',flush=True)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally: server.server_close()
if __name__ == '__main__': main()
