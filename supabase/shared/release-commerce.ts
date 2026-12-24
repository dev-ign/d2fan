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

// Synthetic readiness only. No catalog release has production admission.
export const testOffers = Object.entries(catalog.releaseTitles).map(
  ([releaseId, title]): ReleaseOffer & { title: string } => ({
    purpose: "music_download",
    releaseId,
    title,
    itemId: `music-${releaseId}`,
    available: true,
    rightsApproved: true,
    audioReady: true,
    format: "MP3",
    currency: "usd",
    presets: [500, 1000, 2000],
    defaultMinor: 500,
    custom: { minMinor: 500, maxMinor: 10000 },
  }),
);

export function musicItem(itemId: unknown) {
  return testOffers.find((offer) => offer.itemId === itemId);
}
