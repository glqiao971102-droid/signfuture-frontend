"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./AdminCrmIcons";
import css from "./AdminCrmInbox.module.css";

/**
 * A WhatsApp voice note: play / pause, the real shape of the sound (click or arrow keys to jump), length and speed.
 * The file is read once, when the bubble comes into view, and kept for as long as the page is open: a new message signs
 * new media links for the whole chat, which must neither reload the note nor stop it while it plays.
 */
type Clip = { url: string; bars: number[] | null; seconds: number | null };

const BARS = 48;
const SPEEDS = [1, 1.5, 2];
const clips = new Map<string, Promise<Clip>>();
/** Only one note plays at a time. */
let playing: HTMLAudioElement | null = null;

/** The loudest moment in each slice of the note, 0–1; null when this browser can't decode the file. */
async function measure(file: ArrayBuffer): Promise<Pick<Clip, "bars" | "seconds">> {
  try {
    const sound = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(file);
    const wave = sound.getChannelData(0);
    const slice = Math.max(1, Math.floor(wave.length / BARS));
    const peaks = Array.from({ length: BARS }, (_, i) => {
      let top = 0;
      for (let k = i * slice; k < Math.min(wave.length, (i + 1) * slice); k++) top = Math.max(top, Math.abs(wave[k]));
      return top;
    });
    const loudest = Math.max(...peaks, 0.01);
    return { bars: peaks.map((p) => p / loudest), seconds: sound.duration };
  } catch {
    return { bars: null, seconds: null };
  }
}

function loadClip(id: string, src: string): Promise<Clip> {
  const known = clips.get(id);
  if (known) return known;
  const clip = (async () => {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const file = await res.blob();
    return { url: URL.createObjectURL(file), ...(await measure(await file.arrayBuffer())) };
  })();
  clips.set(id, clip);
  clip.catch(() => clips.delete(id));
  return clip;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function VoiceNote({ id, src }: { id: string; src: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try { const c = await loadClip(id, src); setClip(c); return c; }
    // Not readable from here (a link of the provider) → let the browser's own player fetch it.
    catch { const c: Clip = { url: src, bars: null, seconds: null }; setClip(c); return c; }
  }, [id, src]);

  useEffect(() => {
    const el = box.current;
    if (!el || clip) return;
    const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { seen.disconnect(); void load(); } });
    seen.observe(el);
    return () => seen.disconnect();
  }, [clip, load]);

  // Leaving the chat stops its note.
  useEffect(() => { const el = audio.current; return () => { el?.pause(); if (playing === el) playing = null; }; }, []);

  const toggle = async () => {
    const el = audio.current;
    if (!el) return;
    if (!el.paused) { el.pause(); return; }
    setFailed(false);
    const c = clip ?? (await load());
    if (el.src !== c.url) el.src = c.url;
    if (playing && playing !== el) playing.pause();
    playing = el;
    el.playbackRate = speed;
    try { await el.play(); }
    catch (e) { if ((e as Error).name !== "AbortError") setFailed(true); }
  };
  const seconds = clip?.seconds ?? length;
  const jump = (to: number) => { setAt(to); if (audio.current) { if (clip && !audio.current.src) audio.current.src = clip.url; audio.current.currentTime = to; } };
  const nextSpeed = () => { const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; setSpeed(s); if (audio.current) audio.current.playbackRate = s; };
  const done = seconds ? at / seconds : 0;

  return (
    <div className={css.voice} ref={box}>
      <button type="button" className={css.voicePlay} onClick={toggle} aria-label={on ? "Pause voice message" : "Play voice message"}>
        <Icon name={on ? "pause" : "play"} size={20} />
      </button>
      <div className={css.voiceWave}>
        {Array.from({ length: BARS }, (_, i) => (
          <i key={i} className={(i + 0.5) / BARS <= done ? css.isPlayed : undefined} style={{ height: `${clip?.bars ? 10 + clip.bars[i] * 90 : 14}%` }} />
        ))}
        <input type="range" min={0} max={seconds || 1} step={0.1} value={Math.min(at, seconds || 1)} disabled={!seconds} onChange={(e) => jump(Number(e.target.value))} aria-label="Position in the voice message" />
      </div>
      <span className={css.voiceTime}>{on || at > 0 ? clock(at) : seconds ? clock(seconds) : "–:––"}</span>
      <button type="button" className={css.voiceSpeed} onClick={nextSpeed} title="Playback speed · 播放速度">{speed}×</button>
      {failed && <span className={css.voiceFail}>Could not play it. Open the chat again to retry.</span>}
      <audio
        ref={audio}
        preload="none"
        onPlay={() => setOn(true)}
        onPause={() => setOn(false)}
        onEnded={() => { setOn(false); setAt(0); }}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration); }}
      />
    </div>
  );
}
