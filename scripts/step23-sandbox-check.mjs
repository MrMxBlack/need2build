// Step 23 sandbox verification only. Isolated in-memory database from the
// shipped migrations, built server actions, test identities. It never opens
// the live app.db and its rows never ship. Build first.
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

const root = new URL("..", import.meta.url);
const client = createClient({ url: ":memory:" });
const migrationDir = new URL("drizzle/", root);
const files = (await readdir(migrationDir)).filter((f) => f.endsWith(".sql")).sort();
const apply = async (file) => {
  const sql = (await readFile(new URL(file, migrationDir), "utf8")).replaceAll("--> statement-breakpoint", "");
  await client.executeMultiple(sql);
};
// Apply everything before the Step 23 markers, seed legacy profile shapes,
// then apply Step 23 so its backfill is verified, not assumed.
for (const file of files.filter((f) => !f.startsWith("0013"))) await apply(file);
const now = Date.now();
const legacy = [
  ["peer:legacy-bio", "Legacy Bio", "I saved this bio before Step 23.", 0, 0, "[]", "", ""],
  ["peer:legacy-avail", "Legacy Avail", "", 0, 1, '["Education"]', "", ""],
  ["peer:legacy-auto", "Legacy Auto", "", 0, 0, "[]", "", ""],
];
for (const [key, name, bio, build, test, cats, skills, note] of legacy) {
  await client.execute({
    sql: "INSERT INTO profiles (identity_key, public_id, display_name, bio, open_to_build, open_to_test, directory_categories, skills_text, availability_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    args: [key, `u${key.replace(/[^a-z]/g, "")}123456`, name, bio, build, test, cats, skills, note, now - 86400000, now - 3600000],
  });
}
for (const file of files.filter((f) => f.startsWith("0013"))) await apply(file);

const db = drizzle(client);
const blobs = new Map();
const blobClient = {
  async put(key, data, options) { blobs.set(key, { data, contentType: options?.contentType }); },
  async getUrl(key) { if (!blobs.has(key)) throw new Error("missing blob"); return `sandbox://blob/${encodeURIComponent(key)}`; },
  async delete(key) { blobs.delete(key); },
  async head(key) { const b = blobs.get(key); return b ? { key, contentType: b.contentType ?? "application/octet-stream", size: 0, sizeBytes: 0, etag: "sandbox", visibility: "private", createdAtMs: 0, updatedAtMs: 0, public: false } : null; },
  async list(prefix = "") { return [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })); },
};
function ctx(viewer) {
  return {
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => db, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  };
}
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name, role: "use", isOwner: false });
const anon = ctx(undefined);
const author = ctx(peer("author", "Author"));
const supporter = ctx(peer("supporter", "Supporter"));
const follower = ctx(peer("follower", "Follower"));
const builder = ctx(peer("builder", "Builder"));
const tester = ctx(peer("tester", "Tester"));
const fresh = ctx(peer("fresh", "Fresh Member"));

let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
async function call(c, name, args = {}) {
  const action = Actions[name];
  const parsed = action.request.parse(args);
  const result = await action.handler(c, parsed);
  return action.response.parse(result);
}
async function expectError(name, promise, includes) {
  try {
    await promise;
    check(name, false, "expected an error");
  } catch (error) {
    check(name, String(error?.message ?? error).includes(includes), String(error?.message ?? error));
  }
}
const none = { profileSet: false, availabilityChosen: false, supportedOrFollowed: false, contributed: false };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Legacy backfill: only provable pre-Step-23 saves tick.
const legacyBio = await call(ctx(peer("legacy-bio", "Legacy Bio")), "getProfile");
check("legacy bio profileSet backfilled", legacyBio.onboarding.profileSet === true && legacyBio.onboarding.availabilityChosen === false, JSON.stringify(legacyBio.onboarding));
const legacyAvail = await call(ctx(peer("legacy-avail", "Legacy Avail")), "getProfile");
check("legacy availability backfilled", legacyAvail.onboarding.availabilityChosen === true && legacyAvail.onboarding.profileSet === false, JSON.stringify(legacyAvail.onboarding));
const legacyAuto = await call(ctx(peer("legacy-auto", "Legacy Auto")), "getProfile");
check("legacy auto profile ticks nothing", same(legacyAuto.onboarding, none), JSON.stringify(legacyAuto.onboarding));

