import { reserveCheckoutTab, stripeDestination } from "./checkoutTab";
import { runtime } from "../../config/runtime";
import { checkoutService } from "../../services/fan";
import { Heart, ArrowDownToLine, LockKeyhole } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  releaseOffer,
  eligibleOffer,
  type ReleaseOffer,
} from "../../../supabase/shared/release-commerce";
import {
  amountFromInput,
  normalizeEmail,
  validAmount,
} from "../../../supabase/shared/validation";
import { Dialog } from "../../components/Dialog";
import { artist } from "../../data/content";
import type { MusicRelease } from "../../domain/types";
import { text, useLocale } from "../../hooks/useLocale";

const outcomes = {
  development: "success",
  "commerce-review": "success",
  "commerce-failed": "failed",
  "commerce-canceled": "canceled",
  "commerce-expired": "expired",
} as const;

export function ReleaseSupport({
  release,
  compact = false,
}: {
  release: MusicRelease;
  compact?: boolean;
}) {
  const mode = import.meta.env.MODE;
  const live = import.meta.env.PROD && runtime.commerceEnabled;
  const checkout =
    live ||
    (mode === "commerce-checkout" &&
      runtime.commerceEnabled &&
      !runtime.paymentTestApi);
  if (
    !live &&
    !runtime.commerceReview &&
    (!import.meta.env.DEV ||
      import.meta.env.VITE_VERCEL_ENV ||
      !["localhost", "127.0.0.1"].includes(location.hostname) ||
      (!checkout && !Object.hasOwn(outcomes, mode)))
  )
    return null;
  // Simulations use the same eligibility and pricing but never enter checkout.
  const offer = releaseOffer(release.id, "live");
  if (!offer || !eligibleOffer(release.id, offer)) return null;
  return (
    <MusicOffer
      key={release.id}
      compact={compact}
      release={release}
      offer={offer}
      outcome={
        runtime.commerceReview
          ? "success"
          : checkout
            ? null
            : outcomes[mode as keyof typeof outcomes]
      }
    />
  );
}

type Outcome = (typeof outcomes)[keyof typeof outcomes];

