// Step 39 profile and People directory quality.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. Drives profile save, availability on and
// off, category skills, People filters and search, public profile counts
// reconciled against People, share cards and the owner's own profile,
// hidden, withdrawn, held and suspended exclusion, long and Chinese and
// duplicate display names, profile deep links, own versus other profile
// actions, checklist ticks and member export privacy. It never opens the
// live app.db.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step39-profile-people-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

let checks = 0;
let actionCalls = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

const client = createClient({ url: ":memory:" });
const migrationDir = new URL("drizzle/", new URL("..", import.meta.url));
for (const file of (await readdir(migrationDir)).filter((f) => f.endsWith(".sql")).sort()) {
  const sql = (await readFile(new URL(file, migrationDir), "utf8")).replaceAll("--> statement-breakpoint", "");
  await client.executeMultiple(sql);
}
const db = drizzle(client);
const blobs = new Map();
const blobClient = {
  async put(key, data, options) { blobs.set(key, { data, contentType: options?.contentType }); },
  async getUrl(key) { return `sandbox://blob/${encodeURIComponent(key)}`; },
  async delete(key) { blobs.delete(key); },
  async head(key) { return blobs.has(key) ? { key, contentType: "application/octet-stream", size: 0 } : null; },
  async list(prefix = "") { return [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })); },
};
function ctx(viewer) {
  return {
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => db, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  };
}
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name: name ?? id.replaceAll("-", " "), role: "use", isOwner: false });
const anon = ctx(undefined);
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const person = (id, name) => ctx(peer(id, name));

async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  actionCalls++;
  try {
    return action.response.parse(await action.handler(c, action.request.parse(args)));
  } catch (error) {
    if (process.env.STEP39_DEBUG) console.error("call failed", name, JSON.stringify(args), String(error?.message ?? error));
    throw error;
  }
}
async function attempt(c, name, args = {}) {
  try {
    return { ok: true, value: await call(c, name, args) };
  } catch (error) {
    return { ok: false, message: String(error?.message ?? error) };
  }
}
async function expectError(name, promise, includes = "") {
  let r;
  try {
    r = { ok: true, value: await promise };
  } catch (error) {
    r = { ok: false, message: String(error?.message ?? error) };
  }
  check(name, !r.ok && (!includes || r.message.includes(includes)), r.ok ? "expected an error" : r.message);
}
async function sql(text, args = []) {
  return (await client.execute({ sql: text, args })).rows;
}
async function sqlOne(text, args = []) {
  return (await sql(text, args))[0] ?? {};
}
const admin = (kind, rest = {}) =>
  call(owner, "adminAction", { kind, id: 0, relatedId: 0, targetKey: "", reason: "", ...rest });
const people = (args = {}) =>
  call(anon, "listPeople", { role: "all", category: "All", search: "", page: 1, pageSize: 50, cursor: "", ...args });
const publicProfile = (publicId, args = {}) =>
  call(anon, "getPublicProfile", {
    publicId, needsPage: 1, proposalsPage: 1, completedPage: 1, feedbackPage: 1,
    needsCursor: "", proposalsCursor: "", completedCursor: "", feedbackCursor: "", ...args,
  });
const profileOf = async (c) => call(c, "getProfile", {});
const publicIdOf = async (c) => (await profileOf(c)).publicId;

let seq = 0;
const uniqueWords = (seed, n = 18) => Array.from({ length: n }, (_, i) => `topic${seed}word${i}`).join(" ");
const needArgs = (overrides = {}) => {
  seq++;
  return {
    title: `Profile directory discovery variant ${seq} for projects`,
    description: `People cannot tell which TapeOut ecosystem projects are active today in variant ${seq}, so useful work stays hidden and repeated questions fill community spaces. ${uniqueWords(seq)}`,
    whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
    whoExperiences: "TapeOut community members, builders and testers",
    successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
    category: "Circuit Ecosystem",
    referenceUrl: "",
    ...overrides,
  };
};
const proposalArgs = (needId, overrides = {}) => {
  seq++;
  return {
    needId,
    title: `Verified profile directory build ${seq}`,
    solution: `Build a public directory variant ${seq} where every project record carries owner, status, evidence links and a visible update history for community checking. ${uniqueWords(seq + 500)}`,
    whatWillBeBuilt: "Searchable project records, status filters and public evidence pages.",
    technicalApproach: "Server stored records with append only history and moderation controls.",
    timeline: "Two weeks",
    limitations: "Project owners must keep their own status current.",
    demoUrl: "https://example.com/directory",
    repoUrl: "",
    ...overrides,
  };
};
const testingArgs = (proposalId, overrides = {}) => ({
  proposalId,
  productName: "Profile Directory test build",
  whatToTest: "Search for an active project and check whether its status and evidence are clear.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, search in English and Chinese, then report what worked and what failed.",
  limitations: "Only the first public records are included in this test build.",
  demoUrl: "https://example.com/directory",
  deadline: "",
  testerTarget: 3,
  ...overrides,
});
let fbSeq = 0;
const feedbackArgs = (testingRequestId, overrides = {}) => {
  fbSeq++;
  return {
    testingRequestId, easyToUse: "yes", solvedProblem: "partly",
    whatWorked: `The directory search found the active project quickly in round ${fbSeq}. ${uniqueWords(fbSeq + 900, 10)}`,
    whatFailed: `One status label was hard to understand on a phone in round ${fbSeq}.`,
    improvements: `Explain each status beside the project record in round ${fbSeq}.`,
    useAgain: "yes", bugReport: "", device: "phone", platform: "android",
    issueType: "usability", rating: 4,
    ...overrides,
  };
};
const move = (c, proposalId, status, extra = {}) =>
  call(c, "updateProposalStatus", { proposalId, status, evidenceUrl: "", completionNote: "", ...extra });

