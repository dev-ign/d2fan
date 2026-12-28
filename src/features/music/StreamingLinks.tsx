import { useRef } from "react";
import type { MusicRelease } from "../../domain/types";
import { getStreamingLinks } from "../../config/streaming";
import { text, useLocale } from "../../hooks/useLocale";
import { analytics } from "../../services/analytics";

export function StreamingLink({
  link,
  release,
  onSelect,
}: {
  link: ReturnType<typeof getStreamingLinks>[number];
  release: MusicRelease;
  onSelect?: () => void;
}) {
  const { t } = useLocale();
  const lastTap = useRef(-Infinity);
  function select(detail: number) {
    onSelect?.();
    // Coalesce double taps on this link only. Native navigation always proceeds.
    if (detail > 0) {
      const now = performance.now();
      if (now - lastTap.current < 350) return;
      lastTap.current = now;
    }
    analytics.trackStreaming(release, link.platform);
  }
  return (
    <a
      className="stream-link"
      role={onSelect ? "menuitem" : undefined}
      tabIndex={onSelect ? -1 : undefined}
      aria-label={
        onSelect
          ? undefined
          : text(t.release.listenOn, {
              title: release.title,
              service: link.name,
            })
      }
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      onAuxClick={(event) => {
        if (!event.defaultPrevented && event.button === 1) select(event.detail);
      }}
      onClick={(event) => {
        if (!event.defaultPrevented) select(event.detail);
      }}
    >
      <img
        className="stream-logo"
        data-platform={link.platform}
        src={onSelect ? link.icon : link.releaseIcon}
        alt=""
        width="22"
        height="22"
      />
      <span>{link.name}</span>
      {onSelect ? (
        <img src="/assets/external.svg" alt="" width="12" height="12" />
      ) : (
        <strong className="stream-action" aria-hidden="true">
          {t.release.streamAction}
        </strong>
      )}
    </a>
  );
}

export function StreamingLinks({ release }: { release: MusicRelease }) {
  const { t } = useLocale();
  const links = getStreamingLinks(release);
  if (!links.length) return null;
  return (
    <div className="stream-links" role="group" aria-label={t.release.listen}>
      {links.map((link) => (
        <StreamingLink key={link.platform} link={link} release={release} />
      ))}
    </div>
  );
}
