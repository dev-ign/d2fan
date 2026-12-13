import { test, expect, rejectOptionalTracking } from "./fixtures";
import { mkdir } from "node:fs/promises";
import { expectResponsiveLayout } from "./helpers/responsive-layout";
const capture = {
  captureToken: "scoped-capture",
  eventId: "capture:test",
  delivery: "queued",
  magnetUrl: "https://storage.example.com/signed-free-reward",
};
const checkout = {
  attemptId: "test-attempt",
  statusToken: "scoped-status",
  url: "https://checkout.stripe.com/c/pay/test",
  eventId: "checkout:test",
};
test("guest Support retries the same checkout and redirects without fan capture", async ({
  page,
}) => {
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  const deferFirst = Promise.withResolvers<void>();
  await page.route("**/functions/v1/**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const name = new URL(route.request().url()).pathname.split("/").pop()!;
    calls.push({ name, body: route.request().postDataJSON() });
    if (calls.length === 1) {
      await deferFirst.promise;
      return route.abort();
    }
    return route.fulfill({ json: { success: true, data: checkout } });
  });
  await page.route(checkout.url, (route) =>
    route.fulfill({ body: "Synthetic Stripe Checkout" }),
  );
  await page.goto("/");
  if (process.env.VITE_COMMERCE_ENABLED === "false")
    await expect(page.locator(".vault-card").first()).toBeDisabled();
  const trigger = page.getByRole("button", { name: "SUPPORT THE MUSIC" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Support the Music" });
  const amount = dialog.getByLabel("Custom amount (USD)");
  const pay = dialog.getByRole("button", { name: "CONTINUE TO STRIPE" });
  await expect(dialog.getByText(/one-time payment in USD/i)).toBeInViewport();
  await expect(dialog).toContainText(
    /vault access and mailing-list signup are separate/i,
  );
  const paymentHelp = dialog.getByRole("link", {
    name: "Email for payment help or refunds",
  });
  if (process.env.VITE_PAYMENT_SUPPORT_EMAIL)
    await expect(paymentHelp).toHaveAttribute(
      "href",
      `mailto:${process.env.VITE_PAYMENT_SUPPORT_EMAIL}`,
    );
  else await expect(paymentHelp).toHaveCount(0);
  for (const preset of ["$5", "$15", "$30"])
    await expect(
      dialog.getByRole("button", { name: preset, exact: true }),
    ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "$15", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("textbox", { name: /email/i })).toHaveCount(0);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await amount.fill("4.99");
  await expect(pay).toBeDisabled();
  await expect(amount).toHaveAccessibleDescription(/choose|enter/i);
  await amount.fill("15.25");
  await pay.click();
  try {
    await expect(
      dialog.getByRole("button", { name: "SAVING…" }),
    ).toBeDisabled();
    await expect(amount).toBeDisabled();
  } finally {
    deferFirst.resolve();
  }
  await expect(dialog.getByText(/could not connect/i)).toBeInViewport();
  await expect(amount).toHaveValue("15.25");
  await pay.click();
  await expect(page).toHaveURL(checkout.url);
  expect(calls.map(({ name }) => name)).toEqual([
    "create-checkout",
    "create-checkout",
  ]);
  expect(calls[0].body).toEqual({
    requestId: expect.any(String),
    guestToken: expect.any(String),
    purpose: "tip",
    amountMinor: 1525,
  });
  expect(calls[0].body.requestId).not.toBe(calls[0].body.guestToken);
  expect(calls[0].body).toEqual(calls[1].body);
});

test("capture loading and accepted mocked response, language, opt in and disabled WhatsApp", async ({
  page,
}) => {
  await page.route("**/functions/v1/capture-fan", async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    expect(route.request().postDataJSON()).toMatchObject({
      language: "es",
      emailMarketing: true,
      source: "stay_close",
    });
    await route.fulfill({ json: { success: true, data: capture } });
  });
  await page.goto("/");
  await page.locator("#stay-close").scrollIntoViewIfNeeded();
  const form = page.locator(".stay-form");
  await expect(form.getByRole("radio", { name: /WhatsApp/ })).toBeDisabled();
  await page.getByRole("button", { name: "Change language" }).click();
  await page.getByRole("menuitemradio", { name: /ES/ }).click();
  await form.getByLabel("TU CORREO").fill("fan@example.com");
  await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: "ÚNETE A LA CULTURA" }).click();
  await expect(form.getByRole("button", { name: "GUARDANDO…" })).toBeDisabled();
  await expect(
    page.getByRole("link", { name: "Descargar wallpaper de Acción" }),
  ).toHaveAttribute("href", capture.magnetUrl);
  await mkdir("artifacts/qa-stay-close", { recursive: true });
  await page.screenshot({
    path: "artifacts/qa-stay-close/capture-success-es.png",
  });
});
test("verified return grants access, survives reload and never trusts session ID alone", async ({
  page,
}) => {
  await page.route("**/functions/v1/**", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: route.request().url().endsWith("checkout-status")
          ? {
              status: "completed",
              amountMinor: 500,
              currency: "usd",
              purpose: "vault_unlock",
              delivery: "pending",
              accessToken: "scoped-access",
              eventId: "purchase:test",
            }
          : {
              links: [
                {
                  title: "Acción wallpaper pack",
                  url: "https://storage.example.com/private-signed-download",
                },
              ],
            },
      },
    }),
  );
  await page.goto("/?checkout=return#status=scoped-status");
  await expect(
    page.getByText("Payment confirmed. Thank you for supporting Jona."),
  ).toBeVisible();
  await expect(page).toHaveURL("/");
  await page.reload();
  await expect(
    page.getByText("Payment confirmed. Thank you for supporting Jona."),
  ).toBeVisible();
  await page.getByRole("button", { name: "OPEN MY DOWNLOAD" }).click();
  await expect(
    page.getByRole("link", { name: "Download Acción wallpaper pack" }),
  ).toBeVisible();
  await page.screenshot({
    path: "artifacts/qa-phase1/vault-unlocked-mock.png",
  });
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.goto("/?session_id=cs_test");
  await expect(page.getByRole("dialog")).toBeHidden();
});
test("network failure keeps input and expired/invalid recovery is honest", async ({
  page,
}) => {
  await page.route("**/functions/v1/**", (route) =>
    route.fulfill({
      status: 401,
      json: {
        success: false,
        error: {
          code: "unauthorized",
          message:
            "This link has expired or is invalid. Request a new access email.",
          retryable: false,
        },
      },
    }),
  );
  await page.goto("/#access=bad");
  await page.getByRole("button", { name: "OPEN MY DOWNLOAD" }).click();
  await expect(page.getByText(/This link has expired/)).toBeVisible();
  await page.keyboard.press("Escape");
  await rejectOptionalTracking(page);
  await page
    .getByRole("button", { name: "Already purchased? Recover access" })
    .click();
  await page.getByLabel("Purchase email").fill("fan@example.com");
  await page.getByRole("button", { name: "REQUEST ACCESS LINKS" }).click();
  await expect(page.getByLabel("Purchase email")).toHaveValue(
    "fan@example.com",
  );
});
test("consent links require explicit action and show localized invalid-link outcomes", async ({
  page,
}) => {
  const requests: { action: string; token: string }[] = [];
  await page.addInitScript(() => {
    const locale = new URL(location.href).searchParams.get("consent-locale");
    if (locale === "en" || locale === "es")
      localStorage.setItem("jona:locale", locale);
  });
  await page.route("**/functions/v1/manage-consent", (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    return route.fulfill(
      body.token === "fresh-confirmation"
        ? {
            json: { success: true, data: { message: "Confirmed" } },
          }
        : {
            status: 401,
            json: {
              success: false,
              error: {
                code: "unauthorized",
                message:
                  "This link has expired or is invalid. Request a new access email.",
                retryable: false,
              },
            },
          },
    );
  });
  for (const locale of ["en", "es"] as const) {
    const copy =
      locale === "en"
        ? {
            confirm: "CONFIRM MUSIC UPDATES",
            unsubscribe: "UNSUBSCRIBE",
            confirmationInvalid:
              "This confirmation link is no longer valid. To request music updates, sign up again and choose email updates.",
            unsubscribeInvalid:
              "This unsubscribe link has expired or is invalid. Your preferences have not changed.",
            confirmed: "Your music updates are confirmed.",
          }
        : {
            confirm: "CONFIRMAR NOVEDADES MUSICALES",
            unsubscribe: "CANCELAR SUSCRIPCIÓN",
            confirmationInvalid:
              "Este enlace de confirmación ya no es válido. Para pedir novedades musicales, vuelve a registrarte y elige recibir novedades por correo.",
            unsubscribeInvalid:
              "Este enlace para cancelar la suscripción caducó o no es válido. Tus preferencias no han cambiado.",
            confirmed: "Confirmaste las novedades musicales.",
          };
    for (const action of ["confirm", "unsubscribe"] as const) {
      const before = requests.length;
      await page.goto(
        `/?consent-locale=${locale}&case=${action}#${action}=legacy-link`,
      );
      const button = page.getByRole("button", {
        name: copy[action],
        exact: true,
      });
      await expect(button).toBeVisible();
      expect(requests).toHaveLength(before);
      await button.click();
      await expect(page.getByRole("dialog").getByRole("status")).toHaveText(
        action === "confirm"
          ? copy.confirmationInvalid
          : copy.unsubscribeInvalid,
      );
      expect(requests.at(-1)).toEqual({ action, token: "legacy-link" });
      await expect(page.getByRole("dialog")).not.toContainText(copy.confirmed);
    }
    await page.goto(
      `/?consent-locale=${locale}&case=fresh#confirm=fresh-confirmation`,
    );
    await page.getByRole("button", { name: copy.confirm, exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("status")).toHaveText(
      copy.confirmed,
    );
    await expect(page.getByRole("dialog").getByRole("status")).toBeFocused();
    await expect(
      page.getByRole("button", { name: copy.confirm, exact: true }),
    ).toHaveCount(0);
  }
});
test("email delivery states stay distinct while paid download access remains available", async ({
  page,
}) => {
  let delivery = "disabled";
  await page.route("**/functions/v1/**", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          status: "completed",
          amountMinor: 500,
          currency: "usd",
          purpose: "vault_unlock",
          delivery,
          accessToken: "scoped-access",
        },
      },
    }),
  );
  for (const [state, message] of [
    ["disabled", "Email delivery is currently disabled."],
    ["queued", "Your receipt/access email is queued."],
    ["sent", "The provider accepted your access email."],
    ["failed", "Your receipt/access email failed."],
    ["quarantined", "Your receipt/access email is on hold"],
    ["skipped", "Your receipt/access email was not sent."],
    ["unknown", "Email delivery status is unavailable."],
    ["pending", "Email delivery status is unavailable."],
  ]) {
    delivery = state;
    await page.goto(`/?delivery-test=${state}#status=scoped-status`);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(message);
    await expect(
      dialog.getByRole("button", { name: "OPEN MY DOWNLOAD" }),
    ).toBeEnabled();
    if (state !== "sent")
      await expect(dialog).not.toContainText("The provider accepted");
    if (state !== "queued")
      await expect(dialog).not.toContainText("email is queued");
  }
});