// ---- 1. Profile save basics, names, impersonation, controls --------------
{
  const fresh = person("fresh-profile", "Fresh Member");
  const before = await profileOf(fresh);
  check("fresh member starts unlisted with no checklist ticks",
    before.signedIn && !before.availability.openToBuild && !before.availability.openToTest &&
    !before.onboarding.profileSet && !before.onboarding.availabilityChosen &&
    !before.onboarding.supportedOrFollowed && !before.onboarding.contributed,
    JSON.stringify(before.onboarding));
  await expectError("signed-out profile save refused",
    call(anon, "updateProfile", { displayName: "Visitor Name", bio: "" }), "signed in");
  await expectError("signed-out availability refused",
    call(anon, "updateAvailability", { openToBuild: true, openToTest: false, categories: [], skillsText: "", availabilityNote: "" }),
    "signed in");
  await call(fresh, "updateProfile", { displayName: "  Fresh Builder  ", bio: "  Builds circuit tools.  " });
  const saved = await profileOf(fresh);
  check("profile save trims name and bio and ticks the checklist",
    saved.displayName === "Fresh Builder" && saved.bio === "Builds circuit tools." && saved.onboarding.profileSet,
    JSON.stringify({ name: saved.displayName, bio: saved.bio }));
  check("profile save alone never lists anyone in People",
    !(await people({ search: "Fresh Builder" })).people.some((p) => p.publicId === saved.publicId));
  const pub = await publicProfile(saved.publicId);
  check("public profile shows saved name and bio with availability off and empty",
    pub.state === "ok" && pub.displayName === "Fresh Builder" && pub.bio === "Builds circuit tools." &&
    !pub.availability.openToBuild && pub.availability.skillsText === "" && pub.isMe === false);
  const ownPub = await call(fresh, "getPublicProfile", { publicId: saved.publicId });
  check("own public profile is marked isMe, other viewer is not", ownPub.isMe === true && pub.isMe === false);
  await expectError("empty display name refused",
    call(fresh, "updateProfile", { displayName: "   ", bio: "" }));
  await expectError("over-long display name refused",
    call(fresh, "updateProfile", { displayName: "x".repeat(61), bio: "" }));
  await expectError("over-long bio refused",
    call(fresh, "updateProfile", { displayName: "Fresh Builder", bio: "y".repeat(301) }));
  await expectError("link-stuffed bio refused",
    call(fresh, "updateProfile", {
      displayName: "Fresh Builder",
      bio: "see a.example.com b.example.com c.example.com d.example.com now",
    }), "Too many links");
  const afterRefusals = await profileOf(fresh);
  check("refused profile saves leave the stored profile untouched",
    afterRefusals.displayName === "Fresh Builder" && afterRefusals.bio === "Builds circuit tools.");
}

// Single-character and Chinese names are real names.
{
  const li = person("li-single");
  const r = await attempt(li, "updateProfile", { displayName: "李", bio: "测试者" });
  check("single Chinese character display name saves", r.ok, r.ok ? "" : r.message);
  if (r.ok) {
    await call(li, "updateAvailability", { openToBuild: false, openToTest: true, categories: ["Education"], skillsText: "中文测试", availabilityNote: "" });
    const found = await people({ search: "李" });
    check("single Chinese character name is findable in People",
      found.people.some((p) => p.displayName === "李"), JSON.stringify(found.people.map((p) => p.displayName)));
  }
  const wang = person("wang-xiaoming");
  await call(wang, "updateProfile", { displayName: "王小明", bio: "电路构建者，喜欢真实测试。" });
  await call(wang, "updateAvailability", { openToBuild: true, openToTest: false, categories: ["Circuit Ecosystem"], skillsText: "电路调试", availabilityNote: "周末有空" });
  const found = await people({ search: "小明" });
  check("Chinese name search by given name finds 王小明",
    found.people.some((p) => p.displayName === "王小明"));
}

// Reserved and impersonating names, however disguised.
{
  const reserved = [
    "Platform Owner", "TapeOut Official", "Official TapeOut", "NEED2BUILD Admin", "Moderator Sam",
    "TapeOut Admin", "NEED2BUILD Official", "Admin", "TapeOut Team", "NEED2BUILD Team",
    "Official Support", "官方客服", "管理员小王", "平台所有者",
    "Ｐｌａｔｆｏｒｍ Ｏｗｎｅｒ", "Plat\u200bform Owner", "Аdmin Sam",
    "Free coins example.com", "Sam\nBuilder", "Sam\u202eBuilder",
  ];
  for (const [i, name] of reserved.entries()) {
    await expectError(`reserved display name refused: ${JSON.stringify(name)}`,
      call(person(`reserved-${i}`), "updateProfile", { displayName: name, bio: "" }));
  }
  const honest = ["Admina Rahman", "TapeOut Community Builder", "Officially Curious", "Community Moderation Fan", "王小明构建者"];
  for (const [i, name] of honest.entries()) {
    const r = await attempt(person(`honest-name-${i}`), "updateProfile", { displayName: name, bio: "" });
    check(`honest display name saves: ${name}`, r.ok, r.ok ? "" : r.message);
  }
  const ownerSave = await attempt(owner, "updateProfile", { displayName: "Platform Owner", bio: "Owner profile." });
  check("owner may carry the platform owner name", ownerSave.ok, ownerSave.ok ? "" : ownerSave.message);
}

