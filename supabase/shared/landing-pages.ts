import { boundedAttribution } from "./validation.ts";

export const landingPageCampaignParameters = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
] as const;

export type LandingPageAttribution = Partial<
  Record<(typeof landingPageCampaignParameters)[number], string>
>;

export function sanitizeLandingPageAttribution(
  value: unknown,
): LandingPageAttribution {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const safe = boundedAttribution({ ...input, release: input.utm_id });
  const result: LandingPageAttribution = {};
  for (const key of landingPageCampaignParameters) {
    const label = safe[key === "utm_id" ? "release" : key]?.trim();
    if (label) result[key] = label;
  }
  // Meta can supply long numeric campaign and creative IDs. The common
  // attribution sanitizer continues to exclude phone-length digit strings.
  for (const key of ["utm_id", "utm_campaign", "utm_content"] as const) {
    const id = input[key];
    if (typeof id === "string" && /^\d{16,24}$/.test(id)) result[key] = id;
  }
  return result;
}

export const landingPageEventTypes = [
  "release_view",
  "streaming_click",
  "preview_start",
  "preview_complete",
] as const;

export const landingPagePlatforms = [
  "spotify",
  "appleMusic",
  "youtube",
  "amazonMusic",
  "tidal",
] as const;

export type LandingPagePlatform = (typeof landingPagePlatforms)[number];

export type LandingPageEventRequest = {
  consent: true;
  eventId: string;
  releaseId: string;
  sessionId: string;
  attribution?: LandingPageAttribution;
} & (
  | { event: "streaming_click"; platform: LandingPagePlatform }
  | {
      event: Exclude<(typeof landingPageEventTypes)[number], "streaming_click">;
      platform?: never;
    }
);

export const landingPageRanges = [7, 30, 90] as const;
export type LandingPageRange = (typeof landingPageRanges)[number];

export interface LandingPageTotals {
  views: number;
  clicks: number;
  preview_starts: number;
  preview_completions: number;
  sessions: number;
  clicked_sessions: number;
  preview_sessions: number;
  preview_and_click_sessions: number;
}

export interface StudioLandingPagesReport {
  totals: LandingPageTotals;
  daily_eastern: { day: string; views: number; clicks: number }[];
  releases: (LandingPageTotals & { release_id: string })[];
  platforms: { platform: LandingPagePlatform; clicks: number }[];
  traffic: {
    source: string | null;
    medium: string | null;
    campaign: string | null;
    content: string | null;
    term: string | null;
    campaign_id: string | null;
    views: number;
    clicks: number;
    sessions: number;
    clicked_sessions: number;
  }[];
  has_events: boolean;
  first_event_at: string | null;
  traffic_truncated: boolean;
  as_of: string;
}
