import { addRecent, MAX_RECENT } from "../src/recentSearches";
import { done, eq } from "./t";

eq(addRecent([], "dune"), ["dune"], "first search is kept");
eq(addRecent(["dune"], "  Blade   Runner "), ["Blade Runner", "dune"], "newest first, spaces tidied");
eq(addRecent(["Dune", "alien"], "dune"), ["dune", "alien"], "the same search moves to the top once, whatever its capitals");
eq(addRecent(["dune"], "d"), ["dune"], "one letter isn't kept");
const many = Array.from({ length: MAX_RECENT }, (_, i) => `q${i}`);
eq(addRecent(many, "new").length, MAX_RECENT, `at most ${MAX_RECENT}`);
eq(addRecent(many, "new")[MAX_RECENT - 1], `q${MAX_RECENT - 2}`, "the oldest drops off");
done();