// Profile rename churn is rate limited like availability.
{
  const churn = person("rename-churn");
  let savedCount = 0;
  let refused = "";
  for (let i = 0; i < 35; i++) {
    const r = await attempt(churn, "updateProfile", { displayName: `Churn Name ${i}`, bio: "" });
    if (r.ok) savedCount++;
    else { refused = r.message; break; }
  }
  check("profile saves stop at the hourly limit", savedCount === 30 && refused.includes("Rate limit"),
    `saved=${savedCount} refused=${refused}`);
}

// ---- 2. Availability on, off, remove, and draft privacy -------------------
{
  const member = person("avail-member", "Avail Member");
  await call(member, "updateProfile", { displayName: "Avail Member", bio: "Available for real work." });
  const pid = await publicIdOf(member);
  await call(member, "updateAvailability", {
    openToBuild: true, openToTest: false,
    categories: ["Education", "Developer Tools"],
    skillsText: "  React, TypeScript  ", availabilityNote: "  Weekends  ",
  });
  let listed = await people({ search: "Avail Member" });
  check("opt-in builder appears in People with trimmed skills and note",
    listed.people.length === 1 && listed.people[0].availability.skillsText === "React, TypeScript" &&
    listed.people[0].availability.availabilityNote === "Weekends" &&
    listed.people[0].availability.categories.join(",") === "Developer Tools,Education",
    JSON.stringify(listed.people[0]?.availability));
  check("builder filter includes, tester filter excludes a builder-only member",
    (await people({ role: "builder", search: "Avail" })).total === 1 &&
    (await people({ role: "tester", search: "Avail" })).total === 0);
  check("category filter matches chosen categories only",
    (await people({ category: "Education", search: "Avail" })).total === 1 &&
    (await people({ category: "Community", search: "Avail" })).total === 0);
  const own = await profileOf(member);
  check("availability save ticks the checklist", own.onboarding.availabilityChosen === true);

  // Both switches off: unlisted everywhere public, draft kept for the owner.
  await call(member, "updateAvailability", {
    openToBuild: false, openToTest: false,
    categories: ["Education"], skillsText: "Draft skill text", availabilityNote: "Draft note text",
  });
  listed = await people({ search: "Avail Member" });
  const pub = await publicProfile(pid);
  const card = await call(anon, "getShareCard", { kind: "profile", id: 0, publicId: pid });
  check("both switches off removes the member from People",
    !listed.people.some((p) => p.publicId === pid));
  check("opted-out availability text leaks nowhere public",
    pub.availability.skillsText === "" && pub.availability.availabilityNote === "" &&
    pub.availability.categories.length === 0 && card.status === "member" && card.categories.length === 0,
    JSON.stringify({ pub: pub.availability, cardStatus: card.status }));
  const ownAfterOff = await profileOf(member);
  check("own draft availability text is kept for the member alone",
    ownAfterOff.availability.skillsText === "Draft skill text" && ownAfterOff.onboarding.availabilityChosen);
  check("draft skill text is not searchable while opted out",
    (await people({ search: "Draft skill" })).total === 0);

  // Remove me clears the stored draft too.
  await call(member, "updateAvailability", {
    openToBuild: false, openToTest: false, categories: [], skillsText: "", availabilityNote: "",
  });
  const ownAfterRemove = await profileOf(member);
  check("remove clears stored categories, skills and note",
    ownAfterRemove.availability.categories.length === 0 &&
    ownAfterRemove.availability.skillsText === "" && ownAfterRemove.availability.availabilityNote === "");
  const exported = JSON.parse((await call(member, "exportMyData", { cursor: "", pageSize: 100 })).content);
  check("member export profile carries no identity key and the cleared draft",
    exported.tables.profile.skillsText === "" &&
    !JSON.stringify(exported).includes("peer:avail-member") &&
    !JSON.stringify(exported).includes("identityKey"),
    JSON.stringify(exported.tables.profile));

  await expectError("link-stuffed skills text refused",
    call(member, "updateAvailability", {
      openToBuild: true, openToTest: false, categories: [],
      skillsText: "a.example.com b.example.com c.example.com d.example.com", availabilityNote: "",
    }), "Too many links");
  await expectError("unknown availability category refused",
    call(member, "updateAvailability", {
      openToBuild: true, openToTest: false, categories: ["Nonsense"], skillsText: "", availabilityNote: "",
    }));
}

// Choosing neither switch still ticks availability, staying unlisted.
{
  const neither = person("neither-member");
  await call(neither, "updateAvailability", {
    openToBuild: false, openToTest: false, categories: [], skillsText: "", availabilityNote: "",
  });
  const own = await profileOf(neither);
  check("choosing neither switch ticks availability and stays unlisted",
    own.onboarding.availabilityChosen === true &&
    !(await people({})).people.some((p) => p.publicId === own.publicId));
  check("availability-first profile does not tick the profile item",
    own.onboarding.profileSet === false);
}

