import { catalog } from "./platform.ts";

export function validUserAgent(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1024 &&
    /^[!-~][ -~]*$/.test(value) &&
    /[a-z0-9]/i.test(value)
  );
}

export function websiteContext(req: Request, release: unknown) {
  const userAgent = req.headers.get("user-agent");
  if (!validUserAgent(userAgent)) return null;
  return {
    userAgent,
    ...(typeof release === "string" &&
    Object.hasOwn(catalog.releaseCampaigns, release)
      ? { release }
      : {}),
  };
}
