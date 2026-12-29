import { useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Copy,
  ExternalLink,
  Link2,
} from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  landingPageRanges,
  trafficGroups,
  type TrafficGroup,
  type ReleaseCounter,
  type AcquisitionTotals,
  type LandingPageRange,
  type LandingPageTotals,
  type StudioLandingPagesReport,
} from "../../../supabase/shared/landing-pages";
import { easternDay } from "../../../supabase/shared/studio-content";
import { runtime } from "../../config/runtime";
import {
  getStreamingLinks,
  platformNames,
  streamingPlatforms,
} from "../../config/streaming";
import { artist, releases } from "../../data/content";
import {
  getReleaseUrl,
  resolveReleasePublication,
} from "../../data/releaseMetadata";
import type { MusicRelease } from "../../domain/types";
import { LandingCampaignLink } from "./LandingCampaignLink";
import { Metric, StudioHeading, StudioLoad } from "./StudioViews";
import { useStudioRequest } from "./client";
import "./studio-landing-pages.css";

const eligibleReleases = releases.filter(
  ({ artistId }) => artistId === artist.id,
);
const pagePath = "/landing-pages";
const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});
const easternDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "America/New_York",
});
const dayLabel = (day: string) =>
  easternDate.format(new Date(day.length === 10 ? day + "T12:00:00Z" : day));
const sessionRate = (value: { sessions: number; clicked_sessions: number }) =>
  value.sessions ? value.clicked_sessions / value.sessions : null;
const formatCount = (value: number | undefined) =>
  value === undefined ? "—" : count.format(value);
const formatRate = (rate: number | null) =>
  rate === null ? "—" : percent.format(rate);

function RangeControl({
  days,
  onChange,
}: {
  days: LandingPageRange;
  onChange: (days: LandingPageRange) => void;
}) {
  return (
    <label className="landing-date">
      Date range
      <select
        value={days}
        onChange={(event) =>
          onChange(Number(event.target.value) as LandingPageRange)
        }
      >
        {landingPageRanges.map((range) => (
          <option key={range} value={range}>
            Last {range} days
          </option>
        ))}
      </select>
    </label>
  );
}

function LandingMetrics({ totals }: { totals: LandingPageTotals }) {
  return (
    <div className="studio-metrics studio-metrics-three landing-metrics">
      <Metric
        label="Page views"
        value={count.format(totals.views)}
        detail="Recorded release landing page views"
      />
      <Metric
        label="Streaming clicks"
        value={count.format(totals.clicks)}
        detail="Recorded clicks to streaming services"
      />
      <Metric
        label="Outbound session rate"
        value={formatRate(sessionRate(totals))}
        detail="Share of measured release-page sessions with a streaming click"
      />
    </div>
  );
}

