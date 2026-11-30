import React, { useEffect, useRef, useState } from 'react';

const admissionsSources = {
  mac: 'https://www.eng.mcmaster.ca/supplementary-application/#frequently-asked-questions',
  uoft: 'https://discover.engineering.utoronto.ca/faqs/',
  waterloo: 'https://uwaterloo.ca/engineering/future-students/applying/admissions-frequently-asked-questions',
  queens: 'https://www.queensu.ca/admission/applying/supplementary-application',
  casper: 'https://intercom.help/acuityinsights/en/articles/5324806-how-can-i-view-and-understand-my-casper-quartile-score',
};

function Radar({ axes }) {
  const point = (index, fraction) => {
    const angle = (2 * Math.PI * index) / axes.length - Math.PI / 2;
    return [112 + Math.cos(angle) * 92 * fraction, 105 + Math.sin(angle) * 92 * fraction];
  };
  const polygon = (fraction) => axes.map((axis, i) => point(i, fraction(axis)).join(',')).join(' ');

  return (
    <div className="practice-radar">
      <svg viewBox="-12 -12 248 232" aria-hidden="true">
        {[0.25, 0.5, 0.75, 1].map((ring) => (
          <polygon key={ring} points={polygon(() => ring)} className="radar-ring" />
        ))}
        {axes.map(({ label }, i) => {
          const [x, y] = point(i, 1);
          return <line key={label} x1="112" y1="105" x2={x} y2={y} className="radar-ring" />;
        })}
        <polygon points={polygon(({ percent }) => percent / 100)} className="radar-scores" />
        {axes.map(({ label, percent }, i) => {
          const [x, y] = point(i, percent / 100);
          return <circle key={label} cx={x} cy={y} r={4} />;
        })}
        {axes.map(({ label }, i) => {
          const [x, y] = point(i, 1.18);
          return <text key={label} x={x} y={y} textAnchor="middle" dominantBaseline="central">{i + 1}</text>;
        })}
      </svg>
      <ol aria-label="Radar chart scores">
        {axes.map(({ label, percent, weight }) => (
          <li key={label}>
            <span>{label} <small>{weight}% weight</small></span>
            <strong>{percent}%</strong>
          </li>
        ))}
      </ol>
    </div>
  );
}

function VoiceDebrief({ report, cloudVoice }) {
  const controller = useRef(null);
  const player = useRef(null);
  const [audio, setAudio] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => () => { if (audio) URL.revokeObjectURL(audio); }, [audio]);
  useEffect(() => {
    if (audio) player.current?.play().catch(() => {});
  }, [audio]);

  async function listen() {
    setError('');
    if (audio) {
      player.current?.play().catch(() => {});
      return;
    }
    setLoading(true);
    controller.current = new AbortController();
    try {
      const result = await fetch(`/api/history/${encodeURIComponent(report.id)}/debrief`, {
        method: 'POST', signal: controller.current.signal,
      });
      if (!result.ok) throw new Error('Voice playback is unavailable. Read the debrief below.');
      setAudio(URL.createObjectURL(await result.blob()));
    } catch (error) {
      if (error.name !== 'AbortError') setError(error.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="practice-voice">
      <h3>Coach’s debrief</h3>
      {cloudVoice && (
        <button className="secondary" disabled={loading} onClick={listen} type="button">
          {loading ? 'Preparing voice…' : 'Listen to debrief'}
        </button>
      )}
      {audio && <audio ref={player} src={audio} controls aria-label="Spoken debrief" />}
      {error && <p role="status" className="note">{error}</p>}
      {cloudVoice && <p className="note">Listening sends the written debrief to Deepgram.</p>}
      <p>{report.debrief}</p>
    </div>
  );
}

export default function PracticeScorecard({ report, cloudVoice }) {
  const score = report.practice_score;
  const program = report.preset_id.split('-')[0];
  const source = admissionsSources[program];
  if (!score) return null;

  return (
    <section className="practice-scorecard panel" aria-label="Interview practice score">
      <div className="practice-score-heading">
        <div>
          <h2>Interview practice score</h2>
          <p className="practice-score-number">{score.percent}<span>%</span></p>
          <p className="practice-score-band">{score.band}</p>
        </div>
        <Radar axes={score.axes} />
      </div>
      <details className="practice-method">
        <summary>How this score relates to admission</summary>
        <p>Each check is rated from zero to four, then weighted across the five chart axes. Scores for a two-question scenario give both answers equal weight.</p>
        <p>Coverage and the question-specific criterion count for 55% together. School guidance helps interpret those checks.</p>
        <p>0 means there is no relevant answer, 1 means a relevant claim with little support, 2 means some specific substance with an important gap, 3 means complete and supported, and 4 means especially precise or insightful.</p>
        <p>{program === 'casper'
          ? 'This drill measures one scenario. Acuity’s official quartile compares your full test with other applicants in your cohort.'
          : 'This score measures this response. Admission also depends on grades and other program requirements, so a practice percentage cannot reliably estimate your personal admission odds.'}</p>
        {source && <a href={source} target="_blank" rel="noreferrer">Read the official guidance</a>}
      </details>
      {report.debrief && <VoiceDebrief report={report} cloudVoice={cloudVoice} key={report.id} />}
    </section>
  );
}
