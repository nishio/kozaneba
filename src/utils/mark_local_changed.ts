import { updateGlobal } from "../Global/updateGlobal";

export const mark_local_changed = () => {
  updateGlobal((g) => {
    g.is_local_change = true;
    // last_updated is also the save version (sync_version). It must grow with
    // every edit of this tab, even when two edits fall in the same millisecond
    // or the clock moves back (NTP): two saves of the same version with
    // different contents, or a newer save with a smaller version, would let an
    // older save overwrite a newer one or end as "done" without writing.
    // The random fraction reduces collisions between devices. A double near
    // Date.now() has about 12 fractional bits, so sync_version also checks
    // the content of the document before treating a write as our own.
    g.last_updated =
      Math.max(Date.now(), Math.floor(g.last_updated) + 1) + Math.random();
  });
};
