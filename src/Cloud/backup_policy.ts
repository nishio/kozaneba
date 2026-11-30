// Which local backups to keep (D1 / D8). Pure functions, so that the policy
// can be tested without IndexedDB.

export type TBackupMeta = {
  id: number;
  cloud_ba: string;
  saved_at: number; // when this backup was taken (local clock)
  size: number; // length of the JSON
  n_items: number;
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const BACKUP_POLICY = {
  // every save is backed up; the newest ones are all kept
  keep_recent: 20,
  // older than that: the newest one of each hour for 2 days,
  hourly_for: 2 * DAY,
  // then the newest one of each day for 30 days,
  daily_for: 30 * DAY,
  // then the newest one of each month (until the total cap removes it).
  // Total size of all backups of all Ba, in JSON characters.
  total_cap: 30_000_000,
};

const bucket_of = (saved_at: number, now: number) => {
  const age = now - saved_at;
  const d = new Date(saved_at);
  // The hour is the UTC hour, cut at the local midnight: with a time zone of
  // +5:30, one UTC hour holds the last 30 minutes of a day and the first 30
  // of the next, and keeping only the newest would leave the earlier day with
  // no backup once it is in the daily range.
  if (age < BACKUP_POLICY.hourly_for)
    return `h${Math.floor(saved_at / HOUR)}-${d.getDate()}`;
  if (age < BACKUP_POLICY.daily_for)
    return `d${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  return `m${d.getFullYear()}-${d.getMonth()}`;
};

// backups of one Ba -> ids to delete
export const select_thinned = (metas: TBackupMeta[], now: number): number[] => {
  const newest_first = [...metas].sort((a, b) => b.saved_at - a.saved_at);
  // The backup taken last (ids are autoincremented) is kept even when it is
  // not the newest by saved_at: the clock went back, or 20 saves had the same
  // millisecond. Only this one is protected: while 20 or more backups from a
  // clock that was ahead hold the recent slots, the save before it is deleted
  // at the next prune (unless it is the newest of its own bucket), so the
  // restore list goes back only one save until the clock catches up.
  const last_taken = metas.reduce((x, m) => Math.max(x, m.id), -Infinity);
  const seen = new Set<string>();
  const to_delete: number[] = [];
  newest_first.forEach((m, i) => {
    const bucket = bucket_of(m.saved_at, now);
    const is_first_of_bucket = !seen.has(bucket);
    seen.add(bucket);
    if (i < BACKUP_POLICY.keep_recent || is_first_of_bucket || m.id === last_taken) return;
    to_delete.push(m.id);
  });
  return to_delete;
};

// Delete the oldest backups first until the total fits or only protected ones
// remain. Each Ba keeps its newest by saved_at and its last save by id.
export const select_over_cap = (
  metas: TBackupMeta[],
  cap = BACKUP_POLICY.total_cap
): number[] => {
  let total = metas.reduce((s, m) => s + m.size, 0);
  if (total <= cap) return [];
  const newest_of_ba = new Map<string, TBackupMeta>();
  const last_taken_of_ba = new Map<string, number>();
  metas.forEach((m) => {
    const x = newest_of_ba.get(m.cloud_ba);
    if (x === undefined || x.saved_at < m.saved_at) newest_of_ba.set(m.cloud_ba, m);
    const last = last_taken_of_ba.get(m.cloud_ba);
    if (last === undefined || last < m.id) last_taken_of_ba.set(m.cloud_ba, m.id);
  });
  const protected_ids = new Set(last_taken_of_ba.values());
  newest_of_ba.forEach((m) => protected_ids.add(m.id));
  const oldest_first = [...metas].sort((a, b) => a.saved_at - b.saved_at);
  const to_delete: number[] = [];
  for (const m of oldest_first) {
    if (total <= cap) break;
    if (protected_ids.has(m.id)) continue;
    to_delete.push(m.id);
    total -= m.size;
  }
  return to_delete;
};
