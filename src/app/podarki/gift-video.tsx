"use client";

import { useRef, useState } from "react";
import styles from "./gift-site.module.css";

type Props = { src: string; poster: string; width: number; height: number; label: string };

export function GiftVideo({ src, poster, width, height, label }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);

  const [unavailable, setUnavailable] = useState(false);

  function play() {
    const player = video.current;
    if (!player) return;
    player.src = src;
    player.controls = true;
    setStarted(true);
    player.focus();
    void player.play().catch(() => setUnavailable(true));
  }

  return (
    <figure className={styles.videoPlayer} style={{ aspectRatio: `${width} / ${height}` }}>
      <video ref={video} width={width} height={height} poster={poster} controls={started && !unavailable} onError={() => setUnavailable(true)}
        aria-label={label} tabIndex={started ? 0 : -1} playsInline muted preload="none" />
      {unavailable && <figcaption role="status">Видео временно недоступно.</figcaption>}
      {!started && !unavailable && (
        <button type="button" className={`slv-button slv-button--primary ${styles.videoPlay}`} onClick={play} aria-label="Смотреть короткий ролик">
          <span aria-hidden="true">▶</span>
        </button>
      )}
    </figure>
  );
}
