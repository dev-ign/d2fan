import catalog from "./catalog.json" with { type: "json" };
import { validAmount } from "./validation.ts";

// Public display contract only. The item ID is also the lookup key for the
// private asset. No object paths or payment authorization belong here.
export interface ReleaseOffer {
  purpose: "music_download";
  releaseId: string;
  itemId: string;
  available: boolean;
  rightsApproved: boolean;
  audioReady: boolean;
  format: "MP3";
  currency: "usd";
  presets: readonly number[];
  defaultMinor: number;
  custom?: { minMinor: number; maxMinor: number };
}

export function eligibleOffer(releaseId: string, offer?: ReleaseOffer) {
  if (
    !releaseId ||
    offer?.purpose !== "music_download" ||
    offer.releaseId !== releaseId ||
    offer.itemId !== `music-${releaseId}` ||
    offer.available !== true ||
    offer.rightsApproved !== true ||
    offer.audioReady !== true ||
    offer.format !== "MP3" ||
    offer.currency !== "usd" ||
    !Array.isArray(offer.presets) ||
    !offer.presets.includes(offer.defaultMinor) ||
    new Set(offer.presets).size !== offer.presets.length
  )
    return false;
  const range = offer.custom;
  if (
    range !== undefined &&
    (!range ||
      !validAmount(range.minMinor, 1, Number.MAX_SAFE_INTEGER) ||
      !validAmount(range.maxMinor, range.minMinor, Number.MAX_SAFE_INTEGER))
  )
    return false;
  return offer.presets.every((value) =>
    validAmount(
      value,
      range?.minMinor ?? 1,
      range?.maxMinor ?? Number.MAX_SAFE_INTEGER,
    ),
  );
}

// Explicit per-release approval only after rights, price and private file review.
// Existing purchases use the catalog identity even when a sale is closed.
export const liveApprovals: Partial<
  Record<
    keyof typeof catalog.releaseTitles,
    Pick<ReleaseOffer, "available" | "rightsApproved" | "audioReady">
  >
> = {};

const items = Object.entries(catalog.releaseTitles).map(
  ([releaseId, title]) => ({
    releaseId,
    title,
    itemId: `music-${releaseId}`,
  }),
);

export function musicItem(itemId: unknown) {
  return items.find((item) => item.itemId === itemId);
}

// Stripe PaymentIntent amount precision. No additional artist-defined ceiling.
export const musicRange = { minMinor: 100, maxMinor: 99_999_999 };

export function releaseOffer(
  releaseId: string,
  mode: "test" | "live",
): ReleaseOffer | undefined {
  const item = musicItem(`music-${releaseId}`);
  if (!item) return;
  const readiness =
    mode === "test"
      ? { available: true, rightsApproved: true, audioReady: true }
      : liveApprovals[releaseId as keyof typeof liveApprovals];
  if (!readiness) return;
  return {
    ...readiness,
    purpose: "music_download",
    releaseId,
    itemId: item.itemId,
    format: "MP3",
    currency: "usd",
    presets: [100, 500, 1000],
    defaultMinor: 500,
    custom: musicRange,
  };
}
