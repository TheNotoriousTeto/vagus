import * as C from './config';
import type { Prepared, Timeline } from './preprocess';
import { median } from './stats';
import { dayKey, type Tz } from './time';
import type { Baselines, HrvPoint, Night, NightContext } from './types';

/** Group sleep-stage samples into sessions and keep the main one per wake-up day. */
export function findNights(p: Prepared, tl: Timeline, hrv: HrvPoint[], tz: Tz): Night[] {
  const stages = p.sleep.filter((s) => C.SLEEP_STAGES.has(s.str ?? ''));
  const sessions: { start: number; end: number }[] = [];
  const gap = C.SLEEP_SESSION_MERGE_GAP_MIN * 60_000;
  for (const s of stages) {
    const last = sessions[sessions.length - 1];
    if (last && s.s - last.end <= gap) last.end = Math.max(last.end, s.e);
    else sessions.push({ start: s.s, end: s.e });
  }

  const byDay = new Map<string, Night>();
  for (const sess of sessions) {
    // Asleep minutes from bins (avoids double counting overlapping sources).
    const asleepBins = new Set<number>();
    for (const s of stages) {
      if (!C.ASLEEP_STAGES.has(s.str ?? '') || s.e <= sess.start || s.s >= sess.end) continue;
      for (let i = Math.max(0, tl.index(s.s)); i >= 0 && i < tl.bins.length && tl.bins[i].t < s.e; i++) {
        const c = tl.bins[i].t + C.BIN_MS / 2;
        if (c >= s.s && c < s.e) asleepBins.add(i);
      }
    }
    const asleepMin = asleepBins.size * C.BIN_MIN;
    if (asleepMin < C.NIGHT_MIN_ASLEEP_MIN) continue;

    const day = dayKey(tz, sess.end);
    const prev = byDay.get(day);
    if (prev && prev.asleepMin >= asleepMin) continue;

    // HRV during the session.
    const lns = hrv.filter((h) => h.t >= sess.start && h.t <= sess.end).map((h) => h.ln);
    const lnHrv = lns.length ? median(lns) : null;

    // Overnight HR: mean, and lowest rolling 30-min mean over asleep bins with HR.
    const idx = [...asleepBins].sort((a, b) => a - b);
    const hrs = idx.map((i) => tl.bins[i].hr).filter((x): x is number => x !== null);
    const overnightHr = hrs.length ? hrs.reduce((a, b) => a + b, 0) / hrs.length : null;
    const w = Math.round(C.OVERNIGHT_RHR_WINDOW_MIN / C.BIN_MIN);
    let overnightRhr: number | null = null;
    for (let k = 0; k + w <= idx.length; k++) {
      if (idx[k + w - 1] - idx[k] !== w - 1) continue; // must be contiguous
      const vals = idx.slice(k, k + w).map((i) => tl.bins[i].hr);
      if (vals.some((v) => v === null)) continue;
      const m = (vals as number[]).reduce((a, b) => a + b, 0) / w;
      if (overnightRhr === null || m < overnightRhr) overnightRhr = m;
    }

    const resps = p.resp.filter((r) => r.s >= sess.start && r.s <= sess.end).map((r) => r.v!);
    const margin = 2 * 3600_000;
    const temps = p.wtemp
      .filter((t) => t.e >= sess.start - margin && t.s <= sess.end + margin)
      .map((t) => t.v!);

    byDay.set(day, {
      day,
      start: sess.start,
      end: sess.end,
      asleepMin,
      hrvN: lns.length,
      lnHrv,
      hrvMs: lnHrv === null ? null : Math.exp(lnHrv),
      overnightHr,
      overnightRhr,
      resp: resps.length ? median(resps) : null,
      wtemp: temps.length ? median(temps) : null,
      wtempDev: null, // filled in with the baseline
    });
  }
  return [...byDay.values()].sort((a, b) => a.start - b.start);
}

function isAbsoluteTemp(v: number): boolean {
  return v > C.WTEMP_ABSOLUTE_THRESHOLD;
}

/** Compare a night against its day's baselines and evaluate the illness/strain pattern. */
export function nightContext(night: Night, b: Baselines): NightContext {
  const d = (x: number | null, stat: { median: number } | null) => (x === null || !stat ? null : x - stat.median);

  // Wrist temperature: deviation from our own baseline (works for absolute °C and
  // for Apple's own deviation values). Without a baseline, a deviation-mode value is
  // already a deviation.
  let wtempDev: number | null = null;
  if (night.wtemp !== null) {
    if (b.wtemp) wtempDev = night.wtemp - b.wtemp.median;
    else if (!isAbsoluteTemp(night.wtemp)) wtempDev = night.wtemp;
  }

  const delta = {
    lnHrv: d(night.lnHrv, b.sleepLnHrv),
    overnightRhr: d(night.overnightRhr, b.overnightRhr),
    resp: d(night.resp, b.resp),
    wtemp: wtempDev,
    sleepMin: d(night.asleepMin, b.sleepMin),
  };

  const isElevated = (dx: number | null, stat: { scale: number; n: number } | null, minDelta: number) =>
    dx !== null && stat !== null && stat.n >= C.ILLNESS_MIN_BASELINE_NIGHTS && dx >= Math.max(C.ILLNESS_Z * stat.scale, minDelta);

  const elevated = {
    rhr: isElevated(delta.overnightRhr, b.overnightRhr, C.ILLNESS_MIN_DELTA.rhr),
    resp: isElevated(delta.resp, b.resp, C.ILLNESS_MIN_DELTA.resp),
    wtemp: isElevated(delta.wtemp, b.wtemp, C.ILLNESS_MIN_DELTA.wtemp),
  };
  const available = {
    rhr: delta.overnightRhr !== null && b.overnightRhr !== null,
    resp: delta.resp !== null && b.resp !== null,
    wtemp: delta.wtemp !== null && b.wtemp !== null,
  };
  const nAvail = Number(available.rhr) + Number(available.resp) + Number(available.wtemp);
  const illness =
    available.rhr &&
    elevated.rhr &&
    nAvail >= 2 &&
    (!available.resp || elevated.resp) &&
    (!available.wtemp || elevated.wtemp);

  return { ...night, wtempDev, delta, elevated, illness };
}
