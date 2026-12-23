import { useCallback, useEffect, useRef, useState } from "react";
import { useHashId } from "../shell/deeplink";
import { api } from "../api";
import { Icon } from "../components/Icon";
import { Swatch } from "../components/Swatch";
import { fmtDateTime, fmtDuration, fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import { ImportDialog } from "../usage/ImportDialog";
import { JobDrawer, STATE_KEY, stateChipClass } from "../usage/JobDrawer";
import type { Job, UsageStatus } from "../usage/types";

const PAGE = 30;
const REFRESH_MS = 10_000;
const STATUS_CHIP: Partial<Record<UsageStatus, Key>> = {
  pending: "prints.status.pending", unknown: "prints.status.unknown", not_booked: "prints.status.notBooked", skipped: "prints.status.skipped",
};

export function PrintsScreen() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSpool, setNeedsSpool] = useState(false);
  const [openId, setOpenId] = useState<{ id: string; link: boolean } | null>(null);
  // #/prints/<id> (from a notification or the search) opens that print; #/prints closes it again.
  const [deepId, clearDeep] = useHashId("prints");
  const prevDeep = useRef<string | null>(null);
  useEffect(() => {
    if (deepId) setOpenId({ id: deepId, link: false });
    else if (prevDeep.current) setOpenId(null);
    prevDeep.current = deepId;
  }, [deepId]);
  const [importing, setImporting] = useState(false);
  const shown = useRef(PAGE);
  const alive = useRef(true);

  const query = useCallback((limit: number, offset: number) => api.get<{ jobs: Job[]; total: number }>(`/api/jobs?limit=${limit}&offset=${offset}${needsSpool ? "&needsSpool=1" : ""}`), [needsSpool]);

  const reload = useCallback(async () => {
    try {
      const r = await query(Math.min(100, shown.current), 0);
      if (!alive.current) return;
      setJobs(r.jobs);
      setTotal(r.total);
      setError(null);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setLoaded(true);
    }
  }, [query]);

  useEffect(() => {
    alive.current = true;
    shown.current = PAGE;
    void reload();
    const id = setInterval(() => void reload(), REFRESH_MS);
    return () => { alive.current = false; clearInterval(id); };
  }, [reload]);

  const more = async () => {
    try {
      const r = await query(PAGE, jobs.length);
      shown.current = jobs.length + r.jobs.length;
      setJobs((j) => [...j, ...r.jobs]);
      setTotal(r.total);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <header className="head-row">
        <div>
          <h1 className="page-title">{t("prints.title")}</h1>
          <p className="lede">{t("prints.lede")}</p>
        </div>
        <button type="button" className="btn ghost" onClick={() => setImporting(true)}><Icon name="cloud" />{t("prints.import.open")}</button>
      </header>

      <div className="job-toolbar">
        <div className="seg" role="group" aria-label={t("prints.filter")}>
          <button type="button" aria-pressed={!needsSpool} onClick={() => setNeedsSpool(false)}>{t("prints.filter.all")}</button>
          <button type="button" aria-pressed={needsSpool} onClick={() => setNeedsSpool(true)}>{t("prints.filter.needsSpool")}</button>
        </div>
        <span className="muted small num">{t("prints.count", { n: total })}</span>
      </div>

      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      {!loaded ? <p className="muted" role="status">{t("app.loading")}</p> : jobs.length === 0 && !error ? (
        <div className="empty">
          <strong>{needsSpool ? t("prints.noneNeedSpool") : t("prints.empty.title")}</strong>
          {needsSpool ? null : <span className="measure">{t("prints.empty.body")}</span>}
        </div>
      ) : (
        <ul className="job-list">
          {jobs.map((j) => <JobRow key={j.id} job={j} onOpen={(link) => setOpenId({ id: j.id, link })} />)}
        </ul>
      )}
      {jobs.length < total ? <button type="button" className="btn ghost job-more" onClick={() => void more()}>{t("prints.more")}</button> : null}

      {openId ? <JobDrawer id={openId.id} linkFirst={openId.link} onClose={() => { setOpenId(null); clearDeep(); }} onChanged={reload} /> : null}
      {importing ? <ImportDialog onClose={() => setImporting(false)} onDone={reload} /> : null}
    </>
  );
}

function JobRow({ job, onOpen }: { job: Job; onOpen: (link: boolean) => void }) {
  const status = STATUS_CHIP[job.usageStatus];
  const link = job.unassigned > 0 && job.usageStatus !== "skipped" && job.usageStatus !== "pending";
  return (
    <li>
      <div className="card is-lift job-row" role="button" tabIndex={0} onClick={() => onOpen(false)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(false); } }}>
        <span className="job-main">
          <span className="job-title"><b>{job.title}</b><span className={stateChipClass(job.state)}>{t(STATE_KEY[job.state])}</span></span>
          <span className="muted small job-sub">{job.printerName}</span>
        </span>
        <span className="job-when">
          <span className="small">{fmtDateTime(job.startedAt)}</span>
          <span className="muted small">{job.durationSeconds !== null ? fmtDuration(job.durationSeconds) : "–"}</span>
        </span>
        <span className="job-grams">
          <span className="num">{job.totalGrams === null ? "–" : `${fmtNumber(job.totalGrams, { maximumFractionDigits: 0 })} g`}</span>
          {job.estimated ? <span className="chip new">{t("prints.estimated")}</span> : null}
        </span>
        <span className="job-chips">
          {job.usage.map((u) => u.spool
            ? <span key={u.id} className="spool-chip"><Swatch color={u.spool.colors[0] ?? null} cols={u.spool.colors} label={u.spool.colorName} />{u.spool.code}</span>
            : <span key={u.id} className="spool-chip is-none">{u.label}</span>)}
          {status ? <span className={`chip${job.usageStatus === "unknown" ? " warn" : ""}`}>{t(status)}</span> : null}
          {link ? <button type="button" className="btn ghost" onClick={(e) => { e.stopPropagation(); onOpen(true); }}>{t("prints.linkSpool")}</button> : null}
        </span>
      </div>
    </li>
  );
}
