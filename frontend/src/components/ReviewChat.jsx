import React, { useEffect, useRef, useState } from 'react';

const suggestions = [
  'Explain my feedback',
  'Was I graded on something the question didn’t ask?',
  'Ask me another practice question',
];

export default function ReviewChat({ reportId }) {
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const session = useRef(null);
  const active = useRef(null);
  const log = useRef(null);
  const input = useRef(null);

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, pending]);

  async function send(value) {
    const text = value.trim();
    if (!text || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    session.current ??= crypto.randomUUID();
    setError('');
    setDraft(text);
    setPending(text);
    const messages = [...turns, { role: 'user', text }];
    try {
      const response = await fetch(`/api/history/${encodeURIComponent(reportId)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: session.current, messages: messages.slice(-13) }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok || typeof data.reply !== 'string') {
        throw new Error(data.error || 'Argon’s reply was unavailable. Try sending again.');
      }
      if (controller.signal.aborted) return;
      setTurns([...messages, { role: 'assistant', text: data.reply }]);
      setDraft('');
    } catch (error) {
      if (!controller.signal.aborted) setError(error.message);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) {
        setPending('');
        input.current?.focus();
      }
    }
  }

  return (
    <section className="panel review-chat" aria-labelledby="review-chat-heading">
      <h2 id="review-chat-heading">Ask Argon</h2>
      <p>Discuss this attempt or ask for another practice question.</p>
      {!turns.length && !pending && (
        <div className="review-chat-suggestions">
          {suggestions.map((text) => (
            <button type="button" className="secondary" key={text} onClick={() => send(text)}>
              {text}
            </button>
          ))}
        </div>
      )}
      {(turns.length > 0 || pending) && (
        <div ref={log} className="review-chat-log" role="log" aria-label="Conversation with Argon">
          {[...turns, ...(pending ? [{ role: 'user', text: pending }] : [])].map(({ role, text }, index) => (
            <div className={`review-chat-turn review-chat-${role}`} key={index}>
              <strong>{role === 'user' ? 'You' : 'Argon'}</strong>
              <p>{text}</p>
            </div>
          ))}
        </div>
      )}
      <form onSubmit={(event) => { event.preventDefault(); send(draft); }}>
        <label className="field">
          <span>Your question</span>
          <textarea
            ref={input}
            rows={2}
            maxLength={1500}
            value={draft}
            readOnly={Boolean(pending)}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="review-chat-footer">
          <button type="submit" className="primary" disabled={Boolean(pending) || !draft.trim()}>
            {pending ? 'Waiting for Argon…' : 'Send to Argon'}
          </button>
          {pending && <span role="status" className="note">Argon is reviewing your question.</span>}
        </div>
        <p className="note">Sending a message shares this attempt’s text and recent chat with OpenCode Go. ShuVideo clears the chat when you leave this review.</p>
      </form>
    </section>
  );
}
