import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Connect } from "vite";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { releases } from "./src/data/content";
import { getReleaseMetadata } from "./src/data/releaseMetadata";
import { spanish } from "./src/i18n/site";

// Vite doesn't execute Vercel functions. Only the published 30s clip may
// cross the source-media boundary, even if the local file is replaced.
function installLocalPreview({ middlewares }: { middlewares: Connect.Server }) {
  const release = releases.find(({ slug }) => slug === "sayyouluvme");
  middlewares.use(async (request, response, next) => {
    if (request.url?.split("?")[0] !== "/api/sayyouluvme-preview")
      return next();
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (
      !["GET", "HEAD"].includes(request.method ?? "") ||
      !release?.publishAt ||
      !(Date.now() >= Date.parse(release.publishAt))
    ) {
      response.writeHead(404).end();
      return;
    }
    const audio = await readFile(
      "source-media/sayyouluvme/sayyouluvme-preview-30s.m4a",
    ).catch(() => null);
    if (
      !audio ||
      createHash("sha256").update(audio).digest("hex") !==
        "8a2a19629eb942b5ec2d352453fdd068a92a792902964d7357ce6503b2e6b0a7"
    ) {
      response.writeHead(404).end();
      return;
    }
    const range = request.headers.range;
    const match = range?.match(/^bytes=(\d*)-(\d*)$/);
    const size = audio.length;
    const start =
      match && !match[1]
        ? Math.max(0, size - Number(match[2]))
        : Number(match?.[1] || 0);
    const end =
      match?.[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if ((range && !match) || start > end) {
      response.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
      return;
    }
    if (range)
      response.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    response.writeHead(range ? 206 : 200, {
      "Content-Type": "audio/mp4",
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
      "X-Content-Type-Options": "nosniff",
    });
    response.end(
      request.method === "HEAD" ? undefined : audio.subarray(start, end + 1),
    );
  });
}

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export default defineConfig({
  plugins: [
    {
      name: "local-sayyouluvme-preview",
      configureServer: installLocalPreview,
      configurePreviewServer: installLocalPreview,
    },
    react(),
    tailwindcss(),
    {
      name: "page-html",
      apply: "build",
      generateBundle: {
        order: "post",
        handler(_options, bundle) {
          const document = bundle["index.html"];
          if (document?.type !== "asset" || typeof document.source !== "string")
            return;
          // Share the SPA entry point while serving metadata to crawlers before JavaScript runs.
          const pages = [
            ...releases.map((release) => ({
              fileName: `music/${release.slug}.html`,
              ...getReleaseMetadata(release, "es"),
            })),
            { fileName: "privacy.html", ...spanish.privacy, tags: [] },
          ];
          for (const { fileName, title, description, tags } of pages) {
            const head = tags
              .map(({ tag, attrs }) => {
                const attributes = Object.entries(attrs)
                  .map(([name, value]) => `${name}="${escapeHtml(value)}"`)
                  .join(" ");
                return `<${tag} ${attributes} data-release-meta>`;
              })
              .join("\n");
            // Begin the anonymous policy request before the release bundle loads.
            const policy = fileName.startsWith("music/")
              ? `<script>
              try {
                if (location.origin === "https://jonaferreira.com" &&
                  (localStorage.getItem("jona:measurement") === null ||
                   localStorage.getItem("jona:landingMeasurement") === null)) {
                  window.releasePolicy = fetch("/api/measurement-policy", {
                    credentials: "omit", referrerPolicy: "no-referrer",
                    cache: "no-store", signal: AbortSignal.timeout(4000)
                  }).catch(() => null);
                }
              } catch {}
              </script>`
              : "";
            const source = document.source
              .replace("</head>", () => policy + "</head>")
              .replace(
                /<title>.*?<\/title>/,
                () => `<title>${escapeHtml(title)}</title>`,
              )
              .replace(
                /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
                () =>
                  `<meta name="description" content="${escapeHtml(description)}">`,
              )
              .replace("</head>", () => `${head}\n</head>`);
            this.emitFile({
              type: "asset",
              fileName,
              source,
            });
          }
        },
      },
    },
  ],
  server: {
    fs: {
      // Preserve Vite's default secret-file exclusions and exclude camera masters.
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/source-media/**",
      ],
    },
  },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"] },
});