test("disabled capture and recovery are truthful in English and Spanish without hiding the free reward", async ({
  page,
}) => {
  await page.route("**/functions/v1/**", (route) => {
    const name = route.request().url().split("/").pop();
    expect(["capture-fan", "recover-access"]).toContain(name);
    return route.fulfill({
      json: {
        success: true,
        data:
          name === "capture-fan"
            ? { ...capture, delivery: "disabled" }
            : {
                delivery: "disabled",
                message: "Email recovery is currently disabled.",
              },
      },
    });
  });
  for (const locale of ["en", "es"] as const) {
    await page.goto("/");
    await page.evaluate(
      (value) => localStorage.setItem("jona:locale", value),
      locale,
    );
    await page.reload();
    await rejectOptionalTracking(page);
    const copy =
      locale === "en"
        ? {
            disabled: "Email delivery is currently disabled",
            reward: "Download Acción wallpaper",
            recovery: "Email recovery is currently disabled",
          }
        : {
            disabled: "El envío de correo está desactivado",
            reward: "Descargar wallpaper de Acción",
            recovery: "La recuperación por correo está desactivada",
          };
    const form = page.locator(".stay-form");
    await form.getByRole("textbox").fill("fan@example.com");
    await form.getByRole("checkbox").check();
    await form.getByRole("button").click();
    await expect(page.locator(".stay-confirmation-consent")).toContainText(
      copy.disabled,
    );
    await expect(page.getByRole("link", { name: copy.reward })).toHaveAttribute(
      "href",
      capture.magnetUrl,
    );
    await page.locator(".recover-access").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").fill("fan@example.com");
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toContainText(copy.recovery);
  }
});
test("responsive header bounds, modal keyboard trap and no horizontal overflow", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  for (const width of [
    320, 390, 480, 640, 768, 820, 900, 950, 1024, 1200, 1440,
  ]) {
    await page.setViewportSize({ width, height: 920 });
    await expectResponsiveLayout(page);
  }
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "SUPPORT THE MUSIC" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "Close dialog" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "CONTINUE TO STRIPE" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Close dialog" }),
  ).toBeFocused();
  const amount = dialog.getByLabel("Custom amount (USD)");
  await amount.fill("4.99");
  await expect(amount).toHaveAccessibleDescription(/choose an amount/i);
  await page.keyboard.press("Tab");
  const policy = dialog.locator("summary");
  await expect(policy).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText(/leave Stripe Checkout/i)).toBeVisible();
  await amount.fill("5");
  await expect(dialog.getByText(/one-time payment in USD/i)).toBeInViewport();
  await expect(
    dialog.getByRole("button", { name: "CONTINUE TO STRIPE" }),
  ).toBeInViewport();
  await dialog.screenshot({ path: testInfo.outputPath("support-en-320.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Change language" }).click();
  await page.getByRole("menuitemradio", { name: /ES/ }).click();
  await page.getByRole("button", { name: "Abrir menú" }).click();
  await page.getByRole("button", { name: "APOYA LA MÚSICA" }).click();
  const spanish = page.getByRole("dialog", { name: "Apoya la música" });
  await expect(spanish.getByText(/pago único en USD/i)).toBeInViewport();
  await spanish.getByLabel("Otra cantidad (USD)").fill("5,25");
  await expect(
    spanish.getByRole("button", { name: "CONTINUAR A STRIPE" }),
  ).toBeInViewport();
  await expect(
    spanish.getByRole("button", { name: "CONTINUAR A STRIPE" }),
  ).toBeEnabled();
  await spanish.locator("summary").click();
  await expect(
    spanish.getByText(/normas de protección al consumidor/i),
  ).toBeVisible();
  await dialog.screenshot({ path: testInfo.outputPath("support-es-320.png") });
  await page.setViewportSize({ width: 1440, height: 920 });
  await expect(spanish.getByText(/pago único en USD/i)).toBeInViewport();
  await expect(
    spanish.getByRole("button", { name: "CONTINUAR A STRIPE" }),
  ).toBeInViewport();
  await dialog.screenshot({ path: testInfo.outputPath("support-es-1440.png") });
  await page.goto("/privacy");
  await expect(
    page.getByText(/Stripe gestiona los datos de pago y recopila tu correo/i),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cambiar idioma" }).click();
  await page.getByRole("menuitemradio", { name: /EN/ }).click();
  await expect(
    page.getByText(/Stripe handles payment details and collects your email/i),
  ).toBeVisible();
});

