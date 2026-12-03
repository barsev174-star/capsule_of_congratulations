"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./gift-site.module.css";

type Props = { src: string; poster: string; width: number; height: number; label: string };

export function GiftVideo({ src, poster, width, height, label }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [muted, setMuted] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const player = video.current;
    const pause = () => player?.pause();
    const onVisibility = () => { if (document.hidden) pause(); };
    const onPlay = (event: Event) => {
      if (event.target instanceof HTMLMediaElement && event.target !== player) pause();
    };
    document.addEventListener("play", onPlay, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", pause);
    return () => {
      pause();
      document.removeEventListener("play", onPlay, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", pause);
    };
  }, []);

  function play(silent: boolean) {
    const player = video.current;
    if (!player) return;
    player.muted = silent;
    setMuted(silent);
    player.src = src;
    setStarted(true);
    player.focus();
    void player.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) setUnavailable(true);
    });
  }

  return (
    <figure className={styles.videoPlayer} style={{ aspectRatio: `${width} / ${height}` }}>
      <video ref={video} width={width} height={height} poster={poster} controls={started && !unavailable}
        onError={() => setUnavailable(true)} onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
        aria-label={label} tabIndex={started ? 0 : -1} playsInline muted={muted} preload="none" />
      {unavailable && <figcaption role="status">Видео временно недоступно.</figcaption>}
      {!started && !unavailable && (
        <button type="button" className={`slv-button slv-button--primary ${styles.videoPlay}`} onClick={() => play(false)} aria-label="Смотреть короткий ролик со звуком">
          <span aria-hidden="true">▶</span>
        </button>
      )}
      {!unavailable && <button type="button" className={`slv-button slv-button--secondary ${styles.videoSound}`}
        onClick={() => {
          if (!started) play(true);
          else if (video.current) video.current.muted = !video.current.muted;
        }}>
        {!started ? "Смотреть без звука" : muted ? "Включить звук" : "Выключить звук"}
      </button>}
    </figure>
  );
}