// Anonymous and fresh member: browsing ticks nothing, counts stay honest.
const anonProfile = await call(anon, "getProfile");
check("anonymous onboarding all false", anonProfile.signedIn === false && same(anonProfile.onboarding, none));
const home0 = await call(anon, "getHome");
check("cold home honest zeros", home0.counts.totalNeeds === 0 && home0.counts.building === 0 && home0.counts.testing === 0 && home0.counts.completed === 0);
await call(fresh, "getHome");
await call(fresh, "listNeeds", { search: "", filter: "latest", category: "All", page: 1, pageSize: 20 });
await call(fresh, "listPeople", { role: "all", category: "All", search: "", page: 1, pageSize: 20 });
const freshProfile = await call(fresh, "getProfile");
check("browsing ticks nothing", same(freshProfile.onboarding, none), JSON.stringify(freshProfile.onboarding));
await expectError("signed-out profile save refused", call(anon, "updateProfile", { displayName: "Visitor", bio: "" }), "signed in");
await expectError("signed-out availability refused", call(anon, "updateAvailability", { openToBuild: false, openToTest: false, categories: [], skillsText: "", availabilityNote: "" }), "signed in");

// First need: contribution ticks, auto-created profile does not.
const need = await call(author, "submitNeed", {
  title: "Circuit directory discovery for community projects",
  description: "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden and repeated questions fill community spaces.",
  whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
  whoExperiences: "TapeOut community members, builders and testers",
  successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
});
check("need published", need.held === false && need.code === "NEED-0001");
const authorProfile = await call(author, "getProfile");
check("author contributed only", same(authorProfile.onboarding, { ...none, contributed: true }), JSON.stringify(authorProfile.onboarding));

// Support and follow each tick the same item; undoing keeps the first-action record.
await call(supporter, "toggleSupport", { needId: need.id, supported: true });
let supporterProfile = await call(supporter, "getProfile");
check("support ticks", same(supporterProfile.onboarding, { ...none, supportedOrFollowed: true }), JSON.stringify(supporterProfile.onboarding));
await call(supporter, "toggleSupport", { needId: need.id, supported: false });
supporterProfile = await call(supporter, "getProfile");
check("withdrawn support keeps first-action tick, count back to zero", supporterProfile.onboarding.supportedOrFollowed === true && supporterProfile.counts.supportedNeeds === 0);
await call(follower, "setFollow", { needId: need.id, following: true });
await call(follower, "setFollow", { needId: need.id, following: false });
const followerProfile = await call(follower, "getProfile");
check("follow then unfollow keeps tick, count zero", followerProfile.onboarding.supportedOrFollowed === true && followerProfile.counts.followedNeeds === 0);

// Explicit profile save and choosing neither availability both tick; unlisted stays unlisted.
await call(fresh, "updateProfile", { displayName: "Fresh Member", bio: "Here to test real builds." });
let freshNow = await call(fresh, "getProfile");
check("profile save ticks", freshNow.onboarding.profileSet === true && freshNow.onboarding.availabilityChosen === false);
await call(fresh, "updateAvailability", { openToBuild: false, openToTest: false, categories: [], skillsText: "", availabilityNote: "" });
freshNow = await call(fresh, "getProfile");
check("choosing neither ticks availability", freshNow.onboarding.availabilityChosen === true);
const people = await call(anon, "listPeople", { role: "all", category: "All", search: "Fresh", page: 1, pageSize: 20 });
check("choosing neither stays unlisted", people.total === 0, JSON.stringify(people.people.map((p) => p.displayName)));

