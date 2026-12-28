import catalog from "../../supabase/shared/catalog.json" with { type: "json" };
import targets from "../../supabase/shared/payment-targets.json";
export { catalog };
const pixelId = import.meta.env.VITE_META_PIXEL_ID?.trim() ?? "";
const pixelConfigured = /^\d{8,20}$/.test(pixelId);
const vercelEnvironment = import.meta.env.VITE_VERCEL_ENV;
const project = import.meta.env.VITE_SUPABASE_URL;
const paymentAllowed = import.meta.env.PROD
  ? location.origin === targets.productionSite &&
    vercelEnvironment === "production" &&
    project === targets.productionProject
  : import.meta.env.DEV &&
    !vercelEnvironment &&
    ((location.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(location.hostname)) ||
      location.origin === "https://localhost:5173") &&
    targets.localProjects.includes(project);

export const runtime = {
  // Read once before the router strips query parameters. Never persist review mode.
  commerceReview:
    import.meta.env.PROD &&
    vercelEnvironment === "preview" &&
    location.hostname.endsWith(".vercel.app") &&
    !paymentAllowed &&
    new URLSearchParams(location.search).get("review") === "commerce",
  paymentApi: paymentAllowed ? `${project}/functions/v1` : "",
  laCulturaWallpapers: import.meta.env.VITE_LA_CULTURA_WALLPAPERS === "true",
  supportEnabled:
    paymentAllowed && import.meta.env.VITE_SUPPORT_ENABLED === "true",
  commerceEnabled:
    paymentAllowed && import.meta.env.VITE_COMMERCE_ENABLED === "true",
  paymentSupportEmail: import.meta.env.VITE_PAYMENT_SUPPORT_EMAIL?.trim() ?? "",
  paymentTestApi:
    paymentAllowed &&
    import.meta.env.DEV &&
    location.protocol === "http:" &&
    location.hostname === "localhost" &&
    import.meta.env.VITE_PAYMENT_TEST_API ===
      "http://127.0.0.1:54324/functions/v1"
      ? import.meta.env.VITE_PAYMENT_TEST_API
      : "",
  api: import.meta.env.VITE_SUPABASE_URL
    ? `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`
    : "",
  publishableKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "",
  isProductionSite:
    import.meta.env.PROD &&
    location.origin === "https://jonaferreira.com" &&
    (!vercelEnvironment || vercelEnvironment === "production"),
  pixelId,
  pixelConfigured,
};