// ---- 3. People search quality ---------------------------------------------
{
  const renee = person("renee-decomposed");
  await call(renee, "updateProfile", {
    displayName: "Rene\u0301e Tester",
    bio: "Circuit mentor based in Rangpur, testing on a phone.",
  });
  await call(renee, "updateAvailability", {
    openToBuild: false, openToTest: true, categories: ["User Experience"],
    skillsText: "Mobile testing, clear bug reports", availabilityNote: "Android phone only",
  });
  const reneeId = await publicIdOf(renee);
  for (const [label, q] of [
    ["decomposed accent name by plain spelling", "renee"],
    ["decomposed accent name by accented spelling", "renée"],
    ["bio word", "mentor"],
    ["bio place", "Rangpur"],
    ["availability note word", "Android"],
    ["skill words in any order", "reports mobile"],
    ["English category word", "experience"],
    ["Chinese category word", "用户体验"],
  ]) {
    const found = await people({ search: q });
    check(`people search: ${label}`, found.people.some((p) => p.publicId === reneeId),
      `q=${q} got=${found.people.map((p) => p.displayName)}`);
  }

  const trad = person("traditional-name");
  await call(trad, "updateProfile", { displayName: "陳志強", bio: "傳統中文使用者" });
  await call(trad, "updateAvailability", {
    openToBuild: true, openToTest: true, categories: ["Education"],
    skillsText: "數據分析與教學", availabilityNote: "",
  });
  const tradId = await publicIdOf(trad);
  for (const [label, q] of [
    ["traditional name by simplified spelling", "陈志强"],
    ["traditional skills by simplified spelling", "数据分析"],
    ["simplified category word for Education", "教育"],
    ["traditional name exact", "陳志強"],
  ]) {
    const found = await people({ search: q });
    check(`people search: ${label}`, found.people.some((p) => p.publicId === tradId),
      `q=${q} got=${found.people.map((p) => p.displayName)}`);
  }

  check("wildcard people search matches nobody", (await people({ search: "%_%" })).total === 0);
  check("stopword-only people search matches nobody", (await people({ search: "the and of" })).total === 0);
  check("gibberish people search matches nobody", (await people({ search: "zxqvbnm" })).total === 0);
}

// Alphabetical order ignores letter case; duplicate names stay distinct.
{
  for (const [id, name] of [["order-zara", "Zara Order"], ["order-alice", "alice order"], ["order-bob", "Bob Order"]]) {
    const c = person(id);
    await call(c, "updateProfile", { displayName: name, bio: "" });
    await call(c, "updateAvailability", { openToBuild: true, openToTest: false, categories: [], skillsText: "ordering", availabilityNote: "" });
  }
  const ordered = (await people({ search: "order" })).people.map((p) => p.displayName);
  check("people order is alphabetical ignoring case",
    ordered.join("|") === "alice order|Bob Order|Zara Order", ordered.join("|"));

  const samA = person("sam-a");
  const samB = person("sam-b");
  await call(samA, "updateProfile", { displayName: "Sam Builder", bio: "First Sam, circuits." });
  await call(samB, "updateProfile", { displayName: "Sam Builder", bio: "Second Sam, testing." });
  await call(samA, "updateAvailability", { openToBuild: true, openToTest: false, categories: [], skillsText: "circuits", availabilityNote: "" });
  await call(samB, "updateAvailability", { openToBuild: false, openToTest: true, categories: [], skillsText: "testing", availabilityNote: "" });
  const sams = (await people({ search: "Sam Builder" })).people;
  check("duplicate display names both list with distinct public ids and bios",
    sams.length === 2 && sams[0].publicId !== sams[1].publicId &&
    new Set(sams.map((p) => p.bio)).size === 2,
    JSON.stringify(sams.map((p) => [p.publicId, p.bio])));
  const samPubA = await publicProfile(sams[0].publicId);
  const samPubB = await publicProfile(sams[1].publicId);
  check("duplicate name deep links open their own profiles",
    samPubA.bio !== samPubB.bio && samPubA.displayName === "Sam Builder" && samPubB.displayName === "Sam Builder");
  check("unknown profile deep link is an honest not found",
    (await publicProfile("u000000000000000000")).state === "not_found");
}

// Long name and bio round-trip exactly.
{
  const longMember = person("long-profile");
  const longName = "电路生态测试者".repeat(8) + "🧪🧪🧪🧪";
  const longBio = "真实测试记录与中文说明，".repeat(25).slice(0, 300);
  await call(longMember, "updateProfile", { displayName: longName.slice(0, 60), bio: longBio });
  await call(longMember, "updateAvailability", {
    openToBuild: false, openToTest: true, categories: ["Circuit Ecosystem"],
    skillsText: "手机测试与中文界面检查".repeat(10).slice(0, 160), availabilityNote: "每周可以测试真实产品".repeat(10).slice(0, 200),
  });
  const pid = await publicIdOf(longMember);
  const pub = await publicProfile(pid);
  check("long Chinese name and bio round-trip exactly on the public profile",
    pub.displayName === longName.slice(0, 60) && pub.bio === longBio);
  const listed = (await people({ search: "电路生态" })).people.find((p) => p.publicId === pid);
  check("long profile lists in People with full bio", Boolean(listed) && listed.bio === longBio);
}

