// Download manager: storage limit, space left on the device, episodes per show.
import { GB, fmtGB, overShow, showRoom, whyWait } from "../src/downloadRules";
import { done, eq } from "./t";

eq(whyWait({ used: 3 * GB, need: 1 * GB, limit: 5 * GB }), undefined, "within the limit: starts");
eq(whyWait({ used: 4.5 * GB, need: 1 * GB, limit: 5 * GB }), "Over your 5 GB download limit", "over the limit: waits, and says why");
eq(whyWait({ used: 40 * GB, need: 1 * GB, limit: 0 }), undefined, "no limit");
eq(whyWait({ used: 0, need: 2 * GB, limit: 0, free: 2.5 * GB }), "This device is almost full", "keeps 1 GB free on the device");
eq(whyWait({ used: 0, need: 2 * GB, limit: 0, free: 10 * GB }), undefined, "plenty of space");
eq(whyWait({ used: 0, need: 2 * GB, limit: 0 }), undefined, "free space not known: starts");
eq([fmtGB(5 * GB), fmtGB(1.5 * GB), fmtGB(12.34 * GB), fmtGB(35e6)], ["5 GB", "1.5 GB", "12 GB", "35 MB"], "sizes in GB (MB under 1 GB)");

const eps = [
  { key: "e3", order: 3, watched: true },
  { key: "e1", order: 1, watched: true },
  { key: "e4", order: 4, watched: false },
  { key: "e2", order: 2, watched: true },
  { key: "e5", order: 5, watched: false },
];
eq(overShow(eps, 3), ["e1", "e2"], "over by two: the two earliest watched go");
eq(overShow(eps, 0), [], "no limit: nothing goes");
eq(overShow(eps, 5), [], "at the limit: nothing goes");
eq(overShow(eps.map((e) => ({ ...e, watched: false })), 2), [], "unwatched episodes are never removed");
eq([showRoom(2, 3), showRoom(4, 3), showRoom(9, 0)], [1, 0, Infinity], "room left in a show");
done();