function MusicOffer({
  release,
  offer,
  compact,
  outcome,
}: {
  release: MusicRelease;
  offer: ReleaseOffer;
  compact: boolean;
  outcome: Outcome | null;
}) {
  const { locale, t } = useLocale();
  const copy = t.musicPurchase;
  const [preset, setPreset] = useState<number | null>(offer.defaultMinor);
  const [custom, setCustom] = useState("");
  const [stage, setStage] = useState<
    "closed" | "review" | "loading" | "pending" | Outcome
  >("closed");
  const retry = useRef<{
    key: string;
    requestId: string;
    retryToken: string;
  } | null>(null);
  const [checkoutError, setCheckoutError] = useState(false);
  const [fallback, setFallback] = useState<string | null>(null);
  const pending = useRef<{ tab: Window | null } | null>(null);
  useEffect(
    () => () => {
      pending.current?.tab?.close();
      pending.current = null;
    },
    [],
  );
  const [submitting, setSubmitting] = useState(false);
  const backButton = useRef<HTMLButtonElement>(null);
  const [emailError, setEmailError] = useState(false);
  const minor =
    preset ??
    amountFromInput(locale === "es" ? custom.replace(",", ".") : custom);
  const range = offer.custom;
  const valid =
    preset !== null
      ? offer.presets.includes(preset)
      : range && validAmount(minor, range.minMinor, range.maxMinor);
  const money = (value: number) =>
    "US$" +
    (value / 100).toLocaleString(locale === "es" ? "es-ES" : "en-US", {
      minimumFractionDigits: value % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    });
  const close = () => {
    if (pending.current) return;
    setFallback(null);
    setCheckoutError(false);
    setStage("closed");
    setEmailError(false);
  };

  useEffect(() => {
    if (!outcome || (stage !== "loading" && stage !== "pending")) return;
    if (stage === "loading") backButton.current?.focus();
    const id = window.setTimeout(
      () => setStage(stage === "loading" ? "pending" : outcome),
      stage === "loading" ? 600 : 1500,
    );
    return () => window.clearTimeout(id);
  }, [stage, outcome]);

  const prices = (
    <>
      {" "}
      <fieldset className="music-prices">
        <legend className="sr-only">{t.amount} (USD)</legend>
        {offer.presets.map((value) => (
          <button
            key={value}
            type="button"
            className={`amount-button ${preset === value ? "selected" : ""}`}
            aria-pressed={preset === value}
            onClick={() => {
              setPreset(value);
              setCustom("");
            }}
          >
            {money(value)}
          </button>
        ))}
        {range && (
          <input
            className={`amount-button ${preset === null ? "selected" : ""}`}
            aria-label={t.forms.custom}
            aria-invalid={!valid}
            aria-describedby={
              (!compact && outcome) || !valid ? "price-hint" : undefined
            }
            placeholder={copy.custom}
            inputMode="decimal"
            value={custom}
            onChange={(event) => {
              setPreset(null);
              setCustom(event.target.value);
            }}
          />
        )}
      </fieldset>
      {range && ((!compact && outcome) || !valid) && (
        <p
          id="price-hint"
          aria-live="polite"
          className={valid ? "price-hint" : "price-hint form-status--error"}
        >
          {valid
            ? copy.preview
            : text(copy.range, {
                min: money(range.minMinor),
              })}
        </p>
      )}
    </>
  );
  return (
    <>
      {" "}
      {compact ? (
        <button
          type="button"
          className="music-support-link"
          aria-haspopup="dialog"
          onClick={() => setStage("review")}
        >
          <Heart size={16} aria-hidden="true" />
          {copy.compact}
        </button>
      ) : (
        <section
          className="release-support"
          aria-labelledby="music-offer-title"
        >
          <h2 id="music-offer-title">
            {copy.first} <em>{copy.second}</em>
          </h2>
          <p>{copy.message}</p>
          {prices}
          <button
            className="button button--lime support-continue"
            type="button"
            disabled={!valid}
            onClick={() => setStage("review")}
            aria-haspopup="dialog"
          >
            <ArrowDownToLine size={18} aria-hidden="true" />
            {copy.action}
            {preset === null && valid && minor !== null && ` · ${money(minor)}`}
          </button>
        </section>
      )}
      {stage !== "closed" && (
        <Dialog title={copy.review} onClose={close} className="music-order">
          {(outcome || !import.meta.env.PROD) && (
            <p className="music-demo">
              {outcome ? copy.preview : copy.sandbox}
            </p>
          )}
          <h2>{stage === "success" ? copy.success : copy.review}</h2>
          <div className="music-track">
            <img src={release.coverArt} width="72" height="72" alt="" />
            <div>
              <strong>{release.title}</strong>
              <span>{release.artistCredit ?? artist.displayName}</span>
              <span>{copy.reward}</span>
            </div>
            {valid && minor !== null && <b>{money(minor)}</b>}
          </div>
          {fallback && (
            <>
              <p role="alert">{copy.blocked}</p>
              <a
                className="button button--lime support-continue"
                href={fallback}
                target="_blank"
                rel="noopener noreferrer"
                onClick={close}
                ref={(link) => link?.focus()}
              >
                {copy.openStripe}
              </a>
            </>
          )}
          {stage === "review" && !fallback && (
            <form
              noValidate
              onSubmit={async (event) => {
                event.preventDefault();
                if (!valid || minor === null || pending.current) return;
                const input =
                  event.currentTarget.querySelector<HTMLInputElement>(
                    'input[type="email"]',
                  )!;
                let email: string;
                try {
                  email = normalizeEmail(input.value);
                } catch {
                  setEmailError(true);
                  input.focus();
                  return;
                }
                if (outcome) {
                  setStage("loading");
                  return;
                }
                const key = JSON.stringify([email, minor, locale]);
                if (retry.current?.key !== key)
                  retry.current = {
                    key,
                    requestId: crypto.randomUUID(),
                    retryToken: crypto.randomUUID(),
                  };
                const { requestId, retryToken } = retry.current;
                const attempt = {
                  tab: reserveCheckoutTab(copy.loading, locale),
                };
                pending.current = attempt;
                setSubmitting(true);
                setCheckoutError(false);
                try {
                  const response = await checkoutService.create({
                    requestId,
                    retryToken,
                    email,
                    locale,
                    amountMinor: minor,
                    purpose: offer.purpose,
                    itemSlug: offer.itemId,
                    releaseId: release.id,
                    currency: offer.currency,
                  });
                  if (pending.current !== attempt) return;
                  const url =
                    response.success && stripeDestination(response.data?.url);
                  if (!url) throw new Error("Checkout unavailable");
                  if (attempt.tab && !attempt.tab.closed) {
                    try {
                      attempt.tab.location.replace(url);
                      setStage("closed");
                      return;
                    } catch {
                      attempt.tab.close();
                    }
                  }
                  setFallback(url);
                } catch {
                  attempt.tab?.close();
                  setCheckoutError(true);
                } finally {
                  pending.current = null;
                  setSubmitting(false);
                }
              }}
            >
              <fieldset className="music-fields" disabled={submitting}>
                {compact && prices}
                <label className="form-label">
                  {t.transaction.email}
                  <input
                    type="email"
                    autoComplete="off"
                    placeholder={t.forms.placeholder}
                    required
                    aria-invalid={emailError}
                    aria-describedby="music-delivery"
                    onChange={() => setEmailError(false)}
                  />
                </label>
                <p
                  className="fine-print"
                  id="music-delivery"
                  role={emailError ? "alert" : undefined}
                >
                  {emailError ? t.invalid : copy.delivery}
                </p>
                {checkoutError && <p role="alert">{copy.retry}</p>}
                <button
                  type="submit"
                  disabled={!valid}
                  className="button button--lime support-continue"
                >
                  <LockKeyhole size={16} aria-hidden="true" />
                  {outcome
                    ? copy.checkout
                    : submitting
                      ? copy.loading
                      : copy.pay}
                  {!outcome && !submitting && (
                    <span className="sr-only"> {copy.newTab}</span>
                  )}
                </button>
              </fieldset>
              {!outcome && (
                <p className="fine-print checkout-tab-hint" aria-hidden="true">
                  {copy.newTab}
                </p>
              )}
              <details className="fine-print support-refund-policy">
                <summary>{t.supportUI.refundPolicyTitle}</summary>
                {t.refund}
              </details>
            </form>
          )}
          <div role="status" aria-live="polite">
            {submitting && <span className="sr-only">{copy.loading}</span>}
            {stage !== "review" && (
              <p>
                {stage === "failed" || stage === "expired"
                  ? t.transaction[stage]
                  : stage === "success"
                    ? copy.ready
                    : copy[stage]}
              </p>
            )}
          </div>
          {stage === "success" && (
            <>
              <button
                type="button"
                className="button button--lime support-continue"
                disabled
              >
                {text(t.transaction.download, { title: release.title })}
              </button>
              <details className="fine-print support-refund-policy">
                <summary>{copy.help}</summary>
                {copy.recovery}
              </details>
            </>
          )}
          {stage !== "review" && (
            <button
              ref={backButton}
              type="button"
              className="text-action"
              onClick={close}
            >
              {copy.back}
            </button>
          )}
        </Dialog>
      )}
    </>
  );
}