// ---- 4. Counts reconciled across People, public profile, share, own -----
{
  const author = person("count-author", "Count Author");
  const builder = person("count-builder", "Count Builder");
  const member = person("count-member", "Count Member");
  await call(member, "updateProfile", { displayName: "Count Member", bio: "Counts must reconcile." });
  await call(member, "updateAvailability", {
    openToBuild: true, openToTest: true, categories: ["Developer Tools"],
    skillsText: "counting records", availabilityNote: "",
  });
  const memberId = await publicIdOf(member);

  const visibleNeed = (await call(author, "submitNeed", needArgs())).id;
  const withdrawnNeed = (await call(author, "submitNeed", needArgs())).id;
  const hiddenNeed = (await call(owner, "submitNeed", needArgs())).id;

  const ownVisible = (await call(member, "submitNeed", needArgs())).id;
  const ownWithdrawn = (await call(member, "submitNeed", needArgs())).id;
  const ownHidden = (await call(owner, "submitNeed", needArgs())).id;
  await sql("UPDATE needs SET author_key = 'peer:count-member' WHERE id = ?", [ownHidden]);

  // Member proposals in every visibility state.
  const pVisible = (await call(member, "submitProposal", proposalArgs(visibleNeed))).id;
  await move(member, pVisible, "accepted");
  await move(member, pVisible, "in_progress");
  await move(member, pVisible, "completed", {
    evidenceUrl: "https://example.com/directory", completionNote: "Shipped and checked on a phone.",
  });
  const pHidden = (await call(member, "submitProposal", proposalArgs(visibleNeed))).id;
  const pWithdrawn = (await call(member, "submitProposal", proposalArgs(withdrawnNeed))).id;
  const pHiddenNeed = (await call(owner, "submitProposal", proposalArgs(hiddenNeed))).id;
  await sql("UPDATE proposals SET builder_key = 'peer:count-member' WHERE id = ?", [pHiddenNeed]);

  // Member feedback in every visibility state, through another builder.
  const feedbackOn = async (needId) => {
    const bp = (await call(builder, "submitProposal", proposalArgs(needId))).id;
    await move(builder, bp, "accepted");
    const tid = (await call(builder, "createTestingRequest", testingArgs(bp))).id;
    await call(member, "submitFeedback", feedbackArgs(tid));
    return bp;
  };
  await feedbackOn(visibleNeed);
  const bpHidden = await feedbackOn(visibleNeed);
  const bpWithdrawn = await feedbackOn(withdrawnNeed);
  await move(builder, bpWithdrawn, "completed", {
    evidenceUrl: "https://example.com/directory", completionNote: "Finished before the need was withdrawn.",
  });

  // Member supports and follows before anything is withdrawn or hidden.
  for (const needId of [visibleNeed, withdrawnNeed, hiddenNeed]) {
    await call(member, "toggleSupport", { needId, supported: true });
    await call(member, "setFollow", { needId, following: true });
  }

  await call(author, "withdrawNeed", { needId: withdrawnNeed });
  await call(member, "withdrawNeed", { needId: ownWithdrawn });
  await admin("hide_need", { id: hiddenNeed });
  await admin("hide_need", { id: ownHidden });
  await admin("hide_proposal", { id: pHidden });
  await admin("hide_proposal", { id: bpHidden });

  const listed = (await people({ search: "Count Member" })).people.find((p) => p.publicId === memberId);
  check("people counts count visible activity only",
    listed && listed.counts.needsSubmitted === 1 && listed.counts.proposals === 1 &&
    listed.counts.completedSolutions === 1 && listed.counts.feedbackGiven === 1 &&
    listed.counts.supportsGiven === 1,
    JSON.stringify(listed?.counts));
  const pub = await publicProfile(memberId);
  check("public profile counts match People exactly",
    pub.counts.needsSubmitted === 1 && pub.counts.proposalsTotal === 1 &&
    pub.counts.completedSolutions === 1 && pub.counts.feedbackGiven === 1 &&
    pub.counts.supportsGiven === 1 &&
    pub.needsTotal === 1 && pub.proposalsTotal === 1 && pub.completedTotal === 1 && pub.feedbackTotal === 1,
    JSON.stringify(pub.counts));
  check("public proposals by state sums to the proposals total",
    Object.values(pub.counts.proposalsByState).reduce((a, b) => a + b, 0) === pub.counts.proposalsTotal &&
    pub.counts.proposalsByState.completed === 1,
    JSON.stringify(pub.counts.proposalsByState));
  check("public lists carry only the visible records",
    pub.needs.length === 1 && pub.needs[0].id === ownVisible &&
    pub.proposals.length === 1 && pub.proposals[0].id === pVisible &&
    pub.completed.length === 1 && pub.feedback.length === 1);
  const card = await call(anon, "getShareCard", { kind: "profile", id: 0, publicId: memberId });
  const stat = (key) => card.stats.find((s) => s.key === key)?.value;
  check("profile share card counts match People and the public profile",
    stat("needs") === 1 && stat("proposals") === 1 && stat("completed") === 1 &&
    stat("feedbackGiven") === 1 && stat("supportsGiven") === 1,
    JSON.stringify(card.stats));
  const own = await profileOf(member);
  check("own profile counts match the own lists they label",
    own.counts.myNeeds === 2 && own.myNeeds.length === 2 &&
    own.counts.withdrawnNeeds === 1 && own.withdrawnNeeds.length === 1 &&
    own.counts.myProposals === 4 && own.myProposals.length === 4 &&
    own.counts.feedbackGiven === 3 &&
    own.counts.supportedNeeds === 1 && own.supportedNeeds.length === 1 &&
    own.counts.followedNeeds === 1 && own.followedNeeds.length === 1,
    JSON.stringify(own.counts));
  check("own proposals list keeps hidden and withdrawn-need proposals for the builder",
    [pVisible, pHidden, pWithdrawn, pHiddenNeed].every((id) => own.myProposals.some((p) => p.id === id)));
  check("checklist contribution ticks from real records", own.onboarding.contributed === true);
  check("checklist support-or-follow ticks from real records", own.onboarding.supportedOrFollowed === true);

  // A proposal only on a hidden need still proves a first contribution.
  const hiddenOnly = person("hidden-only-builder");
  const soonHiddenNeed = (await call(owner, "submitNeed", needArgs())).id;
  const hiddenOnlyProposal = (await call(hiddenOnly, "submitProposal", proposalArgs(soonHiddenNeed))).id;
  await admin("hide_need", { id: soonHiddenNeed });
  void hiddenOnlyProposal;
  const hiddenOnlyProfile = await profileOf(hiddenOnly);
  check("proposal on a hidden need still ticks first contribution",
    hiddenOnlyProfile.onboarding.contributed === true,
    JSON.stringify(hiddenOnlyProfile.onboarding));
}