// Proposal and feedback contributions.
const proposal = await call(builder, "submitProposal", {
  needId: need.id,
  title: "Verified ecosystem directory with public evidence",
  solution: "Build a public directory where every project record carries owner, status, evidence links and a visible update history for community checking.",
  whatWillBeBuilt: "Searchable project records, status filters and public evidence pages.",
  technicalApproach: "Server stored records with append only history and moderation controls.",
  timeline: "Two weeks",
  limitations: "Project owners must keep their own status current.",
  demoUrl: "https://example.com/directory",
  repoUrl: "",
});
const builderProfile = await call(builder, "getProfile");
check("proposal ticks contributed only", same(builderProfile.onboarding, { ...none, contributed: true }), JSON.stringify(builderProfile.onboarding));
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "accepted", evidenceUrl: "https://example.com/directory", completionNote: "" });
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "in_progress", evidenceUrl: "https://example.com/directory", completionNote: "" });
const testing = await call(builder, "createTestingRequest", {
  proposalId: proposal.id,
  productName: "Circuit Directory Test Build",
  whatToTest: "Search for an active project and check whether its status and evidence are clear.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, search in English and Chinese, then report what worked and what failed.",
  limitations: "Only the first public records are included in this test build.",
  demoUrl: "https://example.com/directory",
  deadline: "2027-01-15T12:00:00+08:00",
  testerTarget: 3,
});
await call(tester, "submitFeedback", {
  testingRequestId: testing.id,
  easyToUse: "yes", solvedProblem: "partly",
  whatWorked: "The directory search found the active project quickly.",
  whatFailed: "One status label was hard to understand on a phone.",
  improvements: "Explain each status beside the project record.",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android",
  issueType: "usability", rating: 4,
});
const testerProfile = await call(tester, "getProfile");
check("feedback ticks contributed only", same(testerProfile.onboarding, { ...none, contributed: true }), JSON.stringify(testerProfile.onboarding));

// A member completing all four, in checklist order, ends complete.
await call(fresh, "toggleSupport", { needId: need.id, supported: true });
await call(fresh, "submitNeed", {
  title: "Phone friendly status labels for project records",
  description: "Status labels on project records are hard to read on a small phone screen, so testers miss whether a project is active, paused or finished.",
  whyItMatters: "Clear labels stop wasted visits and wrong feedback.",
  whoExperiences: "Phone testers checking project status",
  successDefinition: "A tester can name the status correctly from the card alone.",
  category: "User Experience",
  referenceUrl: "",
  acknowledgeSimilar: true,
});
freshNow = await call(fresh, "getProfile");
check("all four complete", same(freshNow.onboarding, { profileSet: true, availabilityChosen: true, supportedOrFollowed: true, contributed: true }), JSON.stringify(freshNow.onboarding));

// Marker timestamps are first-save times and survive later saves.
const markerRow = await client.execute({ sql: "SELECT profile_set_at, availability_chosen_at FROM profiles WHERE identity_key='peer:fresh'", args: [] });
const firstProfileAt = Number(markerRow.rows[0].profile_set_at);
await new Promise((resolve) => setTimeout(resolve, 5));
await call(fresh, "updateProfile", { displayName: "Fresh Member", bio: "Updated bio, same first save." });
const markerRow2 = await client.execute({ sql: "SELECT profile_set_at FROM profiles WHERE identity_key='peer:fresh'", args: [] });
check("profile marker keeps first save time", Number(markerRow2.rows[0].profile_set_at) === firstProfileAt);

// History connection: the need record shows the real chain in order.
const detail = await call(anon, "getNeed", { id: need.id });
const types = detail.timeline.map((event) => event.eventType);
check("history carries support proposal testing feedback", ["community_support", "proposal_submitted", "testing_started", "tester_feedback"].every((t) => types.includes(t)), types.join(","));

console.log(JSON.stringify({ checks, failures }, null, 2));
if (failures.length) process.exitCode = 1;
