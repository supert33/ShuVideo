# Version 1 interfaces

All API responses JSON. Use 400 for invalid input, 404 for unknown resource, 409 for reuse conflict if applicable, 413 for limits, 503 for unavailable optional tooling. Error body `{"error":"plain message"}`.

- `GET /api/presets` returns the array from data/presets.json.
- `GET /api/status` returns `{transcription: boolean, ai_feedback: boolean}` describing configured capabilities. Resolve errors with retry or manual fallback rather than claiming setup guarantees.
- `GET /api/prompt?preset_id=ID&pool=mixed|published|original` returns a prompt object with `recycled:boolean`. Exclude completed matching attempts until exhaustion, then allow repeat with indicator. Published includes official_question, official_sample, adapted_sample. Empty pool gives 404.
- `POST /api/transcribe` accepts audio bytes as request body with Content-Type of supported audio/video container, bounded to 10 MB, returns `{text,words:[{word,start,end}]}`. For optional local faster-whisper only.
- `POST /api/attempts` receives `{preset_id,prompt_id,responses:[{text,elapsed_seconds,ended_by:"timer"|"user"|"untimed",words?:[{word,start,end}]}],ai_feedback?:boolean}`. Canonical question/criteria/limits come from server IDs. All parts are required in order and can be empty for auto-submitted answers. `words` optional approximate timing for unchanged transcription. Returns a report `{id,created_at,preset_id,prompt_id,preset_label,prompt,responses,word_count,criteria:[{label,guidance,status:"self_review"|"met"|"partial"|"unmet",evidence?:string,feedback?:string}],next_steps:[string],feedback_mode:"self_review"|"local_ai",feedback_note?:string}`. Each response echoes text, elapsed_seconds, ended_by, words (if supplied), and adds `metrics:{word_count,wpm?:number,filler_count?:number,fillers?:[{word,start}],pauses?:number,opening_latency_seconds?:number,near_cutoff?:boolean}`. Report has no admissions score.
- `GET /api/history` returns latest reports as array, `DELETE /api/history/:id` removes one, `DELETE /api/history` clears all, both return `{ok:true}`.
- Optional untimed textbox/transcript bypass uses the same IDs and answer count, with elapsed_seconds 0 and ended_by untimed. Preserve separate text fields for both Casper answers.

## Content

Presets array objects `{id,school,program,label,platform,modality,prep_seconds,answer_seconds,word_limit,response_mode,timing_status,notes,source_url,criteria:[{label,guidance}]}`. Modality is video/written. prep_seconds null means an open prompt review before manual start. response_mode single/shared/sequential; shared has one timed answer stage with all fields, sequential has a full answer clock per question. Timing status verified/practice. 

Prompts array objects `{id,preset_ids,competency,scenario?,questions,provenance,source_url?,source_label?}`. Provenance official_question, official_sample, adapted_sample, or original. Scenario reflection hides the question list. Source and competency labels during results or prompt selection should not reveal the question before the countdown.