// Held content: author and owner see it, counts and public surfaces do not.
{
  const heldMember = person("held-member", "Held Member");
  await call(heldMember, "updateProfile", { displayName: "Held Member", bio: "" });
  await call(heldMember, "updateAvailability", {
    openToBuild: true, openToTest: false, categories: [], skillsText: "held work", availabilityNote: "",
  });
  const held = await call(heldMember, "submitNeed", needArgs({
    title: "Held profile need with many links",
    description: "See a.example.com and b.example.com for the full story of this problem today, with enough detail for a builder to check.",
  }));
  check("link-heavy first need is held, not published", held.held === true, JSON.stringify(held));
  const own = await profileOf(heldMember);
  const pid = own.publicId;
  const pub = await publicProfile(pid);
  const listed = (await people({ search: "Held Member" })).people.find((p) => p.publicId === pid);
  check("held need counts nowhere public and shows in own needs and holds",
    own.counts.myNeeds === 1 && own.myNeeds.length === 1 && own.myHolds.length === 1 &&
    pub.counts.needsSubmitted === 0 && listed?.counts.needsSubmitted === 0,
    JSON.stringify({ own: own.counts, holds: own.myHolds.length, pub: pub.counts }));
}

// ---- 5. Suspended member ---------------------------------------------------
{
  const member = person("suspended-member", "Suspended Member");
  await call(member, "updateProfile", { displayName: "Suspended Member", bio: "Bio that must vanish." });
  await call(member, "updateAvailability", {
    openToBuild: true, openToTest: true, categories: ["Community"],
    skillsText: "community work", availabilityNote: "Any time",
  });
  const pid = await publicIdOf(member);
  check("member lists in People before suspension",
    (await people({ search: "Suspended Member" })).people.some((p) => p.publicId === pid));
  await admin("suspend_user", { targetKey: "peer:suspended-member", reason: "Repeated spam." });
  const listed = await people({ search: "Suspended Member" });
  const pub = await publicProfile(pid);
  check("suspended member leaves People and the public profile goes neutral",
    !listed.people.some((p) => p.publicId === pid) &&
    pub.state === "unavailable" && pub.displayName === "" && pub.bio === "" &&
    pub.counts.needsSubmitted === 0 && pub.availability.skillsText === "",
    JSON.stringify({ state: pub.state, name: pub.displayName }));
  await expectError("suspended profile share card refused",
    call(anon, "getShareCard", { kind: "profile", id: 0, publicId: pid }));
  await expectError("suspended member cannot opt in again",
    call(member, "updateAvailability", {
      openToBuild: true, openToTest: false, categories: [], skillsText: "", availabilityNote: "",
    }), "suspended");
  await expectError("suspended member cannot save a profile",
    call(member, "updateProfile", { displayName: "New Name", bio: "" }), "suspended");
  const own = await profileOf(member);
  check("suspended member sees the suspension and reason on their own profile",
    own.suspended === true && own.suspensionReason === "Repeated spam.");
  const optOut = await attempt(member, "updateAvailability", {
    openToBuild: false, openToTest: false, categories: [], skillsText: "", availabilityNote: "",
  });
  check("suspended member can always opt out", optOut.ok, optOut.ok ? "" : optOut.message);
  await admin("lift_suspension", { targetKey: "peer:suspended-member" });
  const afterLift = await profileOf(member);
  check("lifting suspension restores profile saving, opt-out stays respected",
    afterLift.suspended === false &&
    !(await people({ search: "Suspended Member" })).people.some((p) => p.publicId === pid));
  await call(member, "updateProfile", { displayName: "Suspended Member", bio: "Back again." });
}

