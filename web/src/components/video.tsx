"use client";

import { useState } from "react";

/** Lazy video: shows a light placeholder until clicked (lite-youtube pattern), so nothing loads up front. */
function youtubeId(url: string): string | undefined {
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/);
  return m?.[1];
}

export function Video({ url, title }: { url: string; title: string }) {
  const [play, setPlay] = useState(false);
  if (!url)
    return (
      <div className="card grid aspect-video place-items-center p-6 text-center">
        <div>
          <p className="font-display text-lg">{title}</p>
          <p className="mt-1 text-sm text-muted">Video coming soon.</p>
        </div>
      </div>
    );
  const id = youtubeId(url);
  if (id) {
    return play ? (
      <iframe
        className="aspect-video w-full rounded-2xl border hairline"
        src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
        title={title}
        allow="autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
      />
    ) : (
      <button
        type="button"
        onClick={() => setPlay(true)}
        className="group relative block aspect-video w-full overflow-hidden rounded-2xl border hairline"
        aria-label={`Play video: ${title}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt="" loading="lazy" className="h-full w-full object-cover opacity-80 transition group-hover:opacity-100" />
        <span className="absolute inset-0 m-auto grid h-16 w-16 place-items-center rounded-full bg-mint text-bg shadow-xl">▶</span>
        <span className="absolute bottom-3 left-3 rounded bg-bg/80 px-2 py-1 text-sm">{title}</span>
      </button>
    );
  }
  return <video className="aspect-video w-full rounded-2xl border hairline" src={url} controls preload="none" title={title} />;
}
