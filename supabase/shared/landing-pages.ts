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
  const safe = boundedAttribution(value);
  const result: LandingPageAttribution = {};
  for (const key of landingPageCampaignParameters) {
    if (safe[key]) result[key] = safe[key];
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

export interface AcquisitionTotals {
  captures: number;
  legacy: number;
  opt_ins: number;
  pending: number;
  confirmations: number;
  acquired: number;
}

export interface ReleaseCounter {
  day: string;
  traffic: TrafficGroup;
  event: LandingPageEventRequest["event"];
  platform: LandingPagePlatform | "";
  n: number;
}
export interface StudioLandingPagesReport {
  aggregate?: { first_day: string | null; rows: ReleaseCounter[] };
  acquisition?: {
    totals: AcquisitionTotals;
    groups: (AcquisitionTotals & {
      release_id: string | null;
      source: string | null;
      medium: string | null;
      campaign: string | null;
      campaign_id: string | null;
      content: string | null;
    })[];
    truncated: boolean;
  };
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

export const trafficGroups = {
  "12_uvas_nye_2027": ["intellijend", "paid_social"],
  instagram_paid: ["instagram", "paid_social"],
  instagram_organic: ["instagram", "organic_social"],
  youtube_organic: ["youtube", "organic_social"],
  referral: ["Referral", "referral"],
  direct: ["Direct / no referrer", "—"],
  unknown: ["Unknown", "—"],
} as const;
export type TrafficGroup = keyof typeof trafficGroups;
