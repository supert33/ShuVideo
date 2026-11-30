import React, { useEffect, useRef, useState, useCallback } from 'react';
import gsap from 'gsap';
import WiseParallax3DCanvas from './components/WiseParallax3DCanvas.jsx';
import PracticeScorecard from './components/PracticeScorecard.jsx';
import ReviewChat from './components/ReviewChat.jsx';

const wordPattern = /\S+/g;
const countWords = (s) => (String(s || '').match(wordPattern) || []).length;
const fmt = (n) =>
  `${String(Math.floor(Math.max(0, n) / 60)).padStart(2, '0')}:${String(
    Math.floor(Math.max(0, n)) % 60
  ).padStart(2, '0')}`;

async function api(url, opts) {
  const r = await fetch(url, opts);
  let data;
  try {
    data = await r.json();
  } catch {
    throw new Error('The local server did not respond.');
  }
  if (!r.ok) {
    throw new Error(data.error || 'Something went wrong.');
  }
  return data;
}

const PROVENANCE_LABELS = {
  official_question: 'Official question',
  official_sample: 'Official sample',
  adapted_sample: 'Adapted public sample',
  original: 'Original practice',
};

const SCHOOL_BADGES = {
  McMaster: { code: 'MAC', color: '#9fe870', bg: '#163300' },
  'University of Toronto': { code: 'UofT', color: '#163300', bg: '#a0e1e1' },
  Waterloo: { code: 'UW', color: '#163300', bg: '#ffeb69' },
  'Queen’s': { code: 'QU', color: '#163300', bg: '#ffc091' },
  Western: { code: 'UWO', color: '#163300', bg: '#ffd7ef' },
};