// ---- 6. Checklist journey and member export privacy -----------------------
{
  const member = person("checklist-member", "Checklist Member");
  const author = person("checklist-author", "Checklist Author");
  const needId = (await call(author, "submitNeed", needArgs())).id;
  let own = await profileOf(member);
  check("checklist starts at zero for a browsing-only member",
    !own.onboarding.profileSet && !own.onboarding.availabilityChosen &&
    !own.onboarding.supportedOrFollowed && !own.onboarding.contributed);
  await call(member, "updateProfile", { displayName: "Checklist Member", bio: "Doing the steps." });
  await call(member, "updateAvailability", {
    openToBuild: false, openToTest: true, categories: ["Education"], skillsText: "testing", availabilityNote: "",
  });
  await call(member, "toggleSupport", { needId, supported: true });
  await call(member, "submitProposal", proposalArgs(needId));
  own = await profileOf(member);
  check("checklist completes in order from real records",
    own.onboarding.profileSet && own.onboarding.availabilityChosen &&
    own.onboarding.supportedOrFollowed && own.onboarding.contributed,
    JSON.stringify(own.onboarding));
  await call(member, "toggleSupport", { needId, supported: false });
  own = await profileOf(member);
  check("withdrawing support keeps the first-action tick, count returns to zero",
    own.onboarding.supportedOrFollowed === true && own.counts.supportedNeeds === 0);

  // Export: own records only, no identity keys, other members by public ref.
  const commenter = person("export-commenter", "Export Commenter");
  await call(commenter, "updateProfile", { displayName: "Export Commenter", bio: "Private bio of another member." });
  const myNeed = (await call(member, "submitNeed", needArgs())).id;
  await call(commenter, "addComment", { needId: myNeed, content: "A helpful comment on the checklist need for export checking." });
  const exportedRaw = (await call(member, "exportMyData", { cursor: "", pageSize: 100 })).content;
  const exported = JSON.parse(exportedRaw);
  check("member export carries the own profile and needs",
    exported.tables.profile.displayName === "Checklist Member" &&
    exported.tables.myNeeds.some((n) => n.id === myNeed));
  check("member export leaks no identity key and no other member profile",
    !exportedRaw.includes("peer:checklist-member") && !exportedRaw.includes("peer:export-commenter") &&
    !exportedRaw.includes("Private bio of another member") && !exportedRaw.includes("identityKey"));
  check("member export notifications name actors by display name and public handle only",
    exported.tables.myNotifications.every((n) => n.actor && typeof n.actor.displayName === "string" &&
      (n.actor.publicId === null || /^[A-Za-z0-9_-]{1,40}$/.test(n.actor.publicId))),
    JSON.stringify(exported.tables.myNotifications.slice(0, 2)));
  await expectError("signed-out member export refused", call(anon, "exportMyData", { cursor: "", pageSize: 10 }), "signed in");
}

// ---- 7. Pagination snapshot, damaged and future rows -----------------------
{
  for (let i = 0; i < 25; i++) {
    const c = person(`pager-${String(i).padStart(2, "0")}`);
    await call(c, "updateProfile", { displayName: `Pager Person ${String(i).padStart(2, "0")}`, bio: "" });
    await call(c, "updateAvailability", {
      openToBuild: true, openToTest: false, categories: [], skillsText: "pagingtoken", availabilityNote: "",
    });
  }
  const page1 = await people({ search: "pagingtoken", pageSize: 20 });
  const late = person("pager-late");
  await call(late, "updateProfile", { displayName: "Pager Person 99", bio: "" });
  await call(late, "updateAvailability", {
    openToBuild: true, openToTest: false, categories: [], skillsText: "pagingtoken", availabilityNote: "",
  });
  const page2 = await people({ search: "pagingtoken", pageSize: 20, page: 2, cursor: page1.nextCursor ?? "" });
  const ids = [...page1.people, ...page2.people].map((p) => p.publicId);
  check("people pagination is bounded, complete and duplicate-free",
    page1.people.length === 20 && page2.people.length === 5 && page1.total === 25 &&
    new Set(ids).size === 25 && page2.hasMore === false,
    JSON.stringify({ p1: page1.people.length, p2: page2.people.length, total: page1.total }));
  check("member opting in after page one does not shift the snapshot pages",
    !page2.people.some((p) => p.displayName === "Pager Person 99"));
  await expectError("people cursor from another search refused",
    people({ search: "differenttoken", pageSize: 20, page: 2, cursor: page1.nextCursor ?? "" }),
    "no longer valid");
}

{
  // Damaged profile rows: empty name, unroutable handle.
  const now = Date.now();
  await sql(
    "INSERT INTO profiles (identity_key, public_id, display_name, bio, open_to_build, open_to_test, directory_categories, skills_text, availability_note, created_at, updated_at) VALUES ('peer:empty-name', 'uemptyname00000001', '', 'Bio with no name.', 1, 0, '[]', 'emptyname skill', '', ?, ?)",
    [now, now],
  );
  const listed = (await people({ search: "emptyname" })).people;
  const pub = await publicProfile("uemptyname00000001");
  check("empty stored display name renders as Community member, never blank",
    listed.length === 1 && listed[0].displayName === "Community member" &&
    pub.state === "ok" && pub.displayName === "Community member",
    JSON.stringify({ listed: listed.map((p) => p.displayName), pub: pub.displayName }));

  await sql(
    "INSERT INTO profiles (identity_key, public_id, display_name, bio, open_to_build, open_to_test, directory_categories, skills_text, availability_note, created_at, updated_at) VALUES ('peer:damaged-handle', 'bad/handle!', 'Damaged Handle', '', 1, 0, '[]', 'damagedhandle skill', '', ?, ?)",
    [now, now],
  );
  check("unroutable stored handle never lists in People with a broken link",
    (await people({ search: "damagedhandle" })).total === 0);
  const damaged = person("damaged-handle");
  await call(damaged, "updateProfile", { displayName: "Damaged Handle", bio: "Healed." });
  const healed = await profileOf(damaged);
  check("next profile save heals an unroutable handle to a routable one",
    typeof healed.publicId === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(healed.publicId) &&
    (await publicProfile(healed.publicId)).state === "ok",
    String(healed.publicId));
}

