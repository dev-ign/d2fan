import type { MusicRelease } from "../domain/types";

export const platformNames: Record<
  keyof MusicRelease["streamingLinks"],
  string
> = {
  spotify: "Spotify",
  appleMusic: "Apple Music",
  youtube: "YouTube Music",
  amazonMusic: "Amazon Music",
  tidal: "TIDAL",
};

export const streamingPlatforms = Object.keys(
  platformNames,
) as (keyof typeof platformNames)[];

const platformDetails = {
  spotify: ["https://open.spotify.com", "spotify", "svg"],
  appleMusic: ["https://music.apple.com", "apple-music", "svg"],
  youtube: ["https://music.youtube.com", "youtube-music", "png"],
  amazonMusic: ["https://music.amazon.com", "amazon-music", "png"],
  tidal: ["https://tidal.com", "tidal", "png"],
} satisfies Record<keyof typeof platformNames, [string, string, "svg" | "png"]>;

export function getStreamingLinks(release: MusicRelease) {
  if (release.publicationStatus === "upcoming") return [];
  return streamingPlatforms.flatMap((platform) => {
    const href = release.streamingLinks[platform];
    const [origin, asset, format] = platformDetails[platform];
    if (!href) return [];
    try {
      const url = new URL(href);
      if (
        url.protocol !== "https:" ||
        url.origin !== origin ||
        url.username ||
        url.password
      )
        return [];
      const icon = `/assets/${asset}.svg`;
      const releaseIcon = `/assets/streaming/${asset}.${format}`;
      return [
        { platform, href, icon, releaseIcon, name: platformNames[platform] },
      ];
    } catch {
      return [];
    }
  });
}