function Performance({
  report,
  activity,
}: {
  report: StudioLandingPagesReport;
  activity?: StudioLandingPagesReport["daily_eastern"];
}) {
  const { daily_eastern: periods, totals } = report;
  const daily = activity ?? periods;
  const hasActivity = daily.some(
    ({ views, clicks }) => views > 0 || clicks > 0,
  );
  const peak = Math.max(
    1,
    ...daily.map(({ views, clicks }) => Math.max(views, clicks)),
  );

  return (
    <section className="studio-panel" aria-labelledby="landing-performance">
      <div className="studio-panel-head landing-wrap">
        <div>
          <h2 id="landing-performance">Daily performance</h2>
          <p>Eastern time · Includes today’s activity so far</p>
        </div>
        {hasActivity && (
          <div className="landing-chart-legend">
            <span>
              <i className="landing-views-key" aria-hidden="true" />
              Page views
            </span>
            <span>
              <i className="landing-clicks-key" aria-hidden="true" />
              Streaming clicks
            </span>
          </div>
        )}
      </div>
      {hasActivity ? (
        <>
          <div className="landing-chart-layout" aria-hidden="true">
            <div className="landing-chart-scale">
              <span>{count.format(peak)}</span>
              <span>0</span>
            </div>
            <div className="studio-chart landing-chart">
              {daily.map(({ day, views, clicks }) => (
                <div
                  className="studio-chart-slot"
                  key={day}
                  title={`${dayLabel(day)} · ${formatCount(views)} page views · ${formatCount(clicks)} streaming clicks`}
                >
                  <span
                    className="landing-views-key"
                    style={{ height: `${(views / peak) * 100}%` }}
                  />
                  <span
                    className="landing-clicks-key"
                    style={{ height: `${(clicks / peak) * 100}%` }}
                  />
                </div>
              ))}
            </div>
            <div className="studio-chart-foot">
              <span>{dayLabel(daily[0].day)}</span>
              <span>{dayLabel(daily[daily.length - 1].day)}</span>
            </div>
          </div>
          <details className="landing-daily-data">
            <summary>View daily counts</summary>
            <div className="studio-table-scroll">
              <table aria-label="Daily counts in Eastern time">
                <thead>
                  <tr>
                    <th scope="col">Day</th>
                    <th scope="col">Page views</th>
                    <th scope="col">Streaming clicks</th>
                  </tr>
                </thead>
                <tbody>
                  {daily.map(({ day, views, clicks }) => (
                    <tr key={day}>
                      <th scope="row">{dayLabel(day)}</th>
                      <td>{formatCount(views)}</td>
                      <td>{formatCount(clicks)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      ) : (
        <p className="studio-empty">
          No page views or streaming clicks for this date range.
        </p>
      )}
      {!activity &&
        report.first_event_at &&
        daily[0] &&
        easternDay(new Date(report.first_event_at)) > daily[0].day && (
          <p className="studio-note">
            Earliest retained event on {dayLabel(report.first_event_at)}.
          </p>
        )}
      {!activity && (
        <p className="studio-note">
          {hasActivity &&
            `${count.format(totals.sessions)} measured release-page sessions. A visit to multiple releases contributes one session per release. `}
          Reports include eligible activity from visitors who accepted
          analytics.
        </p>
      )}
    </section>
  );
}

function summarize(rows: ReleaseCounter[]) {
  const totals = { views: 0, clicks: 0, starts: 0, completions: 0 };
  const platforms = new Map<string, number>();
  for (const { event, n, platform } of rows) {
    if (event === "release_view") totals.views += n;
    if (event === "preview_start") totals.starts += n;
    if (event === "preview_complete") totals.completions += n;
    if (event === "streaming_click") {
      totals.clicks += n;
      platforms.set(platform, (platforms.get(platform) ?? 0) + n);
    }
  }
  return {
    ...totals,
    platforms,
    ratio: totals.views
      ? ((totals.clicks * 100) / totals.views).toFixed(1)
      : "—",
  };
}

function AggregateActivity({ report }: { report: StudioLandingPagesReport }) {
  const [filter, setFilter] = useState<TrafficGroup | "all">("all");
  const { rows, first_day } = report.aggregate!;
  const groups = [...new Set(rows.map((row) => row.traffic))];
  const selected = filter !== "all" && groups.includes(filter) ? filter : "all";
  const matching =
    selected === "all" ? rows : rows.filter((row) => row.traffic === selected);
  const summary = summarize(matching);
  const daily = report.daily_eastern
    .filter(({ day }) => first_day && day >= first_day)
    .map(({ day }) => {
      const { views, clicks } = summarize(
        matching.filter((row) => row.day === day),
      );
      return { day, views, clicks };
    });
  return (
    <>
      <div className="studio-panel-head landing-wrap">
        <div>
          <h2>Aggregate activity</h2>
          <p>
            {first_day ? "First recorded " + dayLabel(first_day) + " ET. " : ""}
            Clicks can repeat. Streams and Meta conversions are measured
            separately.
          </p>
        </div>
        {groups.length > 0 && (
          <label className="landing-date">
            Campaign or source
            <select
              value={selected}
              onChange={(e) => setFilter(e.target.value as typeof filter)}
            >
              <option value="all">All activity</option>
              {groups.map((group) => (
                <option key={group} value={group}>
                  {group === "12_uvas_nye_2027"
                    ? "12 Uvas · Intellijend · New Year 2027"
                    : trafficGroups[group].join(" · ")}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {!rows.length ? (
        <p className="studio-panel studio-empty">
          No aggregate counts for this date range. Earlier session history
          appears below.
        </p>
      ) : (
        <>
          <div className="studio-metrics studio-metrics-three landing-metrics">
            <Metric
              label="Measured views"
              value={formatCount(summary.views)}
              detail="Release page views"
            />
            <Metric
              label="Measured clicks"
              value={formatCount(summary.clicks)}
              detail="Outbound streaming link clicks"
            />
            <Metric
              label="Clicks per 100 views"
              value={summary.ratio}
              detail="Can exceed 100 when listeners click more than once"
            />
          </div>
          <section
            className="studio-panel"
            aria-label="Aggregate streaming breakdown"
          >
            <div className="studio-panel-head">
              <div>
                <h2>Streaming destinations</h2>
                <p>
                  {formatCount(summary.starts)} preview starts ·{" "}
                  {formatCount(summary.completions)} completions
                </p>
              </div>
            </div>
            <div className="studio-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Service</th>
                    <th>Clicks</th>
                    <th>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {streamingPlatforms.map((platform) => {
                    const n = summary.platforms.get(platform) ?? 0;
                    return (
                      <tr key={platform}>
                        <th scope="row">{platformNames[platform]}</th>
                        <td>{formatCount(n)}</td>
                        <td>
                          {formatRate(
                            summary.clicks ? n / summary.clicks : null,
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
          <Performance report={report} activity={daily} />
          <section className="studio-panel" aria-label="Campaign totals">
            <div className="studio-panel-head">
              <div>
                <h2>All campaigns and sources</h2>
                <p>
                  Select a source above to see its destinations and daily
                  activity.
                </p>
              </div>
            </div>
            <div className="studio-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Source</th>
                    <th>Medium</th>
                    <th>Views</th>
                    <th>Clicks</th>
                    <th>Clicks / 100 views</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => {
                    const result = summarize(
                      rows.filter((row) => row.traffic === group),
                    );
                    const [source, medium] = trafficGroups[group];
                    return (
                      <tr key={group}>
                        <th scope="row">
                          {group === "12_uvas_nye_2027" ? group : "—"}
                        </th>
                        <td>{source}</td>
                        <td>{medium}</td>
                        <td>{formatCount(result.views)}</td>
                        <td>{formatCount(result.clicks)}</td>
                        <td>{result.ratio}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      <h2>Consented sessions</h2>
      <p className="studio-note">
        {formatCount(report.totals.clicked_sessions)} of{" "}
        {formatCount(report.totals.sessions)} measured sessions included a
        streaming click. Session data covers all sources and may overlap with
        aggregate counts. Do not add the totals.
      </p>
    </>
  );
}

function TrackingStatus({
  report,
  error,
}: {
  report?: StudioLandingPagesReport;
  error?: string;
}) {
  const firstParty = report
    ? report.has_events
      ? "Events received"
      : "No events received yet"
    : error
      ? "Status unavailable"
      : "Checking status";
  return (
    <section
      className="studio-panel landing-tracking"
      aria-labelledby="landing-tracking"
    >
      <h2 id="landing-tracking">Tracking status</h2>
      <dl>
        <div>
          <dt>First-party analytics</dt>
          <dd>{firstParty}</dd>
        </div>
        <div>
          <dt>Meta Pixel</dt>
          <dd>
            {runtime.pixelConfigured
              ? "Pixel configured"
              : "Pixel not configured"}
          </dd>
        </div>
        <div>
          <dt>Meta event delivery</dt>
          <dd>
            <a
              className="studio-text-link"
              href="https://business.facebook.com/events_manager2/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Verify in Events Manager{" "}
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          </dd>
        </div>
      </dl>
    </section>
  );
}

type Sort = "date" | "views" | "clicks" | "rate";

function ReleaseDirectory({
  days,
  report,
  onCopy,
  openCampaign,
}: {
  days: LandingPageRange;
  report?: StudioLandingPagesReport;
  onCopy: (release: MusicRelease) => void;
  openCampaign: (release: MusicRelease) => void;
}) {
  const [sort, setSort] = useState<Sort>("date");
  const byRelease = new Map(
    report?.releases.map((row) => [row.release_id, row]),
  );
  const serverTime = report ? Date.parse(report.as_of) : undefined;
  const items = eligibleReleases
    .map((entry) => {
      const release = resolveReleasePublication(entry, serverTime);
      const item = byRelease.get(release.id);
      return {
        release,
        views: report ? (item?.views ?? 0) : undefined,
        clicks: report ? (item?.clicks ?? 0) : undefined,
        rate: item ? sessionRate(item) : null,
      };
    })
    .sort((a, b) => {
      const dateOrder = b.release.releaseDate.localeCompare(
        a.release.releaseDate,
      );
      if (sort === "date") return dateOrder;
      if (sort === "rate") return (b.rate ?? -1) - (a.rate ?? -1) || dateOrder;
      return (b[sort] ?? 0) - (a[sort] ?? 0) || dateOrder;
    });
  const rangeQuery = days === 30 ? "" : `?days=${days}`;

  return (
    <section className="studio-panel" aria-labelledby="landing-directory">
      <div className="studio-panel-head landing-wrap">
        <div>
          <h2 id="landing-directory">Release pages</h2>
          <p>Open a release to see its performance and traffic sources.</p>
        </div>
        <label className="landing-date">
          Sort by
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as Sort)}
          >
            <option value="date">Release date</option>
            <option value="views">Page views</option>
            <option value="clicks">Streaming clicks</option>
            <option value="rate">Outbound session rate</option>
          </select>
        </label>
      </div>
      <div
        className="studio-table-scroll"
        role="region"
        aria-label="Release pages table"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Release</th>
              <th scope="col">Status</th>
              <th scope="col">Views</th>
              <th scope="col">Clicks</th>
              <th scope="col">Outbound session rate</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map(({ release, views, clicks, rate }) => (
              <tr key={release.id}>
                <th scope="row">
                  <Link
                    className="landing-release-link"
                    to={`${pagePath}/${release.slug}${rangeQuery}`}
                  >
                    <img
                      src={release.coverArt}
                      alt=""
                      width="36"
                      height="36"
                      loading="lazy"
                    />
                    {release.title}
                  </Link>
                </th>
                <td>
                  <span className="studio-chip">
                    {release.publicationStatus === "upcoming"
                      ? "Scheduled"
                      : "Published"}
                  </span>
                </td>
                <td>{formatCount(views)}</td>
                <td>{formatCount(clicks)}</td>
                <td>{formatRate(rate)}</td>
                <td>
                  {release.publicationStatus !== "upcoming" && (
                    <div className="landing-row-actions">
                      <a
                        className="studio-icon-link"
                        href={getReleaseUrl(release.slug)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open public page"
                        aria-label={`Open public page for ${release.title}`}
                      >
                        <ExternalLink size={16} aria-hidden="true" />
                      </a>
                      <button
                        className="studio-icon-link"
                        onClick={() => onCopy(release)}
                        title="Copy landing page URL"
                        aria-label={`Copy landing page URL for ${release.title}`}
                      >
                        <Copy size={16} aria-hidden="true" />
                      </button>
                      <button
                        className="studio-icon-link"
                        onClick={() => openCampaign(release)}
                        title="Build campaign URL"
                        aria-label={`Build campaign URL for ${release.title}`}
                      >
                        <Link2 size={17} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LandingJourney({ totals }: { totals: LandingPageTotals }) {
  const steps = [
    ["Page views", totals.views],
    ["Preview starts", totals.preview_starts],
    ["Preview completions", totals.preview_completions],
    ["Streaming clicks", totals.clicks],
  ] as const;
  const peak = Math.max(1, ...steps.map(([, value]) => value));
  return (
    <section className="studio-panel" aria-labelledby="landing-journey">
      <div className="studio-panel-head">
        <div>
          <h2 id="landing-journey">Listener engagement</h2>
          <p>Recorded actions during the selected period</p>
        </div>
      </div>
      <dl className="landing-engagement">
        {steps.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{count.format(value)}</dd>
            <div className="landing-meter" aria-hidden="true">
              <span style={{ width: `${(value / peak) * 100}%` }} />
            </div>
          </div>
        ))}
      </dl>
      <p className="studio-note">
        Confirmed subscription attribution is unavailable for these landing page
        reports.
      </p>
    </section>
  );
}

function StreamingBreakdown({
  report,
  release,
}: {
  report: StudioLandingPagesReport;
  release: MusicRelease;
}) {
  const streams = getStreamingLinks(release);
  const allClicks = report.totals.clicks;
  return (
    <section className="studio-panel" aria-labelledby="landing-streaming">
      <div className="studio-panel-head">
        <div>
          <h2 id="landing-streaming">Streaming services</h2>
          <p>Share of recorded outbound clicks</p>
        </div>
      </div>
      {streams.length ? (
        <div className="studio-table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Service</th>
                <th scope="col">Clicks</th>
                <th scope="col">Share</th>
              </tr>
            </thead>
            <tbody>
              {streams.map(({ platform, name }) => {
                const clicks =
                  report.platforms.find((item) => item.platform === platform)
                    ?.clicks ?? 0;
                return (
                  <tr key={platform}>
                    <th scope="row">{name}</th>
                    <td>{count.format(clicks)}</td>
                    <td>{formatRate(allClicks ? clicks / allClicks : null)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="studio-empty">
          No streaming services are currently available for this release.
        </p>
      )}
      {report.platforms.some(
        ({ platform }) =>
          !streams.some((stream) => stream.platform === platform),
      ) && (
        <p className="studio-note">
          Total clicks include previously configured services.
        </p>
      )}
    </section>
  );
}

function AcquisitionCounts({ row }: { row: AcquisitionTotals }) {
  const tracked = row.captures > row.legacy;
  return (
    <>
      <td>{count.format(row.captures)}</td>
      <td>{tracked ? count.format(row.opt_ins) : "—"}</td>
      <td>{tracked ? count.format(row.pending) : "—"}</td>
      <td>{tracked ? count.format(row.confirmations) : "—"}</td>
      <td>
        {formatRate(row.opt_ins ? row.confirmations / row.opt_ins : null)}
      </td>
      <td>{tracked ? count.format(row.acquired) : "—"}</td>
    </>
  );
}

function Acquisition({ report }: { report: StudioLandingPagesReport }) {
  const data = report.acquisition;
  return (
    <section className="studio-panel" aria-labelledby="landing-acquisition">
      <div className="studio-panel-head">
        <div>
          <h2 id="landing-acquisition">Subscriber acquisition</h2>
          <p>
            Captures in this date range, grouped by release and last campaign
            touch.
          </p>
        </div>
      </div>
      {!data || !data.totals.captures ? (
        <p className="studio-empty">
          {data
            ? "No captures recorded for this date range."
            : "Acquisition reporting is unavailable."}
        </p>
      ) : (
        <>
          <div
            className="studio-table-scroll"
            role="region"
            aria-label="Subscriber acquisition table"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  {[
                    "Release",
                    "Campaign",
                    "Source / medium",
                    "Creative",
                    "Captures",
                    "Eligible opt-ins",
                    "Pending",
                    "Confirmations",
                    "Confirmation rate",
                    "New subscribers",
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row" colSpan={4}>
                    All captures
                  </th>
                  <AcquisitionCounts row={data.totals} />
                </tr>
                {data.groups.map((row) => (
                  <tr
                    key={JSON.stringify([
                      row.release_id,
                      row.campaign,
                      row.campaign_id,
                      row.source,
                      row.medium,
                      row.content,
                    ])}
                  >
                    <th scope="row">
                      {eligibleReleases.find(
                        (item) => item.id === row.release_id,
                      )?.title ?? "Unattributed"}
                    </th>
                    <td>
                      {row.campaign ?? row.campaign_id ?? "Untagged"}
                      {row.campaign && row.campaign_id && (
                        <small className="landing-campaign-id">
                          ID {row.campaign_id}
                        </small>
                      )}
                    </td>
                    <td>
                      {row.source ?? "Direct / unknown"}
                      {row.medium && (
                        <small className="landing-campaign-id">
                          {row.medium}
                        </small>
                      )}
                    </td>
                    <td>{row.content ?? "—"}</td>
                    <AcquisitionCounts row={row} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="studio-note">
            Confirmation rate counts grants per eligible opt-in, including
            resubscriptions. New subscribers count first confirmations only.
            Pending links expire after 48 hours.
          </p>
          {data.totals.legacy > 0 && (
            <p className="studio-note">
              {count.format(data.totals.legacy)} earlier captures have no
              tracked outcome. Only the capture count includes them.
            </p>
          )}
          {data.truncated && (
            <p className="studio-note">
              Showing the top 100 groups by new subscribers. Totals include all
              groups.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function TrafficBreakdown({ report }: { report: StudioLandingPagesReport }) {
  const showTerm = report.traffic.some(({ term }) => term);
  return (
    <section className="studio-panel" aria-labelledby="landing-traffic">
      <div className="studio-panel-head">
        <div>
          <h2 id="landing-traffic">Traffic sources and campaigns</h2>
          <p>
            Only sessions with site analytics enabled appear here. Each session
            keeps its entry tags and counts once toward the outbound rate even
            with multiple clicks. Clicks do not confirm playback or a purchase.
            Meta and Intellijend may report different totals because ad consent,
            attribution windows and blocking vary.
          </p>
        </div>
      </div>
      {report.traffic.length ? (
        <div
          className="studio-table-scroll"
          role="region"
          aria-label="Traffic breakdown table"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">Medium</th>
                <th scope="col">Campaign</th>
                <th scope="col">Creative</th>
                {showTerm && <th scope="col">Term</th>}
                <th scope="col">Page views</th>
                <th scope="col">Sessions</th>
                <th scope="col">Sessions with clicks</th>
                <th scope="col">Streaming clicks</th>
                <th scope="col">Outbound session rate</th>
              </tr>
            </thead>
            <tbody>
              {report.traffic.map((row) => (
                <tr
                  key={JSON.stringify([
                    row.source,
                    row.medium,
                    row.campaign,
                    row.content,
                    row.term,
                    row.campaign_id,
                  ])}
                >
                  <th scope="row">{row.source ?? "Direct / unknown"}</th>
                  <td>{row.medium ?? "—"}</td>
                  <td>
                    {row.campaign ?? row.campaign_id ?? "—"}
                    {row.campaign && row.campaign_id && (
                      <small className="landing-campaign-id">
                        ID {row.campaign_id}
                      </small>
                    )}
                  </td>
                  <td>{row.content ?? "—"}</td>
                  {showTerm && <td>{row.term ?? "—"}</td>}
                  <td>{count.format(row.views)}</td>
                  <td>{count.format(row.sessions)}</td>
                  <td>{count.format(row.clicked_sessions)}</td>
                  <td>{count.format(row.clicks)}</td>
                  <td>{formatRate(sessionRate(row))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="studio-empty">No traffic recorded for this date range.</p>
      )}
      {report.traffic_truncated && (
        <p className="studio-note">
          Showing the highest-volume traffic groups. Summary counts include all
          recorded traffic.
        </p>
      )}
    </section>
  );
}

const insightThresholds = {
  previewSessions: 30,
  previewClickRate: 1 / 3,
  pageViews: 30,
  untaggedViewShare: 0.5,
};

function LandingInsights({ report }: { report: StudioLandingPagesReport }) {
  const { totals, traffic, traffic_truncated } = report;
  const previewClickRate = totals.preview_sessions
    ? totals.preview_and_click_sessions / totals.preview_sessions
    : null;
  const untaggedViews = traffic.reduce(
    (sum, row) => sum + (row.source ? 0 : row.views),
    0,
  );
  const enoughPreview =
    totals.preview_sessions >= insightThresholds.previewSessions;
  const enoughViews =
    !traffic_truncated && totals.views >= insightThresholds.pageViews;
  const previewOpportunity =
    enoughPreview &&
    previewClickRate !== null &&
    previewClickRate < insightThresholds.previewClickRate;
  const attributionOpportunity =
    enoughViews &&
    untaggedViews / totals.views >= insightThresholds.untaggedViewShare;
  return (
    <section
      className="studio-panel landing-insights"
      aria-labelledby="landing-insights"
    >
      <div className="studio-panel-head">
        <h2 id="landing-insights">Insights</h2>
      </div>
      {previewOpportunity && (
        <p>
          {count.format(totals.preview_and_click_sessions)} of{" "}
          {count.format(totals.preview_sessions)} measured sessions with a
          preview also recorded a streaming click. Review the visibility of
          streaming links near the preview on mobile.
        </p>
      )}
      {attributionOpportunity && (
        <p>
          {count.format(untaggedViews)} of {count.format(totals.views)} views
          have an unknown source. Check that each paid placement uses a URL with
          source and campaign tags.
        </p>
      )}
      {!previewOpportunity && !attributionOpportunity && (
        <p>
          {enoughPreview || enoughViews
            ? "No preview or attribution opportunities flagged for this period."
            : "Collect at least 30 views or 30 measured sessions with a preview to assess engagement and attribution."}
        </p>
      )}
    </section>
  );
}

function LandingPagesWorkspace({
  accessToken,
  entry,
}: {
  accessToken: string;
  entry?: MusicRelease;
}) {
  const [params, setParams] = useSearchParams();
  const days =
    landingPageRanges.find((range) => String(range) === params.get("days")) ??
    30;
  const [campaign, setCampaign] = useState<MusicRelease>();
  const [copy, setCopy] = useState<{
    url: string;
    success: boolean;
    title: string;
  }>();
  const {
    data: report,
    error,
    retry,
  } = useStudioRequest<StudioLandingPagesReport>(accessToken, {
    view: "landing_pages",
    days,
    ...(entry && { releaseId: entry.id }),
  });
  const appliedTime = report ? Date.parse(report.as_of) : undefined;
  const release = entry && resolveReleasePublication(entry, appliedTime);
  const published = release && release.publicationStatus !== "upcoming";
  const range = (
    <RangeControl
      days={days}
      onChange={(next) => setParams(next === 30 ? {} : { days: String(next) })}
    />
  );

  async function copyPublicUrl(selected: MusicRelease) {
    const url = getReleaseUrl(selected.slug);
    try {
      await navigator.clipboard.writeText(url);
      setCopy({ url, success: true, title: selected.title });
    } catch {
      setCopy({ url, success: false, title: selected.title });
    }
  }

  return (
    <>
      {release ? (
        <>
          <Link
            className="studio-text-link landing-back"
            to={days === 30 ? pagePath : `${pagePath}?days=${days}`}
          >
            <ArrowLeft size={16} aria-hidden="true" /> Landing pages
          </Link>
          <div className="landing-title-row">
            <img src={release.coverArt} alt="" width="80" height="80" />
            <StudioHeading title={release.title}>
              {release.artistCredit ?? artist.displayName} ·{" "}
              {published ? "Published" : "Scheduled"}
            </StudioHeading>
            {range}
          </div>
          {published && (
            <div className="landing-public">
              <label>
                Public URL
                <input
                  readOnly
                  value={getReleaseUrl(release.slug)}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
              <div className="landing-public-actions">
                <button
                  className="studio-button"
                  onClick={() => void copyPublicUrl(release)}
                >
                  <Copy size={16} aria-hidden="true" /> Copy URL
                </button>
                <a
                  className="studio-button"
                  href={getReleaseUrl(release.slug)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open page <ArrowUpRight size={16} aria-hidden="true" />
                </a>
                <button
                  className="studio-button"
                  onClick={() => setCampaign(release)}
                >
                  <Link2 size={16} aria-hidden="true" /> Campaign URL
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="landing-title-row">
          <StudioHeading title="Landing pages">
            Understand how listeners discover and engage with your music.
          </StudioHeading>
          {range}
        </div>
      )}

      <p className="landing-copy-status" role="status">
        {copy?.success
          ? `URL copied for ${copy.title}.`
          : copy
            ? "Select the URL to copy it manually."
            : ""}
      </p>
      {copy && !copy.success && !release && (
        <input
          className="landing-copy-fallback"
          readOnly
          aria-label="Landing page URL to copy"
          value={copy.url}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}

      {report ? (
        <>
          {release && report.aggregate && (
            <AggregateActivity key={release.id + days} report={report} />
          )}
          <LandingMetrics totals={report.totals} />
          {release && report.aggregate ? (
            <details>
              <summary>Daily session activity</summary>
              <Performance report={report} />
            </details>
          ) : (
            <Performance report={report} />
          )}
        </>
      ) : (
        <StudioLoad error={error} retry={retry} />
      )}

      {release ? (
        report && (
          <>
            <div className="studio-overview-grid">
              <LandingJourney totals={report.totals} />
              <StreamingBreakdown report={report} release={release} />
            </div>
            <TrafficBreakdown report={report} />
            <LandingInsights report={report} />
          </>
        )
      ) : (
        <>
          <ReleaseDirectory
            days={days}
            report={report}
            onCopy={(selected) => void copyPublicUrl(selected)}
            openCampaign={setCampaign}
          />
          <TrackingStatus report={report} error={error} />
        </>
      )}
      {report && <Acquisition report={report} />}
      {campaign && (
        <LandingCampaignLink
          release={campaign}
          close={() => setCampaign(undefined)}
        />
      )}
    </>
  );
}

export function StudioLandingPages({ accessToken }: { accessToken: string }) {
  const { slug } = useParams();
  const release = slug
    ? eligibleReleases.find((item) => item.slug === slug)
    : undefined;
  if (slug && !release)
    return (
      <>
        <StudioHeading title="Landing page unavailable">
          No release matches this landing page.
        </StudioHeading>
        <Link className="studio-text-link" to={pagePath}>
          <ArrowLeft size={16} aria-hidden="true" /> Landing pages
        </Link>
      </>
    );
  return (
    <LandingPagesWorkspace
      key={release?.id ?? "all"}
      accessToken={accessToken}
      entry={release}
    />
  );
}
