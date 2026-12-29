import { useRef, useState } from "react";
import { useLocale } from "../../hooks/useLocale";
import { analytics } from "../../services/analytics";
import "./privacy-controls.css";

type Choices = { counters: boolean; landing: boolean; marketing: boolean };

export function usePrivacyControls(compact: boolean) {
  const {
    t: { privacy },
  } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const [decided, setDecided] = useState(analytics.hasConsentChoice);
  const [choices, setChoices] = useState<Choices>({
    counters: false,
    landing: false,
    marketing: false,
  });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  function openSettings() {
    setChoices({
      counters: analytics.aggregateAllowed(),
      landing: analytics.landingAllowed(),
      marketing: analytics.allowed(),
    });
    if (compact) {
      dialog.current?.show();
      dialog.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    } else dialog.current?.showModal();
  }

  async function save(next: Choices, fromSettings = false) {
    setSaving(true);
    setDecided(true);

    const marketingSaved = analytics.setConsent(next.marketing);
    analytics.setLandingConsent(next.landing, next.counters);
    const success = await marketingSaved;
    setFailed(!success);
    setSaving(false);
    if (success && fromSettings) dialog.current?.close();
  }

  const banner =
    !decided &&
    (compact ? (
      <aside
        className="privacy-banner release-notice"
        aria-label={privacy.bannerTitle}
      >
        <p>{privacy.shortNotice}</p>
        <div className="release-notice-actions">
          <button
            type="button"
            onClick={() => {
              dialog.current?.close();
              void save({ counters: false, landing: false, marketing: false });
            }}
          >
            {privacy.optOut}
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" onClick={openSettings}>
            {privacy.preferences}
          </button>
        </div>
      </aside>
    ) : (
      <aside className="privacy-banner" aria-labelledby="privacy-banner-title">
        <h2 id="privacy-banner-title">{privacy.bannerTitle}</h2>
        <p>{privacy.optional}</p>
        <div className="privacy-actions">
          <button
            type="button"
            className="button button--outline"
            onClick={() =>
              void save({ counters: false, landing: false, marketing: false })
            }
          >
            {privacy.essentialOnly}
          </button>
          <button
            type="button"
            className="button button--outline"
            onClick={() =>
              void save({ counters: true, landing: true, marketing: true })
            }
          >
            {privacy.allowOptional}
          </button>
          <button
            type="button"
            className="privacy-text-button"
            onClick={openSettings}
          >
            {privacy.settings}
          </button>
        </div>
      </aside>
    ));

  const panel = (
    <dialog
      className="privacy-settings"
      key={compact ? "release" : "site"}
      ref={dialog}
      onKeyDown={(event) => {
        if (compact && event.key === "Escape") event.currentTarget.close();
      }}
      aria-labelledby="privacy-settings-title"
    >
      <h2 id="privacy-settings-title">{privacy.settings}</h2>
      <p>{privacy.optional}</p>
      <div className="privacy-essential">
        <strong>{privacy.essential}</strong>
        <span>{privacy.essentialHelp}</span>
      </div>
      <fieldset className="privacy-options" disabled={saving}>
        <legend className="sr-only">{privacy.optionalMeasurement}</legend>
        <label>
          <input
            type="checkbox"
            checked={choices.counters}
            aria-describedby="counter-description"
            onChange={(event) =>
              setChoices({ ...choices, counters: event.target.checked })
            }
          />
          <span>
            <strong>{privacy.counters}</strong>
            <small id="counter-description">{privacy.counterHelp}</small>
          </span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={choices.landing}
            aria-describedby="privacy-analytics-description"
            onChange={(event) =>
              setChoices({ ...choices, landing: event.target.checked })
            }
          />
          <span>
            <strong>{privacy.allowLanding}</strong>
            <small id="privacy-analytics-description">
              {privacy.analyticsHelp}
            </small>
          </span>
        </label>
        <label>
          <input
            type="checkbox"
            disabled={analytics.globalPrivacyControl}
            checked={choices.marketing}
            aria-describedby="privacy-marketing-description"
            onChange={(event) =>
              setChoices({ ...choices, marketing: event.target.checked })
            }
          />
          <span>
            <strong>{privacy.allow}</strong>
            <small id="privacy-marketing-description">
              {analytics.globalPrivacyControl
                ? privacy.gpc
                : privacy.marketingHelp}
            </small>
          </span>
        </label>
      </fieldset>
      <p className="privacy-status" role="status">
        {failed ? privacy.error : ""}
      </p>
      <div className="privacy-actions">
        <button
          type="button"
          className="button button--outline"
          onClick={() => dialog.current?.close()}
        >
          {privacy.closeSettings}
        </button>
        <button
          type="button"
          className="button button--bone"
          disabled={saving}
          onClick={() => void save(choices, true)}
        >
          {privacy.saveChoices}
        </button>
      </div>
    </dialog>
  );

  const settings = (
    <div className="privacy-controls">
      <button
        type="button"
        className="privacy-text-button"
        onClick={openSettings}
      >
        {privacy.settings}
      </button>
      <p className="privacy-status" role="status">
        {failed ? privacy.error : ""}
      </p>
      {!compact && panel}
    </div>
  );

  return {
    banner,
    settings,
    releasePreferences: compact && panel,
  };
}