test("expired support resumes with the saved amount as a new attempt", async ({
  page,
}) => {
  await page.route("**/functions/v1/checkout-status", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          status: "expired",
          amountMinor: 3000,
          currency: "usd",
          purpose: "tip",
          delivery: "pending",
        },
      },
    }),
  );
  await page.goto("/#status=expired-scoped-status");
  await page.getByRole("button", { name: "START A NEW CHECKOUT" }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Support the Music" })
      .getByRole("button", { name: "$30", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("guest Support distinguishes cancellation, pending confirmation and verified payment", async ({
  page,
}) => {
  let paid = false;
  await page.route("**/functions/v1/checkout-status", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          purpose: "tip",
          amountMinor: 500,
          currency: "usd",
          delivery: "disabled",
          status: paid ? "completed" : "pending_payment",
        },
      },
    }),
  );
  await page.goto("/?checkout=cancel#status=scoped-test-status");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("You canceled checkout.");
  await expect(dialog).toContainText("check its status before trying again");
  await expect(dialog).not.toContainText(/download|payment confirmed/i);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await page.goto("/?checkout=return#status=scoped-test-status");
  await expect(dialog).toContainText(
    "Waiting for verified payment confirmation.",
  );
  paid = true;
  await dialog.getByRole("button", { name: "CHECK PAYMENT AGAIN" }).click();
  await expect(dialog).toContainText(
    "Payment confirmed. Thank you for supporting Jona.",
  );
  await expect(dialog).not.toContainText(/download|email delivery|receipt/i);
  await expect(dialog).toHaveAccessibleName("Your contribution");

  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Change language" }).click();
  await page.getByRole("menuitemradio", { name: /ES/ }).click();
  paid = false;
  await page.goto("/?checkout=cancel#status=scoped-test-status");
  await expect(dialog).toContainText("Saliste de Stripe Checkout.");
  await expect(dialog).not.toContainText(/descarga|pago confirmado/i);
  await dialog.getByRole("button", { name: "Cerrar diálogo" }).click();
  await page.goto("/?checkout=return#status=scoped-test-status");
  await expect(dialog).toContainText(
    "Esperando la confirmación verificada del pago.",
  );
  paid = true;
  await dialog
    .getByRole("button", { name: "VOLVER A VERIFICAR EL PAGO" })
    .click();
  await expect(dialog).toContainText(
    "Pago confirmado. Gracias por apoyar a Jona.",
  );
  await expect(dialog).toHaveAccessibleName("Tu aporte");
  if (process.env.VITE_PAYMENT_SUPPORT_EMAIL)
    await expect(
      dialog.getByRole("link", {
        name: "Ayuda con pagos o reembolsos por correo",
      }),
    ).toHaveAttribute(
      "href",
      `mailto:${process.env.VITE_PAYMENT_SUPPORT_EMAIL}`,
    );
});