{
  // Future-dated activity: public counts agree everywhere, own record kept.
  const author = person("future-author", "Future Author");
  const builder = person("future-builder", "Future Builder");
  const member = person("future-member", "Future Member");
  await call(member, "updateProfile", { displayName: "Future Member", bio: "" });
  await call(member, "updateAvailability", {
    openToBuild: true, openToTest: true, categories: [], skillsText: "futuretoken", availabilityNote: "",
  });
  const memberId = await publicIdOf(member);
  const needId = (await call(author, "submitNeed", needArgs())).id;
  const ownNeed = (await call(member, "submitNeed", needArgs())).id;
  const ownProposal = (await call(member, "submitProposal", proposalArgs(needId))).id;
  const bp = (await call(builder, "submitProposal", proposalArgs(needId))).id;
  await move(builder, bp, "accepted");
  const tid = (await call(builder, "createTestingRequest", testingArgs(bp))).id;
  await call(member, "submitFeedback", feedbackArgs(tid));
  const fb = await sqlOne("SELECT id FROM feedback WHERE testing_request_id = ?", [tid]);
  await call(member, "toggleSupport", { needId, supported: true });
  const future = Date.now() + 30 * 24 * 60 * 60 * 1000;
  await sql("UPDATE needs SET created_at = ? WHERE id = ?", [future, ownNeed]);
  await sql("UPDATE proposals SET created_at = ? WHERE id = ?", [future, ownProposal]);
  await sql("UPDATE feedback SET created_at = ? WHERE id = ?", [future, fb.id]);
  await sql("UPDATE supports SET created_at = ? WHERE need_id = ? AND user_key = 'peer:future-member'", [future, needId]);
  const listed = (await people({ search: "futuretoken" })).people.find((p) => p.publicId === memberId);
  const pub = await publicProfile(memberId);
  const card = await call(anon, "getShareCard", { kind: "profile", id: 0, publicId: memberId });
  const stat = (key) => card.stats.find((s) => s.key === key)?.value;
  check("future-dated activity counts nowhere public, consistently",
    listed?.counts.needsSubmitted === 0 && listed?.counts.proposals === 0 &&
    listed?.counts.feedbackGiven === 0 && listed?.counts.supportsGiven === 0 &&
    pub.counts.needsSubmitted === 0 && pub.counts.proposalsTotal === 0 &&
    pub.counts.feedbackGiven === 0 && pub.counts.supportsGiven === 0 &&
    pub.needs.length === 0 && pub.proposals.length === 0 && pub.feedback.length === 0 &&
    stat("needs") === 0 && stat("proposals") === 0 && stat("feedbackGiven") === 0 && stat("supportsGiven") === 0,
    JSON.stringify({ listed: listed?.counts, pub: pub.counts, card: card.stats }));
  const own = await profileOf(member);
  check("own profile still carries the member's own future-dated records",
    own.counts.myNeeds === 1 && own.counts.myProposals === 1 && own.counts.feedbackGiven === 1,
    JSON.stringify(own.counts));

  // Damaged feedback values render honestly on the public profile.
  await sql("UPDATE feedback SET created_at = ?, solved_problem = 'banana', use_again = 'perhaps', rating = 99, device = 'spaceship' WHERE id = ?",
    [Date.now(), fb.id]);
  const pub2 = await publicProfile(memberId);
  check("damaged feedback verdicts and rating never print raw on the public profile",
    pub2.feedback.length === 1 && pub2.feedback[0].solvedProblem === "not_specified" &&
    pub2.feedback[0].useAgain === "not_specified" && pub2.feedback[0].rating === null &&
    pub2.feedback[0].device === "not_specified",
    JSON.stringify(pub2.feedback[0]));

  // Unknown proposal status must not crash or inflate any profile surface.
  await sql("UPDATE proposals SET created_at = ?, status = 'mystery' WHERE id = ?", [Date.now(), ownProposal]);
  const pub3r = await attempt(anon, "getPublicProfile", { publicId: memberId });
  const listed3r = await attempt(anon, "listPeople", { role: "all", category: "All", search: "futuretoken", page: 1, pageSize: 50, cursor: "" });
  const own3r = await attempt(member, "getProfile", {});
  const pub3 = pub3r.ok ? pub3r.value : null;
  const listed3 = listed3r.ok ? listed3r.value.people.find((p) => p.publicId === memberId) : null;
  const own3 = own3r.ok ? own3r.value : null;
  check("unknown proposal status is excluded from every profile count and list",
    Boolean(pub3) && pub3.counts.proposalsTotal === 0 && pub3.proposals.length === 0 &&
    listed3?.counts.proposals === 0 &&
    Boolean(own3) && own3.counts.myProposals === 0 && own3.myProposals.length === 0,
    JSON.stringify({ pub: pub3?.counts, listed: listed3?.counts, own: own3?.counts, errors: [pub3r, listed3r, own3r].filter((r) => !r.ok).map((r) => r.message.slice(0, 120)) }));
}

// ---- 8. Client wiring -------------------------------------------------------
{
  const appSource = await readFile(new URL("../client/src/App.tsx", import.meta.url), "utf8");
  check("documentation has Step 39 section", appSource.includes("Step 39 profile and People quality"));
  check("public profile feedback verdicts use translated labels",
    appSource.includes("VERDICT_LABEL[item.solvedProblem]"));
  check("people cards distinguish duplicate names with the profile code",
    appSource.includes("Profile code"));
  check("people search total reads as matching people when filtered",
    appSource.includes("matching people") || appSource.includes("matching person"));
  check("suspended profile form explains why saving is unavailable",
    appSource.includes("Suspended members cannot save profile changes"));
  check("no unsafe HTML sink", !/dangerouslySetInnerHTML/.test(appSource));
}

console.log(JSON.stringify({
  step: 39, checks, failures: failures.length, actionCalls,
}, null, 2));
if (failures.length > 0) {
  console.error(`FAILURES (${failures.length}):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log(`step39 checks: ${checks}, failures: 0, action calls: ${actionCalls}`);
