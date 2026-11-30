"""Optional Deepgram transcription and OpenCode Go review."""

import json
import os
import urllib.error
import urllib.request
import uuid


DEEPGRAM_KEY = 'DEEPGRAM_API_KEY'
OPENCODE_KEY = 'OPENCODE_GO_API_KEY'

REVIEW_SCHEMA = {
    'type': 'OBJECT',
    'required': ['checks'],
    'properties': {
        'checks': {
            'type': 'ARRAY',
            'items': {
                'type': 'OBJECT',
                'required': ['id', 'level', 'status', 'evidence', 'feedback', 'next_step', 'gap_ask'],
                'properties': {
                    'id': {'type': 'STRING'},
                    'level': {'type': 'INTEGER'},
                    'status': {'type': 'STRING', 'enum': ['met', 'partial', 'unmet']},
                    'evidence': {'type': 'STRING', 'nullable': True},
                    'feedback': {'type': 'STRING'},
                    'next_step': {'type': 'STRING', 'nullable': True},
                    'gap_ask': {'type': 'INTEGER', 'nullable': True},
                },
            },
        },
    },
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def enabled(key_name):
    return bool(os.environ.get(key_name, '').strip())


def load_keys(path):
    """Load the supported keys from the project file, with environment overrides."""
    try:
        lines = path.read_text(encoding='utf-8-sig').splitlines()
    except FileNotFoundError:
        return
    for line in lines:
        name, separator, value = line.partition('=')
        name, value = name.strip(), value.strip()
        if not separator or name not in (DEEPGRAM_KEY, OPENCODE_KEY) or enabled(name):
            continue
        if len(value) >= 2 and value[0] in ("'", '"') and value[-1] == value[0]:
            value = value[1:-1]
        if value:
            if not all(33 <= ord(char) <= 126 for char in value):
                raise ValueError(f'{name} in .env contains invalid characters.')
            os.environ[name] = value


def request(provider, url, authorization, data, content_type, *, session_id=None, audio_response=False):
    req = urllib.request.Request(
        url, data=data,
        headers={
            'Authorization': authorization,
            'Content-Type': content_type,
            'Accept': 'audio/mpeg' if audio_response else 'application/json',
            'User-Agent': 'ShuVideo/1.0',
            **({'x-opencode-session': session_id} if session_id else {}),
        },
    )
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(req, timeout=60) as response:
            if audio_response:
                audio = response.read(2 * 1024 * 1024 + 1)
                if response.headers.get_content_type() != 'audio/mpeg' or not 0 < len(audio) <= 2 * 1024 * 1024:
                    raise ValueError('Invalid audio response')
                return audio
            return json.loads(response.read(2 * 1024 * 1024))
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            message = 'rejected the key or denied model access. Check your account and restart the app.'
        elif exc.code in (402, 429):
            message = 'reported a billing or usage limit. Check your allowance or use offline practice.'
        else:
            message = 'could not process the request. Try again or use offline practice.'
        raise RuntimeError(f'{provider} {message}') from None
    except (OSError, ValueError):
        raise RuntimeError(f'Could not read the response from {provider}. Check your connection or use offline practice.') from None


def transcribe(audio, content_type):
    if not content_type.startswith('audio/'):
        raise ValueError('Deepgram requires an audio-only recording.')
    result = request(
        'Deepgram',
        'https://api.deepgram.com/v1/listen?model=nova-3&language=en&punctuate=true&filler_words=true',
        'Token ' + os.environ[DEEPGRAM_KEY].strip(),
        audio, content_type,
    )
    try:
        alternative = result['results']['channels'][0]['alternatives'][0]
        text = alternative['transcript']
        words = [{field: word[field] for field in ('word', 'start', 'end')}
                 for word in alternative['words']]
        if not isinstance(text, str):
            raise TypeError
    except (KeyError, IndexError, TypeError):
        raise RuntimeError('Deepgram returned an unreadable transcript. You can enter it manually.') from None
    return {'text': text, 'words': words}


def argon(system, content, session_id, response_schema=None):
    generation_config = {'thinkingConfig': {'thinkingLevel': 'LOW'}}
    if response_schema:
        generation_config.update(responseMimeType='application/json', responseSchema=response_schema)
    data = json.dumps({
        'systemInstruction': {'parts': [{'text': system}]},
        'contents': [{'role': 'user', 'parts': [{'text': content}]}],
        'generationConfig': generation_config,
    }, ensure_ascii=False).encode()
    result = request(
        'OpenCode Go',
        'https://opencode.ai/inference/go/google/v1beta/models/gemini-4-argon:generateContent',
        'Bearer ' + os.environ[OPENCODE_KEY].strip(),
        data, 'application/json', session_id=session_id,
    )
    try:
        parts = result['candidates'][0]['content']['parts']
        text = ''.join(part.get('text', '') for part in parts if not part.get('thought')).strip()
        if text:
            return text
    except (KeyError, IndexError, AttributeError, TypeError):
        pass
    raise RuntimeError('OpenCode Go returned an empty or unreadable response. Try again.')


def feedback(messages):
    try:
        return json.loads(argon(messages[0]['content'], messages[1]['content'], str(uuid.uuid4()), REVIEW_SCHEMA))
    except ValueError:
        raise RuntimeError('OpenCode Go returned unreadable feedback. Retry or use self-review.') from None


def speak(text):
    return request(
        'Deepgram',
        'https://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=mp3',
        'Token ' + os.environ[DEEPGRAM_KEY].strip(),
        json.dumps({'text': text}).encode(), 'application/json', audio_response=True,
    )
