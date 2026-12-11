import { useEffect, useRef, useState } from "react";
import { Copy, X } from "lucide-react";
import { sanitizeLandingPageAttribution } from "../../../supabase/shared/landing-pages";
import { getReleaseUrl } from "../../data/releaseMetadata";
import type { MusicRelease } from "../../domain/types";

const fields = [
  ["utm_source", "Source"],
  ["utm_medium", "Medium"],
  ["utm_campaign", "Campaign"],
  ["utm_content", "Creative"],
] as const;
type Field = (typeof fields)[number][0];

export function LandingCampaignLink({
  release,
  close,
}: {
  release: MusicRelease;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Partial<Record<Field, string>>>({});
  const [copy, setCopy] = useState<{ url: string; success: boolean }>();
  const url = new URL(getReleaseUrl(release.slug));
  const requested = Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => {
      const trimmed = value.trim();
      return trimmed ? [[key, trimmed]] : [];
    }),
  );
  const allowed = sanitizeLandingPageAttribution(requested);
  const conflicting = Object.keys(requested).some((key) =>
    url.searchParams.has(key),
  );
  const invalid = Object.keys(requested).length !== Object.keys(allowed).length;
  for (const [key, value] of Object.entries(allowed))
    url.searchParams.append(key, value);
  const value = conflicting || invalid ? "" : url.href;

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  async function copyLink() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopy({ url: value, success: true });
    } catch {
      setCopy({ url: value, success: false });
    }
  }

  return (
    <dialog
      className="studio-panel landing-dialog"
      ref={dialog}
      onClose={close}
      aria-labelledby="landing-url-heading"
    >
      <div className="studio-panel-head">
        <div>
          <h2 id="landing-url-heading">Campaign URL</h2>
          <p>
            Add optional campaign tags to the {release.title} landing page URL.
          </p>
        </div>
        <button
          className="studio-icon-link"
          aria-label="Close campaign URL"
          onClick={() => dialog.current?.close()}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="studio-link-fields">
        {fields.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              maxLength={100}
              value={values[key] ?? ""}
              onChange={(event) =>
                setValues({ ...values, [key]: event.target.value })
              }
            />
          </label>
        ))}
      </div>
      <div className="studio-copy">
        <input
          aria-label="Campaign URL"
          value={value}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
        />
        <button
          className="studio-button studio-primary"
          disabled={!value}
          onClick={() => void copyLink()}
        >
          <Copy size={16} aria-hidden="true" /> Copy URL
        </button>
      </div>
      {(invalid || conflicting) && (
        <p className="studio-note studio-error" role="status">
          {conflicting
            ? "This URL already includes one of these campaign tags."
            : "Use short campaign labels without contact details or URLs."}
        </p>
      )}
      <p className="studio-note" role="status">
        {value && copy?.url === value
          ? copy.success
            ? "Campaign URL copied."
            : "Select the URL to copy it manually."
          : ""}
      </p>
    </dialog>
  );
}
