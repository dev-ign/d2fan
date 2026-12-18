import { useEffect, useRef, useState } from "react";
import { Dialog } from "./Dialog";
import { catalog, runtime } from "../config/runtime";
import { useLocale, vaultCopy } from "../hooks/useLocale";
import type { VaultItem } from "../domain/types";
import {
  amountFromInput,
  normalizeEmail,
  validAmount,
} from "../../supabase/shared/validation";
import { fanService, checkoutService } from "../services/fan";
import { attribution } from "../services/attribution";
import { analytics } from "../services/analytics";
import type { CheckoutResponse } from "../../supabase/shared/contracts";
import { operatorTestToken, checkPaymentTest } from "../services/payment-test";

export function SupportDialog({
  onClose,
  item,
  initialAmount,
}: {
  onClose: () => void;
  item?: VaultItem;
  initialAmount?: number;
}) {
  const [step, setStep] = useState(1);
  const [amount, setAmount] = useState(
    String((initialAmount ?? catalog.support.defaultMinor) / 100),
  );
  const [email, setEmail] = useState("");
  const { locale: language, t } = useLocale();
  const itemCopy = item ? vaultCopy(item, t) : undefined;
  const [optIn, setOptIn] = useState(false);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkout, setCheckout] = useState<CheckoutResponse>();
  const captureId = useRef(crypto.randomUUID());
  const attemptId = useRef(crypto.randomUUID());
  const captureToken = useRef("");
  const guestToken = useRef(crypto.randomUUID());
  const busy = useRef(false);
  const closed = useRef(false);
  const [operatorToken] = useState(operatorTestToken);
  const [testAuthorized, setTestAuthorized] = useState(false);
  useEffect(() => {
    if (item?.slug !== "accion-wallpaper" || !operatorToken) return;
    let active = true;
    void checkPaymentTest(operatorToken).then((result) => {
      if (active)
        setTestAuthorized(
          result.success &&
            result.data.itemSlug === item.slug &&
            result.data.priceMinor === item.priceMinor &&
            result.data.currency === item.currency,
        );
    });
    return () => {
      active = false;
    };
  }, [item?.slug, item?.priceMinor, item?.currency, operatorToken]);
  const minor =
    item?.priceMinor ??
    amountFromInput(language === "es" ? amount.replace(",", ".") : amount);
  const valid = validAmount(
    minor,
    catalog.support.minMinor,
    catalog.support.maxMinor,
  );
  function edited() {
    if (checkout) setStep(2);
    captureId.current = crypto.randomUUID();
    attemptId.current = crypto.randomUUID();
    captureToken.current = "";
    guestToken.current = crypto.randomUUID();
    setCheckout(undefined);
    setMessage("");
  }
  async function startSupport() {
    if (busy.current || minor === null || !valid) return;
    busy.current = true;
    setLoading(true);
    setMessage("");
    try {
      const result = await checkoutService.create({
        requestId: attemptId.current,
        purpose: "tip",
        guestToken: guestToken.current,
        amountMinor: minor,
      });
      if (closed.current) return;
      if (!result.success) {
        setMessage(result.error.message);
        return;
      }
      analytics.track(
        "InitiateCheckout",
        { value: minor / 100, currency: "USD" },
        result.data.eventId,
      );
      window.location.assign(result.data.url);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  async function saveContact(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || !item) return;
    let normalized: string;
    try {
      normalized = normalizeEmail(email);
    } catch {
      setMessage("invalid");
      return;
    }
    busy.current = true;
    setLoading(true);
    setMessage("");
    try {
      if (!captureToken.current) {
        const grant = testAuthorized ? undefined : analytics.measurementGrant();
        const result = await fanService.capture(
          {
            requestId: captureId.current,
            email: normalized,
            language,
            source: "support_modal",
            emailMarketing: testAuthorized ? false : optIn,
            analyticsConsent: grant !== undefined,
            ...attribution(),
            ...(testAuthorized
              ? {
                  operatorTestToken: operatorToken,
                  firstTouch: { utm_source: "accion-operator-test" },
                  lastTouch: { utm_source: "accion-operator-test" },
                }
              : {}),
          },
          testAuthorized,
        );
        if (!result.success) {
          setMessage(result.error.message);
          return;
        }
        captureToken.current = result.data.captureToken;
        if (
          result.data.measurementToken &&
          analytics.remember(result.data.measurementToken, grant)
        ) {
          analytics.track("Lead", {}, result.data.eventId);
        }
      }
      const checkoutGrant = testAuthorized
        ? undefined
        : analytics.measurementGrant();
      const result = await checkoutService.create({
        requestId: attemptId.current,
        captureToken: captureToken.current,
        purpose: "vault_unlock",
        amountMinor: minor ?? undefined,
        itemSlug: item.slug,
        analyticsConsent: checkoutGrant !== undefined,
        ...(testAuthorized ? { operatorTestToken: operatorToken } : {}),
      });
      if (!result.success) {
        setMessage(result.error.message);
        return;
      }
      try {
        sessionStorage.setItem("jona:checkout", JSON.stringify(result.data));
      } catch {
        /* Return fragment carries the scoped token. */
      }
      const measured = analytics.remember(
        result.data.statusToken,
        checkoutGrant,
      );
      setCheckout(result.data);
      setStep(3);
      if (measured)
        analytics.track(
          "InitiateCheckout",
          { value: (minor ?? 0) / 100, currency: "USD" },
          result.data.eventId,
        );
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }
  const unavailable =
    item?.status !== undefined &&
    item.status !== "available" &&
    !testAuthorized;
  const feedback = (
    <p
      id="support-status"
      className="form-status form-status--error"
      role="status"
    >
      {message === "invalid"
        ? t.invalid
        : message
          ? language === "es"
            ? t.requestError
            : message
          : ""}
    </p>
  );
  return (
    <Dialog
      title={item ? t.supportUI.dialog : t.supportUI.tipDialog}
      onClose={() => {
        closed.current = true;
        onClose();
      }}
      className="support-dialog support-flow-dialog"
      footer={
        <>
          {!unavailable &&
            (step === 1 ? (
              <>
                {!item && (
                  <>
                    <p className="fine-print support-checkout-note">
                      {t.supportUI.checkoutNote}{" "}
                      {runtime.paymentSupportEmail && (
                        <a
                          className="support-payment-link"
                          href={`mailto:${runtime.paymentSupportEmail}`}
                        >
                          {t.supportUI.paymentHelp}
                        </a>
                      )}
                    </p>
                    {feedback}
                  </>
                )}
                <button
                  className="button button--lime support-continue"
                  type="button"
                  disabled={!valid || loading}
                  aria-busy={loading}
                  onClick={() => (item ? setStep(2) : void startSupport())}
                >
                  {item ? t.next : loading ? t.saving : t.pay}
                </button>
              </>
            ) : step === 2 ? (
              <div className="form-actions">
                <button
                  className="button button--outline"
                  type="button"
                  onClick={() => setStep(1)}
                  disabled={loading}
                >
                  {t.back}
                </button>
                <button
                  className="button button--lime"
                  type="submit"
                  form="support-contact-form"
                  disabled={loading}
                >
                  {loading ? t.saving : t.next}
                </button>
              </div>
            ) : checkout ? (
              <div className="form-actions">
                <button
                  className="button button--outline"
                  type="button"
                  onClick={() => setStep(2)}
                >
                  {t.back}
                </button>
                <a className="button button--lime" href={checkout.url}>
                  {t.pay}
                </a>
              </div>
            ) : null)}
        </>
      }
    >
      <h2 className="display-heading">
        {item ? t.supportUI.vaultFirst : t.supportUI.first}{" "}
        <em>{item ? t.supportUI.vaultSecond : t.supportUI.second}</em>
      </h2>
      <p>{itemCopy?.title ?? t.support}</p>
      {testAuthorized && <p role="status">{t.supportUI.operator}</p>}
      {unavailable ? (
        <p role="status">{t.unavailable}</p>
      ) : (
        <>
          {step === 1 && (
            <>
              {item ? (
                <>
                  <p>{itemCopy?.description}</p>
                  <p className="purchase-amount">
                    ${(item.priceMinor / 100).toFixed(2)} USD
                  </p>
                </>
              ) : (
                <>
                  <fieldset className="amount-fieldset" disabled={loading}>
                    <legend className="eyebrow">{t.amount}</legend>
                    {catalog.support.presets.map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`amount-button ${minor === value ? "selected" : ""}`}
                        aria-pressed={minor === value}
                        onClick={() => {
                          setAmount(String(value / 100));
                          edited();
                        }}
                      >
                        ${value / 100}
                      </button>
                    ))}
                  </fieldset>
                  <label className="form-label">
                    {t.forms.custom}
                    <input
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => {
                        setAmount(e.target.value);
                        edited();
                      }}
                      aria-invalid={!valid}
                      aria-describedby={valid ? undefined : "amount-error"}
                      disabled={loading}
                    />
                  </label>
                  {!valid && (
                    <p
                      id="amount-error"
                      className="form-status--error"
                      role="alert"
                    >
                      {t.amountError}
                    </p>
                  )}
                </>
              )}
              <p className="fine-print">{item ? t.refund : t.tax}</p>
              {!item && (
                <details className="fine-print support-refund-policy">
                  <summary>{t.supportUI.refundPolicyTitle}</summary>
                  <p>{t.supportUI.refundPolicy}</p>
                </details>
              )}
            </>
          )}
          {step === 2 && (
            <form
              id="support-contact-form"
              onSubmit={(e) => void saveContact(e)}
              noValidate
              aria-busy={loading}
            >
              <label className="form-label">
                {t.email}
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    edited();
                  }}
                  disabled={loading}
                  aria-describedby="support-status"
                  aria-invalid={message === "invalid"}
                />
              </label>
              <label className="consent-control">
                <input
                  type="checkbox"
                  checked={optIn}
                  onChange={(e) => {
                    setOptIn(e.target.checked);
                    edited();
                  }}
                  disabled={loading || testAuthorized}
                />
                {t.emailOptIn}
              </label>
              <p className="fine-print">{t.whatsapp}</p>
            </form>
          )}
          {step === 3 && checkout && (
            <>
              <p>
                ${((minor ?? 0) / 100).toFixed(2)} USD ·{" "}
                {itemCopy?.title ?? t.supportUI.title}
              </p>
              <p>{t.saved}</p>
              <p className="fine-print">{item ? t.refund : t.tax}</p>
            </>
          )}
        </>
      )}
      {item && feedback}
    </Dialog>
  );
}