export default function App() {
  const [presets, setPresets] = useState([]);
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState({ transcription: false, ai_feedback: false });
  const [stage, setStage] = useState('loading');
  const [pool, setPool] = useState('mixed');
  const [publishedAvailable, setPublishedAvailable] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Active drill state
  const [promptData, setPromptData] = useState(null);
  const [part, setPart] = useState(0);
  const [remainSeconds, setRemainSeconds] = useState(0);
  const [responses, setResponses] = useState([]);
  const [clips, setClips] = useState([]);
  const [transcriptWords, setTranscriptWords] = useState([]);
  const [transcribingIdx, setTranscribingIdx] = useState(null);
  const [transcribedMap, setTranscribedMap] = useState({});
  const [useAiFeedback, setUseAiFeedback] = useState(true);
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState(null);
  const [historyItems, setHistoryItems] = useState([]);

  // Device check state
  const [deviceReady, setDeviceReady] = useState(false);
  const [deviceStatusText, setDeviceStatusText] = useState('Requesting camera and microphone…');
  const [micLevel, setMicLevel] = useState(0);

  // Refs for media, timers, and request generations
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const audioRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const audioChunksRef = useRef([]);
  const clipsRef = useRef([]);
  const responsesRef = useRef([]);
  const activeAttemptRef = useRef(null);
  const playbackReportIdRef = useRef(null);
  const tickRef = useRef(null);
  const deadlineRef = useRef(0);
  const generationRef = useRef(0);
  const stageRef = useRef('loading');
  const partRef = useRef(0);
  const previewVideoRef = useRef(null);
  const liveVideoRef = useRef(null);
  const audioContextRef = useRef(null);
  const micRafRef = useRef(null);
  const setupRootRef = useRef(null);

  stageRef.current = stage;
  partRef.current = part;

  const stopMicMeter = useCallback(() => {
    if (micRafRef.current) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const cleanupMediaAndTimers = useCallback(
    (revokeClips = true) => {
      generationRef.current += 1;
      clearInterval(tickRef.current);
      stopMicMeter();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {}
      }
      if (audioRecorderRef.current && audioRecorderRef.current.state !== 'inactive') {
        try {
          audioRecorderRef.current.stop();
        } catch {}
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
        streamRef.current = null;
      }
      if (revokeClips) {
        clipsRef.current.forEach((c) => {
          if (c?.url) URL.revokeObjectURL(c.url);
        });
        clipsRef.current = [];
        activeAttemptRef.current = null;
        playbackReportIdRef.current = null;
        setClips([]);
      }
      chunksRef.current = [];
      audioChunksRef.current = [];
      recorderRef.current = null;
      audioRecorderRef.current = null;
    },
    [stopMicMeter]
  );

  // Initial load of presets & status
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [loadedPresets, loadedStatus] = await Promise.all([
          api('/api/presets'),
          api('/api/status'),
        ]);
        if (!active) return;
        setPresets(loadedPresets);
        setStatus(loadedStatus);
        setSelected(loadedPresets[0] || null);
        setStage('setup');
      } catch (e) {
        if (!active) return;
        setErrorMsg(e.message || 'Could not load studio presets.');
        setStage('setup');
      }
    })();
    return () => {
      active = false;
      cleanupMediaAndTimers(true);
    };
  }, [cleanupMediaAndTimers]);

  // Smooth multi-layer parallax scrolling on the landing/setup view
  useEffect(() => {
    if (stage !== 'setup') return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        '.wise-hero-copy > *',
        { y: 26, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.65, stagger: 0.08, ease: 'power3.out' }
      );
      gsap.fromTo(
        '.wise-calculator-card',
        { y: 32, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.75, delay: 0.12, ease: 'power3.out' }
      );
    }, setupRootRef);

    const onScroll = () => {
      const sy = window.scrollY || 0;
      const items = document.querySelectorAll('[data-parallax-speed]');
      items.forEach((el) => {
        const speed = parseFloat(el.getAttribute('data-parallax-speed') || '0');
        const rect = el.getBoundingClientRect();
        const centerOffset = rect.top + rect.height / 2 - window.innerHeight / 2;
        const shift = -centerOffset * speed;
        el.style.transform = `translate3d(0, ${shift.toFixed(1)}px, 0)`;
      });
      const heroCopy = document.querySelector('.wise-hero-copy');
      if (heroCopy && sy < 700) {
        heroCopy.style.transform = `translate3d(0, ${(sy * 0.14).toFixed(1)}px, 0)`;
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ctx.revert();
      window.removeEventListener('scroll', onScroll);
    };
  }, [stage]);

  // Check if published pool has questions for the selected preset
  useEffect(() => {
    if (!selected) return;
    let currentId = selected.id;
    setPublishedAvailable(true);
    api(`/api/prompt?preset_id=${encodeURIComponent(currentId)}&pool=published`).catch(() => {
      if (selected?.id === currentId) {
        setPublishedAvailable(false);
        setPool((prev) => (prev === 'published' ? 'mixed' : prev));
      }
    });
  }, [selected]);

  // Attach live stream to video elements when stage changes
  useEffect(() => {
    if (stage === 'check' && previewVideoRef.current && streamRef.current) {
      previewVideoRef.current.srcObject = streamRef.current;
    }
    if (
      (stage === 'prep' || stage === 'review' || stage === 'answer') &&
      liveVideoRef.current &&
      streamRef.current
    ) {
      liveVideoRef.current.srcObject = streamRef.current;
    }
  }, [stage, part, deviceReady]);

  const startClock = useCallback((seconds, onDone) => {
    clearInterval(tickRef.current);
    deadlineRef.current = Date.now() + seconds * 1000;
    const update = () => {
      const remain = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setRemainSeconds(remain);
      if (remain <= 0) {
        clearInterval(tickRef.current);
        onDone();
      }
    };
    update();
    tickRef.current = setInterval(update, 200);
  }, []);

  const goHomeSetup = useCallback(() => {
    cleanupMediaAndTimers(true);
    setErrorMsg('');
    setStage('setup');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [cleanupMediaAndTimers]);

  const startRecording = useCallback((finishCallback) => {
    try {
      const chunks = [];
      const audioChunks = [];
      chunksRef.current = chunks;
      audioChunksRef.current = audioChunks;
      const rec = new MediaRecorder(streamRef.current);
      rec.ondataavailable = (e) => {
        if (e.data?.size) chunks.push(e.data);
      };
      rec.start();
      recorderRef.current = rec;

      try {
        const audioStream = new MediaStream(streamRef.current.getAudioTracks());
        const aRec = new MediaRecorder(audioStream);
        aRec.ondataavailable = (e) => {
          if (e.data?.size) audioChunks.push(e.data);
        };
        aRec.start();
        audioRecorderRef.current = aRec;
      } catch {
        audioRecorderRef.current = null;
      }

      streamRef.current.getTracks().forEach((t) => {
        t.onended = () => {
          if (stageRef.current === 'answer') {
            setErrorMsg('A device disconnected. Finish now to keep any available recording.');
            finishCallback('user');
          }
        };
      });
    } catch {
      setErrorMsg('Recording could not start. You can finish and enter a transcript manually.');
    }
  }, []);

  const finishAnswer = useCallback(
    async (reason, activePreset = selected, activePrompt = promptData) => {
      if (stageRef.current !== 'answer') return;
      const reqGen = generationRef.current;
      stageRef.current = 'finishing';
      setStage('finishing');
      clearInterval(tickRef.current);

      const elapsed = Math.min(
        activePreset.answer_seconds,
        Math.max(0, activePreset.answer_seconds - (deadlineRef.current - Date.now()) / 1000)
      );
      const currentPart = partRef.current;
      const indices =
        activePreset.response_mode === 'sequential'
          ? [currentPart]
          : responsesRef.current.map((_, i) => i);

      const updatedResponses = responsesRef.current.map((item, idx) =>
        indices.includes(idx)
          ? { ...item, elapsed_seconds: Math.round(elapsed), ended_by: reason }
          : item
      );
      responsesRef.current = updatedResponses;
      setResponses(updatedResponses);

      const stopRecorder = async (r) => {
        if (!r || r.state === 'inactive') return;
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          r.addEventListener('stop', finish, { once: true });
          r.addEventListener('error', finish, { once: true });
          try {
            r.stop();
          } catch {
            finish();
          }
          setTimeout(finish, 2000);
        });
      };

      if (activePreset.modality === 'video') {
        await Promise.all([
          stopRecorder(recorderRef.current),
          stopRecorder(audioRecorderRef.current),
        ]);
      }

      if (reqGen !== generationRef.current) return;

      if (activePreset.modality === 'video' && chunksRef.current.length) {
        const blob = new Blob(chunksRef.current, {
          type: recorderRef.current?.mimeType || 'video/webm',
        });
        const audio = audioChunksRef.current.length
          ? new Blob(audioChunksRef.current, {
              type: audioRecorderRef.current?.mimeType || 'audio/webm',
            })
          : null;
        const nextClips = [...clipsRef.current];
        nextClips[currentPart] = { blob, audio, url: URL.createObjectURL(blob) };
        clipsRef.current = nextClips;
        setClips(nextClips);
      }

      recorderRef.current = null;
      audioRecorderRef.current = null;

      if (
        activePreset.response_mode === 'sequential' &&
        currentPart < activePrompt.questions.length - 1
      ) {
        const nextPart = currentPart + 1;
        partRef.current = nextPart;
        setPart(nextPart);
        stageRef.current = 'answer';
        setStage('answer');
        if (activePreset.modality === 'video') {
          startRecording((r) => finishAnswer(r, activePreset, activePrompt));
        }
        startClock(activePreset.answer_seconds, () =>
          finishAnswer('timer', activePreset, activePrompt)
        );
      } else {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => {
            t.onended = null;
            t.stop();
          });
          streamRef.current = null;
        }
        stageRef.current = 'reviewAnswer';
        setStage('reviewAnswer');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [selected, promptData, startClock, startRecording]
  );

  const startAnswerStage = useCallback(
    (activePreset = selected, activePrompt = promptData) => {
      stopMicMeter();
      stageRef.current = 'answer';
      setStage('answer');
      if (activePreset.modality === 'video') {
        startRecording((r) => finishAnswer(r, activePreset, activePrompt));
      }
      startClock(activePreset.answer_seconds, () =>
        finishAnswer('timer', activePreset, activePrompt)
      );
    },
    [selected, promptData, stopMicMeter, startRecording, startClock, finishAnswer]
  );

  const startDrill = useCallback(
    (activePreset = selected, activePrompt = promptData) => {
      stopMicMeter();
      setErrorMsg('');
      if (activePreset.prep_seconds === null) {
        stageRef.current = 'review';
        setStage('review');
        return;
      }
      if (activePreset.prep_seconds > 0) {
        stageRef.current = 'prep';
        setStage('prep');
        startClock(activePreset.prep_seconds, () =>
          startAnswerStage(activePreset, activePrompt)
        );
        return;
      }
      startAnswerStage(activePreset, activePrompt);
    },
    [selected, promptData, stopMicMeter, startClock, startAnswerStage]
  );

  const runDeviceCheck = useCallback(
    async (activePreset = selected, activePrompt = promptData) => {
      const reqGen = ++generationRef.current;
      stageRef.current = 'check';
      setStage('check');
      setDeviceReady(false);
      setErrorMsg('');
      setDeviceStatusText('Requesting camera and microphone…');
      stopMicMeter();

      try {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
          throw new Error(
            'This browser cannot record camera and microphone. Try a current browser or use text practice.'
          );
        }
        const acquired = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
        if (stageRef.current !== 'check' || reqGen !== generationRef.current) {
          acquired.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = acquired;
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = acquired;
        }
        setDeviceReady(true);
        setDeviceStatusText('Camera and microphone are ready.');

        try {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            audioContextRef.current = ctx;
            const source = ctx.createMediaStreamSource(acquired);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            source.connect(analyser);
            const dataArray = new Uint8Array(analyser.frequencyBinCount);
            const updateMeter = () => {
              analyser.getByteFrequencyData(dataArray);
              const avg =
                dataArray.reduce((sum, val) => sum + val, 0) / dataArray.length;
              setMicLevel(Math.min(100, Math.round((avg / 140) * 100)));
              micRafRef.current = requestAnimationFrame(updateMeter);
            };
            micRafRef.current = requestAnimationFrame(updateMeter);
          }
        } catch {}
      } catch {
        if (reqGen !== generationRef.current || stageRef.current !== 'check') return;
        setDeviceReady(false);
        setDeviceStatusText(
          'Camera or microphone unavailable. Check permissions and retry, or continue with text.'
        );
      }
    },
    [selected, promptData, stopMicMeter]
  );

  const beginSession = useCallback(
    async (untimed = false, customPreset = null, retryPrompt = null) => {
      const targetPreset = customPreset || selected;
      if (!targetPreset) return;
      if (customPreset) setSelected(customPreset);

      setErrorMsg('');
      cleanupMediaAndTimers(true);
      setSaving(false);
      setTranscribingIdx(null);
      const reqGen = generationRef.current;
      try {
        const incoming = retryPrompt || await api(
          `/api/prompt?preset_id=${encodeURIComponent(
            targetPreset.id
          )}&pool=${encodeURIComponent(pool)}`
        );
        if (reqGen !== generationRef.current) return;

        activeAttemptRef.current = { preset: targetPreset, prompt: incoming };
        setSelected(targetPreset);
        setPromptData(incoming);
        const initResponses = incoming.questions.map(() => ({
          text: '',
          elapsed_seconds: 0,
          ended_by: 'untimed',
        }));
        responsesRef.current = initResponses;
        setResponses(initResponses);
        setTranscriptWords([]);
        setTranscribedMap({});
        setPart(0);
        partRef.current = 0;

        window.scrollTo({ top: 0, behavior: 'smooth' });

        if (untimed) {
          stageRef.current = 'untimed';
          setStage('untimed');
          return;
        }
        if (targetPreset.modality === 'video') {
          runDeviceCheck(targetPreset, incoming);
        } else {
          startDrill(targetPreset, incoming);
        }
      } catch (e) {
        if (reqGen === generationRef.current) setErrorMsg(e.message);
      }
    },
    [selected, pool, runDeviceCheck, startDrill, cleanupMediaAndTimers]
  );

  const handleTextChange = (index, rawValue) => {
    let value = rawValue;
    if (selected?.word_limit && countWords(value) > selected.word_limit) {
      const matches = [...value.matchAll(wordPattern)];
      const cutIdx =
        matches[selected.word_limit - 1].index +
        matches[selected.word_limit - 1][0].length;
      value = value.slice(0, cutIdx);
    }
    const next = responsesRef.current.map((item, idx) =>
      idx === index ? { ...item, text: value } : item
    );
    responsesRef.current = next;
    setResponses(next);

    if (transcriptWords[index]) {
      setTranscriptWords((prev) => {
        const copy = [...prev];
        copy[index] = undefined;
        return copy;
      });
    }
  };

  const handleTranscribe = async (index) => {
    const clip = clipsRef.current[index];
    if (activeAttemptRef.current?.preset.modality !== 'video' || !clip?.audio || saving || transcribingIdx !== null) return;
    const generation = generationRef.current;
    setTranscribingIdx(index);
    setErrorMsg('');
    try {
      const d = await api('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': clip.audio.type || 'audio/webm' },
        body: clip.audio,
      });
      if (generation !== generationRef.current) return;
      const next = responsesRef.current.map((item, idx) =>
        idx === index ? { ...item, text: d.text } : item
      );
      responsesRef.current = next;
      setResponses(next);
      setTranscriptWords((prev) => {
        const copy = [...prev];
        copy[index] = d.words;
        return copy;
      });
      setTranscribedMap((prev) => ({ ...prev, [index]: true }));
    } catch (e) {
      if (generation === generationRef.current) setErrorMsg(e.message);
    } finally {
      if (generation === generationRef.current) setTranscribingIdx(null);
    }
  };

  const handleSaveAttempt = async () => {
    const attempt = activeAttemptRef.current;
    if (!attempt || saving || transcribingIdx !== null) return;
    const isVideo = attempt.preset.modality === 'video';
    setSaving(true);
    setErrorMsg('');
    const generation = generationRef.current;
    try {
      const useAi = Boolean(status.ai_feedback && useAiFeedback);
      const submitted = responsesRef.current.map((response, i) => ({
        text: response.text,
        elapsed_seconds: response.elapsed_seconds,
        ended_by: response.ended_by,
        ...(isVideo && transcriptWords[i] ? { words: transcriptWords[i] } : {}),
      }));
      let transcriptionError;
      if (useAi && isVideo) {
        const transcriptions = await Promise.allSettled(submitted.map(async (response, index) => {
          const clip = clipsRef.current[index];
          const audio = clip?.audio;
          if (response.text.trim() || (!audio && !clip?.url)) return;
          if (!audio || !status.transcription) {
            throw new Error(`Enter a transcript for answer ${index + 1} or choose self-review.`);
          }
          const transcript = await api('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': audio.type || 'audio/webm' },
            body: audio,
          });
          if (!transcript.text.trim()) {
            throw new Error(`No speech was recognized in answer ${index + 1}. Enter a transcript or choose self-review.`);
          }
          submitted[index] = { ...response, text: transcript.text, words: transcript.words };
        }));
        transcriptionError = transcriptions.find((result) => result.status === 'rejected')?.reason;
      }
      if (generation !== generationRef.current) return;
      responsesRef.current = submitted;
      setResponses(submitted);
      setTranscriptWords(submitted.map((response) => response.words));
      if (transcriptionError) throw transcriptionError;
      const payload = {
        preset_id: attempt.preset.id,
        prompt_id: attempt.prompt.id,
        responses: submitted,
        ai_feedback: useAi,
      };
      const savedReport = await api('/api/attempts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (generation !== generationRef.current) return;
      if (savedReport.preset_id !== payload.preset_id || savedReport.prompt_id !== payload.prompt_id
        || savedReport.responses?.length !== submitted.length
        || !savedReport.responses.every((response, i) => response.text === submitted[i].text)) {
        throw new Error('The saved review did not match this attempt. Your answer is still on this screen.');
      }
      playbackReportIdRef.current = isVideo ? savedReport.id : null;
      setReport(savedReport);
      stageRef.current = 'report';
      setStage('report');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      if (generation === generationRef.current) setErrorMsg(e.message);
    } finally {
      if (generation === generationRef.current) setSaving(false);
    }
  };

  const openHistory = async () => {
    cleanupMediaAndTimers(true);
    setErrorMsg('');
    setPool('mixed');
    stageRef.current = 'history';
    setStage('history');
    try {
      const items = await api('/api/history');
      setHistoryItems(items);
    } catch (e) {
      setErrorMsg(e.message);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const deleteHistoryItem = async (id) => {
    if (!window.confirm('Delete this saved practice?')) return;
    try {
      await api(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const items = await api('/api/history');
      setHistoryItems(items);
    } catch (e) {
      setErrorMsg(e.message);
    }
  };

  const clearAllHistory = async () => {
    if (!window.confirm('Delete all saved practice history?')) return;
    try {
      await api('/api/history', { method: 'DELETE' });
      setHistoryItems([]);
    } catch (e) {
      setErrorMsg(e.message);
    }
  };

  const renderProvenance = (p = promptData) => {
    if (!p) return null;
    const label = PROVENANCE_LABELS[p.provenance] || p.provenance;
    return (
      <span className="provenance-inline">
        {label}
        {p.recycled ? ' · Repeated after pool exhaustion' : ''}
        {p.source_url ? (
          <>
            {' · '}
            <a href={p.source_url} target="_blank" rel="noopener noreferrer">
              {p.source_label || 'Question source'} ↗
            </a>
          </>
        ) : null}
      </span>
    );
  };

  const inActiveDrill =
    stage === 'check' ||
    stage === 'review' ||
    stage === 'prep' ||
    stage === 'answer' ||
    stage === 'finishing' ||
    stage === 'reviewAnswer' ||
    stage === 'untimed';

  const activeIndex = Math.max(
    0,
    presets.findIndex((p) => p.id === selected?.id)
  );

  const scrollToSection = (id) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className={`wise-app-shell stage-${stage}`} ref={setupRootRef}>
      {/* =========================================================
          WISE NAVIGATION BAR
         ========================================================= */}
      <header className="top wise-navbar">
        <div className="wise-navbar-inner">
          <div className="wise-nav-left">
            <a
              className="brand wise-brand-link"
              href={inActiveDrill ? undefined : '/'}
              onClick={(e) => {
                e.preventDefault();
                if (inActiveDrill) {
                  if (
                    window.confirm(
                      'Leave this drill? Your current recording and unsaved progress will be discarded.'
                    )
                  ) {
                    goHomeSetup();
                  }
                } else {
                  goHomeSetup();
                }
              }}
            >
              <svg className="wise-flag-icon" viewBox="0 0 28 24" fill="none" aria-hidden="true">
                <path
                  d="M6.5 2L2.5 11.5H12.5L9.5 22L25.5 9.5H15L18.5 2H6.5Z"
                  fill="currentColor"
                />
              </svg>
              <span className="wise-brand-text">SHUVIDEO</span>
            </a>

            {stage === 'setup' && (
              <div className="wise-nav-pills">
                <button
                  type="button"
                  className="wise-nav-pill active"
                  onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                >
                  Personal Studio
                </button>
                <button
                  type="button"
                  className="wise-nav-pill"
                  onClick={() => scrollToSection('formats-section')}
                >
                  8 Formats
                </button>
                <button
                  type="button"
                  className="wise-nav-pill"
                  onClick={() => scrollToSection('how-it-works')}
                >
                  How it works
                </button>
                <button
                  type="button"
                  className="wise-nav-pill"
                  onClick={() => scrollToSection('rubrics-section')}
                >
                  Rubrics
                </button>
              </div>
            )}
          </div>

          <div className="wise-nav-right">
            {!inActiveDrill && (
              <button
                type="button"
                id="historyLink"
                className="text-button wise-btn-pill-secondary"
                onClick={openHistory}
              >
                History <span aria-hidden="true">↗</span>
              </button>
            )}
            {stage === 'setup' && selected && (
              <button
                type="button"
                className="wise-btn-pill-accent"
                onClick={() => beginSession(false)}
              >
                Start practice
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="app">
        {stage === 'loading' && (
          <div className="loading">Opening your practice studio…</div>
        )}

        {/* =========================================================
            STAGE: SETUP (WISE HERO + 3D PARALLAX + CALCULATOR + SECTIONS)
           ========================================================= */}
        {stage === 'setup' && (
          <div className="wise-landing">
            {/* 1. WISE FOREST GREEN HERO + INTEGRATED 3D PARALLAX SCENE + CALCULATOR CARD */}
            <section className="wise-hero-section">
              <WiseParallax3DCanvas activeIndex={activeIndex} />

              <div className="wise-hero-container">
                {/* Left Column: WiseSans Display Headline + Quick Pills */}
                <div className="wise-hero-copy">
                  <div className="wise-eyebrow-pill">
                    <span className="wise-live-dot" />
                    <span>ADMISSIONS INTERVIEW STUDIO · CANADA</span>
                  </div>

                  <h1 className="wise-display-h1">
                    PRACTICE YOUR
                    <br />
                    <span className="wise-highlight-lime">ADMISSIONS</span>
                    <br />
                    INTERVIEW.
                  </h1>

                  <p className="wise-hero-lead">
                    Practice video and written questions for McMaster, U of T,
                    Waterloo, Queen’s and Western in a private local studio.
                    Timed practice and instant local video playback.
                  </p>

                  {/* Quick School Selector Pills */}
                  <div className="wise-quick-school-row" role="group" aria-label="Quick format selector">
                    {presets.map((p) => {
                      const active = p.id === selected?.id;
                      const badge = SCHOOL_BADGES[p.school] || {
                        code: 'UNI',
                        color: '#163300',
                        bg: '#9fe870',
                      };
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`wise-school-chip ${active ? 'active' : ''}`}
                          onClick={() => setSelected(p)}
                        >
                          <span
                            className="wise-school-avatar"
                            style={{ background: badge.bg, color: badge.color }}
                          >
                            {badge.code}
                          </span>
                          <span>{p.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Wise Trust Callout Bar */}
                  <div className="wise-hero-trust-row">
                    <div className="wise-trust-item">
                      <span className="wise-trust-icon">✓</span>
                      <span>8 verified &amp; practice university formats</span>
                    </div>
                    <div className="wise-trust-item">
                      <span className="wise-trust-icon">🔒</span>
                      <span>On-device video playback</span>
                    </div>
                  </div>
                </div>

                {/* Right Column: Wise Transfer-Calculator-Style Session Configurator Card */}
                {selected && (
                  <section className="wise-calculator-card" id="details">
                    <div className="wise-calc-top-header">
                      <span className="wise-calc-tag">YOUR SESSION CONFIGURATOR</span>
                      <span className="wise-calc-sub">No account required</span>
                    </div>

                    {/* Wise Chunky Input Box 1: Format Selector */}
                    <div className="wise-input-box">
                      <label className="wise-input-label" htmlFor="presetSelect">
                        University format
                      </label>
                      <div className="wise-input-row">
                        <select
                          id="presetSelect"
                          className="wise-format-select"
                          value={selected.id}
                          onChange={(e) => {
                            const next = presets.find((p) => p.id === e.target.value);
                            if (next) setSelected(next);
                          }}
                        >
                          {presets.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.label} — {p.school} ({p.modality})
                            </option>
                          ))}
                        </select>
                        <span className="wise-currency-pill">
                          <span
                            className="wise-currency-dot"
                            style={{
                              background:
                                SCHOOL_BADGES[selected.school]?.bg || '#9fe870',
                            }}
                          />
                          {selected.modality.toUpperCase()}
                        </span>
                      </div>
                    </div>

                    <h2 className="selected-title wise-calc-selected-title">
                      {selected.label}
                    </h2>
                    <p className="muted wise-calc-school-line">
                      {selected.school} · {selected.program} · {selected.platform}
                    </p>

                    <div className="chips wise-chips-row">
                      <span className="chip">{selected.modality}</span>
                      <span className="chip">
                        {selected.timing_status === 'verified'
                          ? 'Verified timing'
                          : 'Practice timing'}
                      </span>
                      <span className="chip">
                        {selected.response_mode === 'single'
                          ? 'One answer'
                          : 'Two answers'}
                      </span>
                    </div>

                    {/* Wise Fee-Timeline Style Breakdown Rail */}
                    <div className="wise-breakdown-rail">
                      <div className="wise-rail-item">
                        <span className="wise-rail-bullet" />
                        <span className="wise-rail-key">Preparation time</span>
                        <strong className="wise-rail-val">
                          {selected.prep_seconds === null
                            ? 'Open review'
                            : selected.prep_seconds === 0
                            ? 'Included in answer time'
                            : fmt(selected.prep_seconds)}
                        </strong>
                      </div>

                      <div className="wise-rail-item">
                        <span className="wise-rail-bullet" />
                        <span className="wise-rail-key">Answer clock</span>
                        <strong className="wise-rail-val">
                          {fmt(selected.answer_seconds)}
                          {selected.response_mode === 'sequential'
                            ? ' per answer'
                            : selected.response_mode === 'shared'
                            ? ' shared'
                            : ''}
                          {selected.word_limit
                            ? ` · ${selected.word_limit} words maximum`
                            : ''}
                        </strong>
                      </div>

                      <div className="wise-rail-item">
                        <span className="wise-rail-bullet wise-rail-bullet-highlight" />
                        <span className="wise-rail-key">Format note</span>
                        <span className="wise-rail-note">{selected.notes}</span>
                      </div>
                    </div>

                    {selected.source_url && (
                      <p className="source wise-source-row">
                        <a
                          href={selected.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Timing source ↗
                        </a>
                      </p>
                    )}

                    {/* Wise Chunky Input Box 2: Question Collection */}
                    <label className="field wise-input-box wise-pool-box">
                      <span className="wise-input-label">Question collection</span>
                      <select
                        id="pool"
                        value={pool}
                        onChange={(e) => setPool(e.target.value)}
                      >
                        <option value="mixed">Mixed questions</option>
                        <option value="published" disabled={!publishedAvailable}>
                          {publishedAvailable
                            ? 'Published questions'
                            : 'Published questions (none available)'}
                        </option>
                        <option value="original">Original practice questions</option>
                      </select>
                    </label>

                    <p className="note wise-calc-disclaimer">
                      Published material is attributed. Original questions are
                      independent practice drills. Finish and save a drill to
                      advance through the collection.
                    </p>

                    {errorMsg && (
                      <div id="error" className="error" role="alert">
                        {errorMsg}
                      </div>
                    )}

                    <div className="wise-calc-actions">
                      <button
                        type="button"
                        id="start"
                        className="primary full wise-btn-primary-large"
                        onClick={() => beginSession(false)}
                      >
                        Continue to practice <span aria-hidden="true">→</span>
                      </button>

                      <button
                        type="button"
                        id="untimed"
                        className="text-button wise-btn-untimed-large"
                        onClick={() => beginSession(true)}
                      >
                        Practice with text, untimed →
                      </button>
                    </div>
                  </section>
                )}
              </div>
            </section>

            {/* 2. PARALLAX SCROLL SECTION: ALL 8 UNIVERSITY FORMATS (.setup / .programs) */}
            <section id="formats-section" className="wise-section wise-formats-section">
              <div className="wise-container">
                <div className="wise-section-header" data-parallax-speed="0.06">
                  <span className="wise-kicker">CHOOSE YOUR PRACTICE FORMAT</span>
                  <h2 className="wise-display-h2">
                    BUILT FOR EVERY SUPPLEMENTAL APPLICATION
                  </h2>
                  <p className="wise-section-sub">
                    Select any program below to load its verified countdown timer,
                    response structure and practice review criteria.
                  </p>
                </div>

                <div className="setup wise-setup-grid">
                  <section className="panel wise-programs-panel" data-parallax-speed="0.04">
                    <div className="panel-head">
                      <h2>Choose your practice</h2>
                      <span className="label">8 Formats</span>
                    </div>
                    <div className="programs">
                      {presets.map((p) => {
                        const isActive = p.id === selected?.id;
                        const badge = SCHOOL_BADGES[p.school] || {
                          code: 'UNI',
                          color: '#163300',
                          bg: '#9fe870',
                        };
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`program wise-program-row ${
                              isActive ? 'active' : ''
                            }`}
                            data-id={p.id}
                            aria-pressed={isActive}
                            onClick={() => setSelected(p)}
                          >
                            <span className="wise-program-left">
                              <span
                                className="wise-program-avatar"
                                style={{
                                  background: badge.bg,
                                  color: badge.color,
                                }}
                              >
                                {badge.code}
                              </span>
                              <span>
                                <strong>{p.label}</strong>
                                <small>
                                  {p.school} · {p.program}
                                </small>
                              </span>
                            </span>
                            <span className="wise-program-right">
                              <span className="wise-program-clock">
                                {fmt(p.answer_seconds)}
                              </span>
                              <span className="arrow">↗</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Right Column: Live Rubric & Format Deep-Dive Card with Parallax */}
                  {selected && (
                    <section
                      id="rubrics-section"
                      className="panel wise-rubric-showcase-panel"
                      data-parallax-speed="0.09"
                    >
                      <div className="panel-head">
                        <span className="label">Evaluation criteria</span>
                        <span className="wise-platform-pill">
                          {selected.platform}
                        </span>
                      </div>

                      <h3 className="wise-rubric-title">
                        What {selected.school} looks for in {selected.label}
                      </h3>
                      <p className="muted">
                        After recording or writing your answer, you will review
                        your response using practice criteria tailored to each question:
                      </p>

                      <div className="wise-criteria-cards">
                        {selected.criteria.map((c, idx) => (
                          <div key={c.label} className="wise-criterion-card">
                            <span className="wise-criterion-num">
                              0{idx + 1}
                            </span>
                            <div>
                              <strong>{c.label}</strong>
                              <p>{c.guidance}</p>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="wise-rubric-cta-bar">
                        <button
                          type="button"
                          className="wise-btn-pill-accent"
                          onClick={() => beginSession(false)}
                        >
                          Start {selected.label} drill →
                        </button>
                        <button
                          type="button"
                          className="wise-btn-pill-outline"
                          onClick={() => beginSession(true)}
                        >
                          Open untimed text
                        </button>
                      </div>
                    </section>
                  )}
                </div>
              </div>
            </section>

            {/* 3. WISE 3-STEP PARALLAX SECTION ("HOW TO PRACTICE FROM START TO FINISH") */}
            <section id="how-it-works" className="wise-section wise-steps-section">
              <div className="wise-container">
                <h2 className="wise-display-h2 wise-center-h2" data-parallax-speed="0.05">
                  HOW TO PRACTICE IN 3 SIMPLE STEPS
                </h2>

                <div className="wise-steps-grid">
                  <div className="wise-step-card" data-parallax-speed="0.03">
                    <div className="wise-step-badge">1</div>
                    <h3>Pick your format</h3>
                    <p>
                      Choose McMaster, U of T, Waterloo, Queen’s BHSc, or
                      Western Casper. Video drills start with a camera and microphone check.
                      Written drills open the timed editor.
                    </p>
                  </div>

                  <div className="wise-step-card wise-step-card-lime" data-parallax-speed="0.08">
                    <div className="wise-step-badge">2</div>
                    <h3>Complete the real countdown drill</h3>
                    <p>
                      Preparation transitions automatically into recording or
                      writing. Casper drills simulate the 30-second scenario
                      reflection followed by sequential video or shared typed
                      clocks.
                    </p>
                  </div>

                  <div className="wise-step-card" data-parallax-speed="0.12">
                    <div className="wise-step-badge">3</div>
                    <h3>Review your answer</h3>
                    <p>
                      Replay a video take or read your written response. Review your
                      content against the question, and save the attempt to local history.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* =========================================================
            STAGE: DEVICE CHECK (Camera & Microphone Preview + Mic Meter)
           ========================================================= */}
        {stage === 'check' && (
          <div className="workspace narrow">
            <button type="button" className="back" id="back" onClick={goHomeSetup}>
              ← Back to setup
            </button>
            <div className="eyebrow">Before you begin · {selected?.label}</div>
            <h1 className="wise-stage-h1">CHECK YOUR SETUP.</h1>
            <p className="intro">
              Allow camera and microphone access to record locally. The question
              appears after you continue.
            </p>

            <div className="camera">
              <div className="camera-bar">
                <span>
                  <span className="status-dot" />
                  DEVICE CHECK
                </span>
                <span>LIVE PREVIEW</span>
              </div>
              {!deviceReady && (
                <div className="camera-placeholder">
                  Waiting for camera permission
                </div>
              )}
              <video ref={previewVideoRef} id="preview" autoPlay playsInline muted />
              {deviceReady && (
                <div className="mic-meter-overlay" aria-label="Microphone input level">
                  <span className="mic-meter-label">MIC LEVEL</span>
                  <div className="mic-meter-track">
                    <div
                      className="mic-meter-fill"
                      style={{ width: `${micLevel}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <p id="deviceStatus" className="note">
              {deviceStatusText}
            </p>

            {errorMsg && (
              <div id="error" className="error" role="alert">
                {errorMsg}
              </div>
            )}

            <div className="button-row">
              <button
                type="button"
                id="continue"
                className="primary"
                disabled={!deviceReady}
                onClick={() => startDrill(selected, promptData)}
              >
                Start practice →
              </button>
              <button
                type="button"
                id="retry"
                className="secondary"
                onClick={() => runDeviceCheck(selected, promptData)}
              >
                Retry devices
              </button>
              <button
                type="button"
                id="fallback"
                className="text-button"
                onClick={() => {
                  cleanupMediaAndTimers(false);
                  stageRef.current = 'untimed';
                  setStage('untimed');
                }}
              >
                Use untimed text instead
              </button>
            </div>
          </div>
        )}

        {/* =========================================================
            STAGE: TIMED DRILL (OPEN REVIEW / PREP / ANSWER)
           ========================================================= */}
        {(stage === 'review' ||
          stage === 'prep' ||
          stage === 'answer' ||
          stage === 'finishing') &&
          selected &&
          promptData && (
            <div className="workspace">
              <button
                type="button"
                id="leave"
                className="back"
                onClick={() => {
                  if (
                    window.confirm(
                      'Leave this drill? Your current recording will be discarded.'
                    )
                  ) {
                    goHomeSetup();
                  }
                }}
              >
                ← Leave practice
              </button>

              <div className="stage-head">
                <div>
                  <div className="eyebrow">
                    {selected.label} ·{' '}
                    {stage === 'prep'
                      ? 'Preparation'
                      : stage === 'review'
                      ? 'Open review'
                      : `Answer ${
                          selected.response_mode === 'sequential'
                            ? part + 1
                            : 'time'
                        }`}
                  </div>
                  <h1 className="wise-stage-h1">
                    {stage === 'prep'
                      ? 'TAKE A MOMENT.'
                      : stage === 'review'
                      ? 'REVIEW THE QUESTION.'
                      : selected.modality === 'video'
                      ? 'YOUR ANSWER.'
                      : 'YOUR RESPONSE.'}
                  </h1>
                </div>
                {selected.modality !== 'video' && stage !== 'review' && (
                  <div
                    className={`counter ${remainSeconds <= 10 ? 'warning' : ''}`}
                    aria-label="Time remaining"
                  >
                    {fmt(remainSeconds)}
                  </div>
                )}
              </div>

              {selected.modality === 'video' && (
                <div
                  className={`camera ${stage === 'answer' ? 'recording' : ''}`}
                >
                  <div className="camera-bar">
                    <span>
                      <span className="status-dot" />
                      {stage === 'answer'
                        ? 'RECORDING'
                        : stage === 'prep'
                        ? 'PREPARATION'
                        : 'READY'}
                    </span>
                    {stage !== 'review' && (
                      <span
                        className={`counter ${
                          remainSeconds <= 10 ? 'warning' : ''
                        }`}
                        aria-label="Time remaining"
                      >
                        {fmt(remainSeconds)}
                      </span>
                    )}
                  </div>
                  <video ref={liveVideoRef} id="live" autoPlay muted playsInline />
                </div>
              )}

              <div className="prompt-card">
                {promptData.recycled && (
                  <p className="note">
                    This question is repeated because you completed the
                    collection.
                  </p>
                )}
                <div className="label">
                  {stage === 'prep' && promptData.scenario
                    ? 'Scenario'
                    : stage === 'prep'
                    ? 'Question'
                    : 'Your prompt'}
                </div>
                <h2>
                  {stage === 'prep' && promptData.scenario
                    ? promptData.scenario
                    : stage === 'prep'
                    ? promptData.questions[0]
                    : promptData.scenario || promptData.questions[0]}
                </h2>
                {stage === 'answer' &&
                  promptData.scenario &&
                  selected.response_mode === 'sequential' && (
                    <p className="sequential-subquestion">
                      {promptData.questions[part]}
                    </p>
                  )}
              </div>

              {stage === 'answer' && selected.modality !== 'video' && (
                <div className="panel written-stage-panel">
                  {promptData.questions.map((q, i) => (
                    <div key={i} className="written-question-block">
                      <label className="field">
                        <span>{promptData.scenario ? q : 'Your answer'}</span>
                        <textarea
                          data-answer={i}
                          spellCheck="false"
                          autoCorrect="off"
                          autoCapitalize="off"
                          autoComplete="off"
                          value={responses[i]?.text || ''}
                          onChange={(e) => handleTextChange(i, e.target.value)}
                        />
                      </label>
                      <div className="wordcount" id={`wc${i}`}>
                        {countWords(responses[i]?.text || '')} words
                        {selected.word_limit
                          ? ` / ${selected.word_limit} maximum`
                          : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {errorMsg && (
                <div id="error" className="error" role="alert">
                  {errorMsg}
                </div>
              )}

              <div className="controls">
                <span className="note">
                  {stage === 'prep'
                    ? 'Your answer begins automatically when preparation ends.'
                    : stage === 'review'
                    ? 'Start when you are ready.'
                    : 'Your answer ends when the timer runs out.'}
                </span>

                {stage === 'review' && (
                  <button
                    type="button"
                    className="primary"
                    id="go"
                    onClick={() => startAnswerStage(selected, promptData)}
                  >
                    Start answer →
                  </button>
                )}

                {stage === 'prep' && promptData.scenario && (
                  <button
                    type="button"
                    className="secondary"
                    id="skip"
                    onClick={() => {
                      clearInterval(tickRef.current);
                      startAnswerStage(selected, promptData);
                    }}
                  >
                    Start questions
                  </button>
                )}

                {stage === 'answer' && (
                  <button
                    type="button"
                    className="secondary"
                    id="finish"
                    onClick={() => finishAnswer('user', selected, promptData)}
                  >
                    {selected.modality === 'written' ? 'Submit written answer' : 'Finish answer early'}
                  </button>
                )}
              </div>
            </div>
          )}

        {/* =========================================================
            STAGE: REVIEW ANSWER / UNTIMED PRACTICE
           ========================================================= */}
        {(stage === 'reviewAnswer' || stage === 'untimed') &&
          selected &&
          promptData && (
            <div className="workspace">
              <button
                type="button"
                id="leave"
                className="back"
                onClick={() => {
                  if (
                    window.confirm(
                      'Leave this drill? Your current recording and unsaved text will be discarded.'
                    )
                  ) {
                    goHomeSetup();
                  }
                }}
              >
                ← Back to setup
              </button>

              <div className="eyebrow">
                {stage === 'untimed' ? 'Open practice' : 'Drill complete'}
              </div>
              <h1 className="wise-stage-h1">
                {stage === 'untimed'
                  ? 'WRITE AT YOUR OWN PACE.'
                  : 'REVIEW YOUR RESPONSE.'}
              </h1>
              <p className="intro">
                {stage === 'untimed'
                  ? 'Use the space below to practice without a timer.'
                  : selected.modality === 'written'
                  ? 'Review the answer you submitted under the timer. Your practice feedback focuses on what your ideas communicate.'
                  : 'Replay your recording and add or edit a transcript for feedback. Recordings remain in this browser for this drill.'}
              </p>

              <div className="prompt-card">
                <div className="label">Your prompt</div>
                {promptData.scenario && <p>{promptData.scenario}</p>}
                {promptData.questions.map((q, i) => (
                  <p key={i}>
                    <strong>
                      {promptData.questions.length > 1 ? `${i + 1}. ` : ''}
                      {q}
                    </strong>
                  </p>
                ))}
                <div className="source">{renderProvenance(promptData)}</div>
              </div>

              <div className="result-grid" style={{ marginTop: '20px' }}>
                {responses.map((r, i) => (
                  <section key={i} className="panel">
                    <div className="label">Response {i + 1}</div>
                    {selected.modality === 'video' && clips[i]?.url && (
                      <video controls playsInline src={clips[i].url} />
                    )}
                    <label className="field">
                      <span>
                        {selected.modality === 'video'
                          ? 'Transcript'
                          : 'Your response'}
                        {responses.length > 1 ? ` ${i + 1}` : ''}
                      </span>
                      <textarea
                        data-answer={i}
                        spellCheck="false"
                        autoCorrect="off"
                        autoCapitalize="off"
                        autoComplete="off"
                        value={r.text}
                        readOnly={selected.modality === 'written' && stage === 'reviewAnswer'}
                        disabled={saving || transcribingIdx === i}
                        onChange={(e) => handleTextChange(i, e.target.value)}
                      />
                    </label>
                    <div className="wordcount" id={`wc${i}`}>
                      {countWords(r.text)} words
                      {selected.word_limit
                        ? ` / ${selected.word_limit} maximum`
                        : ''}
                    </div>
                    {selected.modality === 'video' && clips[i]?.audio && status.transcription && (
                      <button
                        type="button"
                        className="secondary transcribe"
                        data-index={i}
                        disabled={saving || transcribingIdx !== null || transcribedMap[i]}
                        onClick={() => handleTranscribe(i)}
                      >
                        {transcribingIdx === i
                          ? 'Transcribing…'
                          : transcribedMap[i]
                          ? 'Transcript ready'
                          : status.transcription_provider === 'deepgram'
                          ? 'Transcribe now with Deepgram'
                          : 'Transcribe locally'}
                      </button>
                    )}
                  </section>
                ))}
              </div>

              <p className="note" style={{ marginTop: '18px' }}>
                {selected.modality === 'written'
                  ? 'ShuVideo doesn’t deduct for typos or grammar. '
                  : status.transcription_provider === 'deepgram'
                  ? 'Deepgram transcribes audio when you select Transcribe now or when AI analysis needs a transcript. '
                  : status.transcription
                  ? 'Local transcription is available when requested.'
                  : 'Optional local transcription requires faster-whisper and a downloaded model; you can always type or paste a transcript.'}{' '}
                {status.feedback_provider === 'opencode_go'
                  ? 'Analyze & save uses OpenCode Go to review your response text. '
                  : status.ai_feedback
                  ? 'Local AI feedback is available.'
                  : 'Optional AI feedback requires a configured local Ollama model.'}{' '}
                Feedback is for practice and does not predict admission.
              </p>

              {status.ai_feedback && (
                <label className="ai-checkbox-row">
                  <input
                    type="checkbox"
                    id="ai"
                    checked={!useAiFeedback}
                    disabled={saving}
                    onChange={(e) => setUseAiFeedback(!e.target.checked)}
                  />{' '}
                  Save with self-review only
                </label>
              )}

              {errorMsg && (
                <div id="error" className="error" role="alert">
                  {errorMsg}
                </div>
              )}

              <div className="controls">
                <span className="note">
                  {selected.modality === 'written'
                    ? 'Saving stores your written response and feedback on this computer.'
                    : 'Saving stores your transcript and feedback on this computer. Video stays in this browser for this drill.'}
                </span>
                <button
                  type="button"
                  id="save"
                  className="primary"
                  disabled={saving || transcribingIdx !== null}
                  onClick={handleSaveAttempt}
                >
                  {saving ? 'Working on your review…' : useAiFeedback && status.ai_feedback ? 'Analyze & save' : 'Save for self-review'}
                </button>
              </div>
            </div>
          )}

        {/* =========================================================
            STAGE: REPORT (Self-Review & Local AI Feedback)
           ========================================================= */}
        {stage === 'report' && report && (
          <div className="workspace">
            <button
              type="button"
              id="home"
              className="back"
              onClick={goHomeSetup}
            >
              ← Practice again
            </button>

            <div className="eyebrow">
              Practice review · {report.preset_label}
            </div>
            <h1 className="wise-stage-h1">Your practice review</h1>
            <PracticeScorecard report={report} cloudVoice={status.voice_debrief} />

            <div className="result-grid">
              <section className="panel">
                <div className="label">
                  {(report.modality || presets.find((preset) => preset.id === report.preset_id)?.modality) === 'written'
                    ? 'Your submitted writing'
                    : 'Your response'}
                </div>
                {report.responses.map((x, i) => (
                  <div key={i} className="criteria">
                    <strong>Answer {i + 1}</strong>
                    {playbackReportIdRef.current === report.id && clips[i]?.url && (
                      <video controls playsInline src={clips[i].url} />
                    )}
                    <p>
                      {x.text ? (
                        x.text
                      ) : (
                        <span className="muted">No text provided.</span>
                      )}
                    </p>
                    <span className="small muted">
                      {x.metrics.word_count} words
                      {x.metrics.wpm ? ` · ${x.metrics.wpm} words/min` : ''}
                      {x.metrics.filler_count != null
                        ? ` · ${x.metrics.filler_count} fillers`
                        : ''}
                      {x.metrics.pauses != null
                        ? ` · ${x.metrics.pauses} pauses`
                        : ''}
                    </span>
                  </div>
                ))}
              </section>

              <section className="panel">
                <div className="label">
                  {report.feedback_mode === 'opencode_go_ai'
                    ? 'Gemini 4 Argon feedback'
                    : report.feedback_mode === 'groq_ai'
                    ? 'Groq AI feedback'
                    : report.feedback_mode === 'local_ai'
                    ? 'Local AI feedback'
                    : 'Self-review guide'}
                </div>
                <h2>Consider your answer</h2>
                {report.criteria.map((c, idx) => (
                  <div key={idx} className="criteria">
                    <div className="criteria-head-row">
                      <strong>
                        {report.prompt.questions.length > 1 && c.question_number
                          ? `Question ${c.question_number} · `
                          : ''}
                        {c.label}
                      </strong>
                      <span className={`status-pill status-${c.status}`}>
                        {Number.isInteger(c.level) ? `${c.level}/4` : c.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p>{c.feedback || c.guidance}</p>
                    {c.asks?.length > 0 && (
                      <details className="practice-method">
                        <summary>What this question asks</summary>
                        <ul>{c.asks.map((ask) => <li key={ask}>{ask}</li>)}</ul>
                      </details>
                    )}
                    {c.evidence && (
                      <p className="small muted">“{c.evidence}”</p>
                    )}
                    {c.coverage_cap && <p className="note">Limited to 2/4 because full question coverage could not be verified.</p>}
                    {c.next_step && <p className="small"><strong>Try</strong> {c.next_step}</p>}
                  </div>
                ))}
                <hr className="rule" />
                <strong>Try next</strong>
                <ul>
                  {(report.next_steps?.length
                    ? report.next_steps
                    : [
                        report.criteria[0]?.guidance ||
                          'Review your response against the criteria.',
                      ]
                  ).map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ul>
                {report.feedback_note && (
                  <p className="note">{report.feedback_note}</p>
                )}
              </section>
            </div>

            <div className="prompt-card">
              <div className="label">Prompt</div>
              {report.prompt.scenario && <p>{report.prompt.scenario}</p>}
              {report.prompt.questions.map((q, idx) => (
                <p key={idx}>{q}</p>
              ))}
              <div className="source">
                {renderProvenance(report.prompt)}
                {selected?.source_url && (
                  <>
                    {' · '}
                    <a
                      href={selected.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Timing source ↗
                    </a>
                  </>
                )}
              </div>
            </div>

            {status.argon_chat && <ReviewChat key={report.id} reportId={report.id} />}

            <div className="practice-report-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => beginSession(false, presets.find((preset) => preset.id === report.preset_id), report.prompt)}
              >
                Retry this question
              </button>
              <button
                type="button"
                id="next"
                className="primary"
                onClick={() => beginSession(false)}
              >
                Next question →
              </button>
            </div>
          </div>
        )}

        {/* =========================================================
            STAGE: HISTORY (SQLite Saved Attempts)
           ========================================================= */}
        {stage === 'history' && (
          <div className="workspace narrow">
            <button
              type="button"
              id="home"
              className="back"
              onClick={goHomeSetup}
            >
              ← Back to practice
            </button>
            <div className="eyebrow">Saved on this device</div>
            <h1 className="wise-stage-h1">YOUR HISTORY.</h1>
            <p className="intro">
              Review or delete your saved text and feedback. Recordings are
              never saved here.
            </p>

            {errorMsg && (
              <div id="error" className="error" role="alert">
                {errorMsg}
              </div>
            )}

            <div className="panel">
              {historyItems.length > 0 ? (
                historyItems.map((r) => (
                  <div key={r.id} className="history-item">
                    <div>
                      <strong>{r.preset_label}</strong>
                      <div className="small muted">
                        {new Date(r.created_at).toLocaleString()} ·{' '}
                        {r.word_count} words
                      </div>
                    </div>
                    <div className="button-row">
                      <button
                        type="button"
                        className="secondary view"
                        data-id={r.id}
                        onClick={() => {
                          const foundPreset = presets.find(
                            (p) => p.id === r.preset_id
                          );
                          if (foundPreset) setSelected(foundPreset);
                          setReport(r);
                          stageRef.current = 'report';
                          setStage('report');
                        }}
                      >
                        View
                      </button>
                      <button
                        type="button"
                        className="text-button delete"
                        data-id={r.id}
                        onClick={() => deleteHistoryItem(r.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="muted">No saved practice yet.</p>
              )}
            </div>

            {historyItems.length > 0 && (
              <p style={{ marginTop: '20px' }}>
                <button
                  type="button"
                  id="clear"
                  className="danger"
                  onClick={clearAllHistory}
                >
                  Delete all history
                </button>
              </p>
            )}
          </div>
        )}
      </main>

      <footer className="wise-footer">
        <div className="wise-footer-inner">
          <div className="wise-footer-left">
            <strong>SHUVIDEO · INTERVIEW PRACTICE STUDIO</strong>
            <span>McMaster · U of T · Waterloo · Queen’s BHSc · Western Casper</span>
          </div>
          <span>Saved history is stored on this computer.</span>
        </div>
      </footer>
    </div>
  );
}
