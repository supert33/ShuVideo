import json
import tempfile
import threading
import unittest
from contextlib import closing
from unittest.mock import patch, MagicMock
import urllib.error
import urllib.request
from pathlib import Path
import app
import rubrics
from question_rubrics import QUESTION_RUBRICS, TEAM_CONTEXT

class APITest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        app.DB = Path(cls.tmp.name) / 'test.db'
        cls.server = app.ThreadingHTTPServer(('127.0.0.1', 0), app.Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.url = 'http://127.0.0.1:' + str(cls.server.server_port)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.tmp.cleanup()

    def call(self, path, method='GET', body=None, headers=None):
        req = urllib.request.Request(self.url + path, data=body, method=method, headers=headers or {})
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def test_catalog(self):
        presets = app.load('presets')
        prompts = app.load('prompts')
        ids = {p['id'] for p in presets}
        self.assertEqual(len(ids), len(presets))
        self.assertEqual(len({p['id'] for p in prompts}), len(prompts))
        for prompt in prompts:
            self.assertTrue(prompt['questions'])
            self.assertTrue(set(prompt['preset_ids']) <= ids)
            self.assertTrue(set(prompt.get('draw_preset_ids', prompt['preset_ids'])) <= set(prompt['preset_ids']))
            if prompt['provenance'] in app.PUBLISHED:
                self.assertTrue(prompt.get('source_url'))
        for preset in presets:
            matches = [p for p in prompts if preset['id'] in p['preset_ids']]
            self.assertTrue(matches)
            self.assertTrue(preset['criteria'])
            for prompt in matches:
                self.assertEqual(len(prompt['questions']), 1 if preset['response_mode'] == 'single' else 2)

    def test_word_count_matches_browser(self):
        self.assertEqual(app.count('one-two punctuation! three four'), 4)
        self.assertEqual(app.count('  \n'), 0)

    def test_attempt_lifecycle_and_validation(self):
        preset = app.load('presets')[0]
        prompt = next(p for p in app.load('prompts') if preset['id'] in p['preset_ids'])
        payload = {'preset_id': preset['id'], 'prompt_id': prompt['id'], 'responses': [
            {'text': 'A specific example.', 'elapsed_seconds': 0, 'ended_by': 'untimed'}
            for question in prompt['questions']]}
        headers = {'Content-Type': 'application/json'}
        status, report = self.call('/api/attempts', 'POST', json.dumps(payload).encode(), headers)
        self.assertEqual(status, 200)
        self.assertEqual(report['feedback_mode'], 'self_review')
        self.assertTrue(any(x['id'] == report['id'] for x in self.call('/api/history')[1]))
        self.assertEqual(self.call('/api/history/' + report['id'], 'DELETE')[0], 200)
        payload['prompt_id'] = 'bad'
        self.assertEqual(self.call('/api/attempts', 'POST', json.dumps(payload).encode(), headers)[0], 400)
        self.assertEqual(self.call('/api/attempts', 'POST', b'{', headers)[0], 400)
        self.assertEqual(self.call('/api/attempts', 'POST', b'{}', {'Content-Type': 'application/json', 'Origin': 'http://evil.example'})[0], 403)
        self.assertEqual(self.call('/api/transcribe', 'POST', b'a', {'Content-Type': 'audio/webm'})[0], 503)

    def test_prompt_rotation_with_pool_filters(self):
        preset = next(p for p in app.load('presets') if any(
            p['id'] in q['preset_ids'] and q['provenance'] in app.PUBLISHED
            for q in app.load('prompts')))
        pid = preset['id']
        candidates = [q for q in app.load('prompts') if pid in q['preset_ids']]
        with closing(app.db()) as con, con:
            con.execute('DELETE FROM attempts WHERE preset_id=?', (pid,))
            for index, prompt in enumerate(candidates):
                con.execute('INSERT INTO attempts VALUES (?,?,?,?,?)',
                            ('rotation-' + str(index), '2000', pid, prompt['id'], '{}'))
        status, result = self.call('/api/prompt?preset_id=' + pid + '&pool=published')
        self.assertEqual(status, 200)
        self.assertTrue(result['recycled'])
        self.assertIn(result['provenance'], app.PUBLISHED)
        repeated = result['id']
        with closing(app.db()) as con, con:
            con.execute('INSERT INTO attempts VALUES (?,?,?,?,?)', ('rotation-extra', '2001', pid, repeated, '{}'))
        if len(candidates) > 1:
            status, result = self.call('/api/prompt?preset_id=' + pid + '&pool=mixed')
            self.assertEqual(status, 200)
            self.assertTrue(result['recycled'])
            self.assertNotEqual(result['id'], repeated)

    def test_local_model_metadata(self):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps({
            'modelfile': 'FROM /local/model', 'details': {'format': 'gguf'}
        }).encode()
        opener = MagicMock()
        opener.open.return_value = response
        with patch('app.urllib.request.build_opener', return_value=opener):
            app.require_local_model('local')
            response.__enter__.return_value.read.return_value = json.dumps({
                'modelfile': 'FROM /local/model', 'details': {'format': 'gguf'},
                'remote_host': 'https://example.invalid'
            }).encode()
            with self.assertRaises(RuntimeError):
                app.require_local_model('alias')
            response.__enter__.return_value.read.return_value = b'{}'
            with self.assertRaises(RuntimeError):
                app.require_local_model('unknown')

    def test_deepgram_transcription_and_opencode_feedback(self):
        preset = app.load('presets')[0]
        prompt = next(p for p in app.load('prompts') if preset['id'] in p['preset_ids'])
        answer = 'I asked the team for examples and revised the plan.'
        payload = {
            'preset_id': preset['id'],
            'prompt_id': prompt['id'],
            'responses': [{'text': answer, 'elapsed_seconds': 0, 'ended_by': 'untimed'}],
            'ai_feedback': True,
        }
        with patch.dict('os.environ', {'DEEPGRAM_API_KEY': 'test-dg-key', 'OPENCODE_GO_API_KEY': 'test-oc-key'}, clear=True):
            with patch('app.cloud_providers.request') as provider:
                self.assertEqual(self.call('/api/status')[1]['transcription_provider'], 'deepgram')
                self.assertEqual(self.call('/api/status')[1]['feedback_provider'], 'opencode_go')
                self.assertNotIn('test-dg-key', json.dumps(self.call('/api/status')[1]))
                provider.return_value = {'results': {'channels': [{'alternatives': [
                    {'transcript': answer, 'words': [{'word': 'I', 'start': 0, 'end': 0.2}]},
                ]}]}}
                status, transcript = self.call('/api/transcribe', 'POST', b'fake-audio', {'Content-Type': 'audio/webm'})
                self.assertEqual((status, transcript['text']), (200, answer))
                _, url, authorization, body, content_type = provider.call_args.args
                self.assertIn('model=nova-3', url)
                self.assertIn('filler_words=true', url)
                self.assertEqual((authorization, body, content_type), ('Token test-dg-key', b'fake-audio', 'audio/webm'))
                self.assertEqual(transcript['words'], [{'word': 'I', 'start': 0, 'end': 0.2}])
                self.assertEqual(self.call('/api/transcribe', 'POST', b'fake-video', {'Content-Type': 'video/webm'})[0], 400)
                provider.reset_mock()
                review = {'checks': [
                    {'id': '1.0', 'level': 2, 'status': 'partial', 'evidence': 'asked the team', 'feedback': 'Explain what prompted your action.', 'gap_ask': 1},
                    {'id': '1.1', 'level': 3, 'status': 'met', 'evidence': 'revised the plan', 'feedback': 'Explain what changed.'},
                    *[
                        {'id': f'1.{i}', 'level': 2, 'status': 'partial', 'evidence': 'asked the team', 'feedback': 'Explain the decision.'}
                        for i in (2, 3, 4)
                    ],
                ]}
                provider.return_value = {'candidates': [{'content': {'parts': [{'text': json.dumps(review)}]}}]}
                headers = {'Content-Type': 'application/json'}
                status, report = self.call('/api/attempts', 'POST', json.dumps(payload).encode(), headers)
                self.assertEqual((status, report['feedback_mode']), (200, 'opencode_go_ai'))
                self.assertEqual(report['criteria'][1]['evidence'], 'revised the plan')
                self.assertEqual(report['practice_score']['percent'], 56)
                self.assertIn('56 percent', report['debrief'])
                _, url, authorization, body, _ = provider.call_args.args
                self.assertIn('/inference/go/google/v1beta/models/gemini-4-argon:generateContent', url)
                self.assertEqual(authorization, 'Bearer test-oc-key')
                self.assertEqual(json.loads(body)['generationConfig']['responseMimeType'], 'application/json')
                self.assertTrue(provider.call_args.kwargs['session_id'])
                provider.reset_mock()
                payload['ai_feedback'] = False
                self.assertEqual(self.call('/api/attempts', 'POST', json.dumps(payload).encode(), headers)[1]['feedback_mode'], 'self_review')
                provider.assert_not_called()

    def test_review_rejects_cross_answer_quotes_and_preserves_independent_criteria(self):
        preset = next(p for p in app.load('presets') if p['id'] == 'casper-typed')
        prompt = next(p for p in app.load('prompts') if preset['id'] in p['preset_ids'])
        responses = [{'text': 'I would check privately what happened.'}, {'text': 'I would adjust the tasks.'}]
        _, checks = rubrics.build_review(preset, prompt, responses)
        generated = {'checks': [
            {'id': '1.0', 'level': 2, 'status': 'partial', 'evidence': 'check privately', 'feedback': 'The second conversation is missing.', 'gap_ask': 2},
            {'id': '1.1', 'level': 4, 'status': 'met', 'evidence': 'check privately', 'feedback': 'Describe what you need to learn.'},
            {'id': '2.0', 'level': 3, 'status': 'met', 'evidence': 'check privately', 'feedback': 'This quote came from answer one.'},
            {'id': '2.1', 'level': 0, 'status': 'unmet', 'evidence': None, 'feedback': 'No reason for adjusting tasks is provided.'},
        ]}
        results = rubrics.verify_review(generated, checks, responses)
        self.assertEqual(results[1]['level'], 4)
        self.assertEqual(results[0]['next_step'], 'Explain how you would approach the rest of the group.')
        self.assertEqual([entry['status'] for entry in results if entry['question_number'] == 2][:3],
                         ['self_review', 'unmet', 'self_review'])
        self.assertIsNone(rubrics.practice_score(results, 2))
        responses[1]['text'] = ' '
        results = rubrics.verify_review(generated, checks, responses)
        self.assertTrue(all(entry['status'] == 'unmet' for entry in results if entry['question_number'] == 2))

    def test_score_gives_each_casper_answer_equal_weight(self):
        preset = next(p for p in app.load('presets') if p['id'] == 'casper-typed')
        prompt = next(p for p in app.load('prompts') if preset['id'] in p['preset_ids'])
        responses = [{'text': 'I spoke privately.'}, {'text': ''}]
        _, checks = rubrics.build_review(preset, prompt, responses)
        model_rows = [
            {'id': row['id'], 'status': 'met', 'level': 4, 'evidence': 'spoke privately', 'feedback': 'You identify your action.'}
            for row in checks if row['question_number'] == 1
        ]
        score = rubrics.practice_score(rubrics.verify_review({'checks': model_rows}, checks, responses), 2)
        self.assertEqual(score['percent'], 50)
        self.assertEqual([axis['percent'] for axis in score['axes']], [50] * 5)

    def test_persistence_prompt_distinguishes_motivation_and_outcome(self):
        preset, prompt = app.find_content('mac-video', 'mac-practice-11')
        messages, checks = rubrics.build_review(preset, prompt, [{'text': 'I kept preparing because I wanted to win.'}])
        context = json.loads(messages[1]['content'])
        asks = context['answers'][0]['required_asks']
        self.assertIn('Explain what made it worthwhile to you', asks)
        self.assertIn('Explain how you knew your effort mattered', asks)
        self.assertFalse(context['answers'][0]['team_context'])
        self.assertIn('A solo response is fully valid', checks[1]['guidance'])

    def test_original_kira_banks_are_split_and_existing_prompt_ids_still_work(self):
        original = [prompt for prompt in app.load('prompts') if prompt['provenance'] == 'original']
        for school in ('mac', 'queens'):
            def draw_ids(mode):
                return {
                    prompt['id'] for prompt in original
                    if f'{school}-{mode}' in prompt.get('draw_preset_ids', prompt['preset_ids'])
                }
            written, video = draw_ids('written'), draw_ids('video')
            self.assertTrue(written and video)
            self.assertTrue(written.isdisjoint(video))
            for mode, bank in [('written', written), ('video', video)]:
                status, prompt = self.call(f'/api/prompt?preset_id={school}-{mode}&pool=original')
                self.assertEqual(status, 200)
                self.assertIn(prompt['id'], bank)
        self.assertEqual(app.find_content('mac-written', 'mac-practice-11')[1]['id'], 'mac-practice-11')

    def test_written_review_has_its_own_mechanics_policy(self):
        cases = [('mac-written', 'mac-written-01'), ('queens-written', 'queens-written-08'), ('casper-typed', 'casper-o6')]
        for preset_id, prompt_id in cases:
            preset, prompt = app.find_content(preset_id, prompt_id)
            responses = [{'text': 'A writen answer.'} for _ in prompt['questions']]
            messages, checks = rubrics.build_review(preset, prompt, responses)
            context = json.loads(messages[1]['content'])
            self.assertEqual(context['response_format'], 'written')
            self.assertIn('carry no deduction', messages[0]['content'])
            self.assertIn('Clarity of written ideas', {check['label'] for check in checks})
            self.assertEqual('Bullets' in context['school_guidance'], preset_id == 'casper-typed')

    def test_written_review_uses_exact_typed_answer_and_drops_stale_transcript_timings(self):
        headers = {'Content-Type': 'application/json'}
        text = 'I listened to a teammate’s concern.\nWe tested each proposal before deciding.'
        submission = {
            'preset_id': 'mac-written',
            'prompt_id': 'mac-written-02',
            'ai_feedback': True,
            'responses': [{
                'text': text, 'elapsed_seconds': 120, 'ended_by': 'user',
                'words': [{'word': 'unrelated video transcript', 'start': 0, 'end': 1}],
            }],
        }
        with patch.dict('os.environ', {'OPENCODE_GO_API_KEY': 'fixture-key'}, clear=True):
            with patch.object(app.cloud_providers, 'feedback', return_value={'checks': []}) as feedback:
                status, report = self.call('/api/attempts', 'POST', json.dumps(submission).encode(), headers)
                self.assertEqual(status, 200)
                messages = feedback.call_args.args[0]
                context = json.loads(messages[1]['content'])
                self.assertEqual(context['response_format'], 'written')
                self.assertEqual(context['answers'][0]['answer'], text)
                self.assertEqual(context['answers'][0]['question'], report['prompt']['questions'][0])
                self.assertEqual(report['responses'][0]['text'], text)
                self.assertNotIn('words', report['responses'][0])
                self.assertEqual(report['responses'][0]['metrics'], {'word_count': app.count(text)})

    def test_each_bank_question_has_an_authored_rubric(self):
        bank = {prompt['id']: prompt for prompt in app.load('prompts')}
        self.assertEqual(bank.keys(), QUESTION_RUBRICS.keys())
        for prompt_id, entries in QUESTION_RUBRICS.items():
            self.assertEqual(len(entries), len(bank[prompt_id]['questions']), prompt_id)
            for label, asks, guidance in entries:
                self.assertTrue(label and asks and all(asks) and guidance, prompt_id)
        for prompt_id, question in TEAM_CONTEXT:
            self.assertLessEqual(question, len(QUESTION_RUBRICS[prompt_id]))

    def test_solo_prompt_withholds_unasked_team_feedback_even_with_real_quote(self):
        preset, prompt = app.find_content('queens-written', 'queens-o0')
        responses = [{'text': 'I practiced the piece each morning and learned to work in smaller sections.'}]
        _, checks = rubrics.build_review(preset, prompt, responses)
        for feedback in ('You should include a team.', 'Explain how you worked together.', 'You need to involve other people.'):
            with self.subTest(feedback=feedback):
                generated = {'checks': [{
                    'id': '1.0', 'level': 2, 'status': 'partial', 'evidence': 'practiced the piece',
                    'feedback': feedback, 'next_step': feedback, 'gap_ask': 1,
                }]}
                results = rubrics.verify_review(generated, checks, responses)
                self.assertEqual(results[0]['status'], 'self_review')
                self.assertNotIn('feedback', results[0])
                self.assertIsNone(rubrics.practice_score(results, 1))

    def test_school_background_cannot_add_program_fit_or_followup_action(self):
        preset, prompt = app.find_content('waterloo-video', 'waterloo-o2')
        messages, checks = rubrics.build_review(preset, prompt, [{'text': ''}])
        self.assertIn('when the specific question asks for it', json.loads(messages[1]['content'])['school_guidance'])
        self.assertEqual(checks[1]['label'], 'Engineering problems you want to work on')
        preset, prompt = app.find_content('casper-video', 'casper-o6')
        _, checks = rubrics.build_review(preset, prompt, [{'text': ''}, {'text': ''}])
        self.assertEqual(checks[6]['label'], 'Learning from a different outcome')
        self.assertIn('A new action plan is optional', checks[6]['guidance'])

    def test_word_limit(self):
        preset = next(p for p in app.load('presets') if p.get('word_limit'))
        prompt = next(p for p in app.load('prompts') if preset['id'] in p['preset_ids'])
        payload = {'preset_id': preset['id'], 'prompt_id': prompt['id'], 'responses': [
            {'text': 'word ' * (preset['word_limit'] + 1), 'elapsed_seconds': 0, 'ended_by': 'untimed'}
            for question in prompt['questions']]}
        self.assertEqual(self.call('/api/attempts', 'POST', json.dumps(payload).encode(), {'Content-Type': 'application/json'})[0], 400)

    def test_argon_chat_uses_saved_context_without_changing_history(self):
        preset, prompt = app.find_content('mac-video', 'mac-practice-11')
        headers = {'Content-Type': 'application/json'}
        answer = 'I prepared for Model UN every Saturday.'
        attempt = json.dumps({
            'preset_id': preset['id'], 'prompt_id': prompt['id'],
            'responses': [{'text': answer, 'elapsed_seconds': 0, 'ended_by': 'untimed'}],
        }).encode()
        code, report = self.call('/api/attempts', 'POST', attempt, headers)
        self.assertEqual(code, 200)
        path = '/api/history/' + report['id'] + '/chat'
        session = '12345678-1234-1234-1234-123456789abc'
        messages = [
            {'role': 'user', 'text': 'Do I need teamwork?'},
            {'role': 'assistant', 'text': 'A solo answer can work.'},
            {'role': 'user', 'text': 'Can you explain why?'},
        ]
        with patch.dict('os.environ', {'OPENCODE_GO_API_KEY': 'fixture-key'}, clear=True):
            with patch('app.cloud_providers.argon', return_value='This question asks about your commitment.') as argon:
                def send(turns, request_headers=headers):
                    return self.call(path, 'POST', json.dumps({'session_id': session, 'messages': turns}).encode(), request_headers)

                self.assertEqual(send([messages[1]])[0], 400)
                self.assertEqual(send(messages, {**headers, 'Origin': 'https://example.invalid'})[0], 403)
                argon.assert_not_called()
                self.assertEqual(send(messages), (200, {'reply': 'This question asks about your commitment.'}))
                _, payload, provider_session = argon.call_args.args
                context = json.loads(payload)
                self.assertEqual(provider_session, session)
                self.assertEqual(context['responses'][0]['text'], answer)
                self.assertEqual(context['chat'], messages)
                self.assertIn(prompt['questions'][0], context['questions'])
        self.assertEqual(next(item for item in self.call('/api/history')[1] if item.get('id') == report['id']), report)
        self.call('/api/history/' + report['id'], 'DELETE')

if __name__ == '__main__':
    unittest.main()
