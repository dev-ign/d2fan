// Reserve the tab during user activation, before the checkout request awaits.
// Using the noopener window feature would also hide a successful window handle.
export function reserveCheckoutTab(message: string, language: string) {
  let tab: Window | null = null;
  try {
    tab = window.open("about:blank", "_blank");
    if (!tab) return null;
    tab.opener = null;
    if (tab.opener !== null) throw new Error("Could not isolate checkout");
    const doc = tab.document;
    doc.documentElement.lang = language;
    doc.title = message;
    const viewport = doc.createElement("meta");
    viewport.name = "viewport";
    viewport.content = "width=device-width, initial-scale=1";
    doc.head.append(viewport);
    const theme = getComputedStyle(document.documentElement);
    Object.assign(doc.body.style, {
      margin: "0",
      minHeight: "100dvh",
      display: "grid",
      placeItems: "center",
      background: theme.getPropertyValue("--ink-0"),
      color: theme.getPropertyValue("--bone-0"),
      font: "1rem system-ui",
    });
    doc.body.textContent = message;
    return tab;
  } catch {
    tab?.close();
    return null;
  }
}

export function stripeDestination(value: string | undefined) {
  if (!value?.startsWith("https://checkout.stripe.com/")) return null;
  const url = new URL(value);
  return url.origin === "https://checkout.stripe.com" ? url.href : null;
}
