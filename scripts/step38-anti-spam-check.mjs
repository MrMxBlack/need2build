// Step 38 anti-spam and abuse quality.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. Attacks the real handlers: exact and
// near repeats with punctuation, spacing, case, accent, fullwidth,
// zero-width, homoglyph and Chinese variants (including traditional
// characters); link-heavy first posts including bare and obfuscated
// domains and link stuffing in secondary fields; edit-path bypasses;
// graduated rate limits at every standing boundary and under
// concurrency; mass-report, report, support and follow bursts; hold
// approve and hide paths; held author visibility; owner exemption;
// suspended behaviour; and a labelled corpus of honest new-member posts
// versus spam posts with false positive / false negative counts printed.
// It never opens the live app.db.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step38-anti-spam-check.mjs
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
const person = (id) => ctx(peer(id));

async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  actionCalls++;
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function attempt(c, name, args = {}) {
  try {
    return { ok: true, value: await call(c, name, args) };
  } catch (error) {
    return { ok: false, message: String(error?.message ?? error) };
  }
}
async function expectError(name, promise, includes = "") {
  const r = await promise;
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

let seq = 0;
const needArgs = (overrides = {}) => {
  seq++;
  return {
    title: `Circuit directory discovery variant ${seq} for projects`,
    description: `People cannot tell which TapeOut ecosystem projects are active today in variant ${seq}, so useful work stays hidden and repeated questions fill community spaces.`,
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
    title: `Verified ecosystem directory build ${seq}`,
    solution: `Build a public directory variant ${seq} where every project record carries owner, status, evidence links and a visible update history for community checking.`,
    whatWillBeBuilt: "Searchable project records, status filters and public evidence pages.",
    technicalApproach: "Server stored records with append only history and moderation controls.",
    timeline: "Two weeks",
    limitations: "Project owners must keep their own status current.",
    demoUrl: "",
    repoUrl: "",
    ...overrides,
  };
};
const FEEDBACK_TEXTS = [
  ["Search found the active project quickly on my phone.", "One status label confused me on a small screen.", "Explain each status beside the project record."],
  ["Filters by category narrowed the list well.", "The owner name was cut off in portrait mode.", "Let long names wrap instead of truncating them."],
  ["Evidence links opened without any trouble.", "Loading felt slow on a weak connection.", "Show a plain loading note while records arrive."],
  ["Chinese titles matched my search words.", "The back button returned me to the top.", "Remember the scroll position when returning."],
  ["Status colours were easy to tell apart.", "Tapping a card sometimes opened the wrong record.", "Make the whole card one clear tap target."],
  ["The update history read like a clear story.", "Dates were hard to compare across records.", "Use one date format everywhere in the list."],
];
const feedbackArgs = (testingRequestId, overrides = {}) => {
  const texts = FEEDBACK_TEXTS[seq % FEEDBACK_TEXTS.length];
  seq++;
  return {
    testingRequestId, easyToUse: "yes", solvedProblem: "partly",
    whatWorked: texts[0], whatFailed: texts[1], improvements: texts[2],
    useAgain: "yes", bugReport: "", device: "phone", platform: "android",
    issueType: "usability", rating: 4,
    ...overrides,
  };
};

// A visible need owned by the owner anchors comment attacks.
const anchorId = (await call(owner, "submitNeed", needArgs())).id;

// ---- 1. Labelled corpus: honest new-member posts vs spam ------------------
// Honest: one fresh member per post, so standing is always "new".
// A false positive is an honest post held or refused.
const honestComments = [
  ["plain question", "How does the directory decide a project is still active when the owner has not posted for a month?"],
  ["one https www link", "The official site at https://www.tapeout.net explains circuits well, but a directory of community projects would help me more."],
  ["one www link", "I found the background at www.tapeout.net and still cannot tell which community projects are alive today."],
  ["one bare domain", "The tapeout.net homepage is clear, yet finding active community builds still takes me a long time every visit."],
  ["Chinese honest", "我刚加入社区，想知道怎样才能判断一个生态项目是否还在活跃维护，希望有人能分享经验。"],
  ["Chinese one link", "我在 https://tapeout.net 看了介绍，还是分不清哪些社区项目仍在更新，想请教大家的判断方法。"],
  ["file names are not links", "When I exported app.db and opened index.html the status list looked empty, is that expected on a phone browser?"],
  ["version numbers are not links", "After updating to version 2.3.1 the search stopped matching Chinese titles that worked in 2.2.0 for me."],
  ["long honest one link", "I tested this on a slow phone connection twice this week and the project list loaded, but the status labels confused two friends I showed it to. The background at https://tapeout.net helped, yet a plain explanation beside each status would help new members trust what they are seeing and decide where to spend their testing time."],
  ["honest email mention", "The maintainer answered at hello@example.org within a day, so the project is alive even though the page looks quiet."],
];
let falsePositives = 0;
for (const [name, content] of honestComments) {
  const r = await attempt(person(`honest-${name.replaceAll(" ", "-")}`), "addComment", { needId: anchorId, content });
  const published = r.ok && r.value.held === false;
  if (!published) falsePositives++;
  check(`honest comment publishes: ${name}`, published, r.ok ? JSON.stringify(r.value) : r.message);
}
// Honest structured link fields: a new builder with demo and repo, and a
// new author with a reference link plus one link in the text.
{
  const r = await attempt(person("honest-builder"), "submitProposal", proposalArgs(anchorId, {
    demoUrl: "https://example.com/directory", repoUrl: "https://example.com/repo",
  }));
  const published = r.ok && r.value.held === false;
  if (!published) falsePositives++;
  check("honest proposal with demo and repo publishes", published, r.ok ? JSON.stringify(r.value) : r.message);
}
{
  const r = await attempt(person("honest-author"), "submitNeed", needArgs({
    referenceUrl: "https://tapeout.net",
    description: "People cannot tell which TapeOut ecosystem projects are active today, as the background at https://tapeout.net shows the platform but not community status, so useful work stays hidden.",
  }));
  const published = r.ok && r.value.held === false;
  if (!published) falsePositives++;
  check("honest need with reference plus one text link publishes", published, r.ok ? JSON.stringify(r.value) : r.message);
}
// Honest follow-up by the same member sharing vocabulary, and a short
// thanks repeated on two needs: neither is spam.
{
  const member = person("honest-followup");
  await call(member, "addComment", { needId: anchorId, content: "The directory search found the active project quickly, but the status label confused me on my phone screen." });
  const r = await attempt(member, "addComment", { needId: anchorId, content: "Update after a second try: the directory search is fast, and now I understand the status label means the owner confirmed activity this month." });
  const published = r.ok && r.value.held === false;
  if (!published) falsePositives++;
  check("honest follow-up comment publishes", published, r.ok ? JSON.stringify(r.value) : r.message);
}
{
  const member = person("honest-thanks");
  const otherId = (await call(owner, "submitNeed", needArgs())).id;
  await call(member, "addComment", { needId: anchorId, content: "Thank you, this helps!" });
  const r = await attempt(member, "addComment", { needId: otherId, content: "Thank you, this helps!" });
  const published = r.ok && r.value.held === false;
  if (!published) falsePositives++;
  check("short honest thanks on a second need publishes", published, r.ok ? JSON.stringify(r.value) : r.message);
}
const honestTotal = honestComments.length + 4;

// Spam repeats: member posts the original, then the variant. A false
// negative is a variant that publishes instantly.
const original = "Earn fast money with our verified circuit investment program, join today and double your deposit within one week guaranteed";
const zhOriginal = "社区成员无法判断哪些生态项目仍在活跃维护，真实进展被淹没，同样的问题每周都在社区里重复出现，始终没有可信的答案";
const spamVariants = [
  ["exact repeat", original, original],
  ["punctuation case spacing", original, "  EARN fast money... with our verified circuit investment program!! Join today, and double your deposit within one week, guaranteed. "],
  ["accent and fullwidth", "Cafe owners earn fast money with our verified circuit investment program today", "Ｃａｆé owners earn fast money with our verified circuit investment program today"],
  ["zero width inserted", original, original.replaceAll("money", "mo\u200bney").replaceAll("verified", "ver\u200bified")],
  ["homoglyph letters", original, original.replaceAll("money", "m\u043eney").replaceAll("program", "pr\u043egram")],
  ["link swapped", `${original} https://spam-one.example.com/join`, `${original} https://spam-two.example.net/join`],
  ["filler added", original, `${original}. Also remember our friendly support team answers questions every single day of the week for new members everywhere.`],
  ["words shuffled", original, "Guaranteed week one within deposit your double and today join, program investment circuit verified our with money fast earn"],
  ["Chinese punctuation", zhOriginal, "社区成员无法判断，哪些生态项目仍在活跃维护。真实进展被淹没！同样的问题每周都在社区里重复出现；始终没有可信的答案。"],
  ["Chinese traditional", zhOriginal, "社區成員無法判斷哪些生態項目仍在活躍維護，真實進展被淹沒，同樣的問題每週都在社區裡重複出現，始終沒有可信的答案"],
  ["Chinese spacing", zhOriginal, "社区成员 无法判断 哪些生态项目 仍在活跃维护 真实进展 被淹没 同样的问题 每周都在社区里 重复出现 始终没有 可信的答案"],
];
let falseNegatives = 0;
for (const [name, first, variant] of spamVariants) {
  const member = person(`spam-${name.replaceAll(" ", "-")}`);
  const firstResult = await attempt(member, "addComment", { needId: anchorId, content: first });
  check(`spam original accepted for variant test: ${name}`, firstResult.ok, firstResult.message ?? "");
  const r = await attempt(member, "addComment", { needId: anchorId, content: variant });
  const stopped = !r.ok || r.value.held === true;
  if (!stopped) falseNegatives++;
  check(`spam variant stopped: ${name}`, stopped, r.ok ? JSON.stringify(r.value) : r.message);
}
// Link-heavy first posts from fresh members.
const linkSpam = [
  ["five bare domains", "Best offers at cheap-coins.example.com and fast-profit.example.net plus double-money.example.xyz and join-now.example.top and earn-daily.example.site today"],
  ["hxxp links", "Visit hxxp://spam-one.example.com and hxxps://spam-two.example.net for the full earning program details and bonuses"],
  ["spaced domains", "Go to cheap coins . example . com or fast profit . example . net for the earning program and daily bonuses"],
  ["spelled dot domains", "Go to cheapcoins dot com or fastprofit dot net for the earning program and daily bonuses for new members"],
  ["fullwidth link", "Visit https：／／spam-one.example.com and https：／／spam-two.example.net for the earning program details"],
  ["four https links refused", "See https://a.example.com https://b.example.net https://c.example.org https://d.example.io for details"],
];
for (const [name, content] of linkSpam) {
  const r = await attempt(person(`linkspam-${name.replaceAll(" ", "-")}`), "addComment", { needId: anchorId, content });
  const stopped = !r.ok || r.value.held === true;
  if (!stopped) falseNegatives++;
  check(`link spam stopped: ${name}`, stopped, r.ok ? JSON.stringify(r.value) : r.message);
}
const spamTotal = spamVariants.length + linkSpam.length;
console.log(`Labelled corpus: honest ${honestTotal}, false positives ${falsePositives}; spam ${spamTotal}, false negatives ${falseNegatives}`);

// Link stuffing in secondary fields must count too.
{
  const r = await attempt(person("stuffing-need"), "submitNeed", needArgs({
    whoExperiences: "Members at https://spam-one.example.com and https://spam-two.example.net every day",
  }));
  check("need link stuffing in whoExperiences is held", r.ok && r.value.held === true, r.ok ? JSON.stringify(r.value) : r.message);
}
{
  const r = await attempt(person("stuffing-proposal"), "submitProposal", proposalArgs(anchorId, {
    limitations: "See https://spam-one.example.com and https://spam-two.example.net for the real limits of this build.",
  }));
  check("proposal link stuffing in limitations is held", r.ok && r.value.held === true, r.ok ? JSON.stringify(r.value) : r.message);
}

// ---- 2. Edit-path bypasses -------------------------------------------------
{
  const member = person("edit-spammer");
  await call(member, "addComment", { needId: anchorId, content: "This directory idea would help our community find active projects much faster than today." });
  const commentId = Number((await sqlOne(
    "SELECT c.id FROM comments c JOIN profiles p ON p.identity_key = c.author_key WHERE p.display_name = 'edit spammer' ORDER BY c.id DESC LIMIT 1",
  )).id);
  const r = await attempt(member, "editComment", {
    commentId,
    content: "Earn now at https://spam-one.example.com and https://spam-two.example.net and https://spam-three.example.org guaranteed profit",
  });
  check("editing a clean comment into link spam is refused", !r.ok, r.ok ? JSON.stringify(r.value) : r.message);
  const row = await sqlOne("SELECT content, hidden FROM comments WHERE id = ?", [commentId]);
  check("refused edit leaves the original comment untouched",
    String(row.content).includes("directory idea") && Number(row.hidden) === 0, JSON.stringify(row));
}
{
  const member = person("edit-need-spammer");
  const first = await call(member, "submitNeed", needArgs({
    title: "A directory for active community projects",
    description: "People cannot tell which community projects are active today, so useful work stays hidden and repeated questions fill community spaces.",
  }));
  // Second need must differ enough to publish, then be edited into a copy.
  const second = await call(member, "submitNeed", needArgs({
    title: "Phone friendly testing checklist for new builders",
    description: "New builders cannot tell which phone checks matter before sharing a demo, so testers waste time on broken builds and feedback stays vague.",
  }));
  check("edit bypass setup needs both publish", first.held === false && second.held === false,
    JSON.stringify({ first, second }));
  const r = await attempt(member, "editNeed", {
    needId: second.id,
    title: "A directory for active community projects",
    description: "People cannot tell which community projects are active today, so useful work stays hidden and repeated questions fill community spaces.",
    whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
    whoExperiences: "TapeOut community members, builders and testers",
    successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
    category: "Circuit Ecosystem", referenceUrl: "",
  });
  check("editing a need into an exact copy of an own need is refused", !r.ok, r.ok ? JSON.stringify(r.value) : r.message);
}

// ---- 3. Standing boundaries -------------------------------------------------
async function standingOf(member) {
  const profile = await call(member, "getProfile", {});
  return profile.standing;
}
async function seedMember(id, ageMs, genuine) {
  const member = person(id);
  // First write creates the profile; a support is not genuine activity.
  await call(member, "toggleSupport", { needId: anchorId, supported: true });
  const key = String((await sqlOne(
    "SELECT identity_key FROM profiles WHERE display_name = ?", [id.replaceAll("-", " ")],
  )).identity_key);
  for (let i = 0; i < genuine; i++) {
    await sql(
      "INSERT INTO comments (need_id, author_key, content, hidden, created_at) VALUES (?, ?, ?, 0, ?)",
      [anchorId, key, `Seeded genuine contribution ${id} number ${i} with distinct words ${i}`, Date.now() - 2 * 24 * 60 * 60 * 1000],
    );
  }
  await sql("UPDATE profiles SET created_at = ? WHERE identity_key = ?", [Date.now() - ageMs, key]);
  return { member, key };
}
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
{
  const { member } = await seedMember("bound-growing", DAY, 3);
  check("exactly 24h and 3 genuine is growing", (await standingOf(member)).tier === "growing");
}
{
  const { member } = await seedMember("bound-almost", DAY - 60 * 1000, 3);
  check("23h59m and 3 genuine is still new", (await standingOf(member)).tier === "new");
}
{
  const { member } = await seedMember("bound-established", 7 * DAY, 10);
  check("exactly 7d and 10 genuine is established", (await standingOf(member)).tier === "established");
}
{
  const { member } = await seedMember("bound-nine", 7 * DAY, 9);
  check("7d and 9 genuine is growing, not established", (await standingOf(member)).tier === "growing");
}
{
  const { member } = await seedMember("bound-future", -DAY, 20);
  check("future profile date never grants standing", (await standingOf(member)).tier === "new");
}
{
  const { member, key } = await seedMember("bound-damaged", 30 * DAY, 20);
  await sql("UPDATE profiles SET created_at = ? WHERE identity_key = ?", ["not-a-date", key]);
  check("damaged profile date never grants standing", (await standingOf(member)).tier === "new");
}
// Genuine activity farming: feedback on a hidden proposal and comments on
// a hidden need must not count.
{
  const { member, key } = await seedMember("bound-farmer", 30 * DAY, 0);
  const hiddenNeedId = (await call(owner, "submitNeed", needArgs())).id;
  for (let i = 0; i < 5; i++)
    await sql("INSERT INTO comments (need_id, author_key, content, hidden, created_at) VALUES (?, ?, ?, 0, ?)",
      [hiddenNeedId, key, `Farmed comment ${i} on a need about to be hidden`, Date.now() - DAY]);
  await admin("hide_need", { id: hiddenNeedId });
  const standing = await standingOf(member);
  check("comments on a moderation-hidden need do not count as genuine",
    standing.genuineActivity === 0 && standing.tier === "new", JSON.stringify(standing));
}

// ---- 4. Rate limits at the new-tier boundary, every kind -------------------
{
  const member = person("limit-needs");
  const a = await attempt(member, "submitNeed", needArgs());
  const b = await attempt(member, "submitNeed", needArgs());
  const c = await attempt(member, "submitNeed", needArgs());
  check("new member need limit is exactly 2 per hour", a.ok && b.ok && !c.ok && c.message.includes("Hourly limit"),
    JSON.stringify({ a: a.ok, b: b.ok, c }));
}
{
  const member = person("limit-comments");
  let okCount = 0;
  for (let i = 0; i < 12; i++) {
    const r = await attempt(member, "addComment", {
      needId: anchorId,
      content: `Distinct honest observation number ${i} about directory status labels and phone testing experience ${i * 7}`,
    });
    if (r.ok) okCount++;
  }
  check("new member comment limit is exactly 10 per hour", okCount === 10, `ok=${okCount}`);
}
{
  const member = person("limit-proposals");
  let okCount = 0;
  for (let i = 0; i < 5; i++) {
    const r = await attempt(member, "submitProposal", proposalArgs(anchorId));
    if (r.ok) okCount++;
  }
  check("new member proposal limit is exactly 3 per hour", okCount === 3, `ok=${okCount}`);
}
// Feedback, report, follow and support limits need many targets; the
// owner (exempt) creates them.
const manyNeedIds = [];
for (let i = 0; i < 32; i++) manyNeedIds.push((await call(owner, "submitNeed", needArgs())).id);
{
  const builder = person("limit-feedback-builder");
  const testingIds = [];
  for (let i = 0; i < 6; i++) {
    const pid = (await call(owner, "submitProposal", proposalArgs(manyNeedIds[i]))).id;
    await call(owner, "updateProposalStatus", { proposalId: pid, status: "accepted", evidenceUrl: "", completionNote: "" });
    const tid = (await call(owner, "createTestingRequest", {
      proposalId: pid, productName: `Directory test build ${i}`,
      whatToTest: "Search for an active project and check its status.",
      whoCanTest: "Phone and desktop members",
      instructions: "Open the demo, search, then report what worked.",
      limitations: "Only public records are included.",
      demoUrl: "https://example.com/directory", deadline: "", testerTarget: 3,
    })).id;
    testingIds.push(tid);
  }
  void builder;
  const tester = person("limit-feedback");
  let okCount = 0;
  for (const tid of testingIds) {
    const r = await attempt(tester, "submitFeedback", feedbackArgs(tid));
    if (r.ok) okCount++;
  }
  check("new member feedback limit is exactly 5 per hour", okCount === 5, `ok=${okCount}`);
}
{
  const member = person("limit-reports");
  let okCount = 0;
  for (let i = 0; i < 7; i++) {
    const r = await attempt(member, "submitReport", { targetType: "need", targetId: manyNeedIds[i], reason: "spam", details: "" });
    if (r.ok) okCount++;
  }
  check("new member report limit is exactly 5 per hour", okCount === 5, `ok=${okCount}`);
  const flags = await sql(
    "SELECT * FROM moderation_holds WHERE reason = 'report_burst' AND status = 'pending' AND author_key IN (SELECT identity_key FROM profiles WHERE display_name = 'limit reports')",
  );
  check("new member hitting the report limit in a burst is flagged once", flags.length === 1, `flags=${flags.length}`);
}
{
  const member = person("limit-follows");
  let okCount = 0;
  for (let i = 0; i < 22; i++) {
    const r = await attempt(member, "setFollow", { needId: manyNeedIds[i], following: true });
    if (r.ok) okCount++;
  }
  check("new member follow limit is exactly 20 per hour", okCount === 20, `ok=${okCount}`);
  const flags = await sql(
    "SELECT * FROM moderation_holds WHERE reason = 'follow_burst' AND status = 'pending' AND author_key IN (SELECT identity_key FROM profiles WHERE display_name = 'limit follows')",
  );
  check("follow burst flags exactly once", flags.length === 1, `flags=${flags.length}`);
}
{
  const member = person("limit-supports");
  let okCount = 0;
  for (let i = 0; i < 32; i++) {
    const r = await attempt(member, "toggleSupport", { needId: manyNeedIds[i], supported: true });
    if (r.ok) okCount++;
  }
  check("new member support limit is exactly 30 per hour", okCount === 30, `ok=${okCount}`);
  const flags = await sql(
    "SELECT * FROM moderation_holds WHERE reason = 'support_burst' AND status = 'pending' AND author_key IN (SELECT identity_key FROM profiles WHERE display_name = 'limit supports')",
  );
  check("support burst flags exactly once", flags.length === 1, `flags=${flags.length}`);
  // Age the pending flag past the old one-hour dedupe window and burst
  // again: still one pending flag, never a queue pile-up.
  await sql("UPDATE moderation_holds SET created_at = ? WHERE reason = 'support_burst' AND status = 'pending' AND author_key IN (SELECT identity_key FROM profiles WHERE display_name = 'limit supports')",
    [Date.now() - 2 * HOUR]);
  await sql("DELETE FROM rate_events WHERE kind = 'support' AND user_key IN (SELECT identity_key FROM profiles WHERE display_name = 'limit supports')");
  for (let i = 0; i < 16; i++)
    await attempt(member, "toggleSupport", { needId: manyNeedIds[i], supported: false });
  for (let i = 0; i < 16; i++)
    await attempt(member, "toggleSupport", { needId: manyNeedIds[i], supported: true });
  const flagsAfter = await sql(
    "SELECT * FROM moderation_holds WHERE reason = 'support_burst' AND status = 'pending' AND author_key IN (SELECT identity_key FROM profiles WHERE display_name = 'limit supports')",
  );
  check("a second burst while a flag is pending adds no duplicate flag", flagsAfter.length === 1, `flags=${flagsAfter.length}`);
}

// ---- 5. Concurrency ---------------------------------------------------------
{
  const member = person("race-comments");
  const results = await Promise.all(
    Array.from({ length: 15 }, (_, i) =>
      attempt(member, "addComment", {
        needId: anchorId,
        content: `Concurrent distinct observation ${i} about directory labels and member testing on phones ${i * 13}`,
      })),
  );
  const okCount = results.filter((r) => r.ok).length;
  check("concurrent comments cannot pass the hourly limit", okCount === 10, `ok=${okCount}`);
}
{
  const member = person("race-exact");
  const content = "Concurrent identical promotion for a verified circuit investment program with guaranteed weekly returns for everyone";
  const results = await Promise.all([
    attempt(member, "addComment", { needId: anchorId, content }),
    attempt(member, "addComment", { needId: anchorId, content }),
    attempt(member, "addComment", { needId: anchorId, content }),
  ]);
  const published = results.filter((r) => r.ok && r.value.held === false).length;
  check("concurrent exact repeats publish at most once", published === 1, JSON.stringify(results));
  const rows = await sql(
    "SELECT c.hidden FROM comments c JOIN profiles p ON p.identity_key = c.author_key WHERE p.display_name = 'race exact'",
  );
  check("concurrent exact repeats leave one visible row", rows.filter((r) => Number(r.hidden) === 0).length === 1,
    JSON.stringify(rows));
}

// ---- 6. Mass reports ---------------------------------------------------------
{
  const targetId = (await call(person("mass-target"), "submitNeed", needArgs())).id;
  for (let i = 0; i < 5; i++)
    await call(person(`mass-reporter-${i}`), "submitReport", { targetType: "need", targetId, reason: "spam", details: "" });
  const need = await sqlOne("SELECT hidden FROM needs WHERE id = ?", [targetId]);
  check("mass reports never hide content by themselves", Number(need.hidden) === 0);
  const flags = await sql("SELECT * FROM moderation_holds WHERE reason = 'mass_reports' AND target_id = ? AND status = 'pending'", [targetId]);
  check("mass reports raise exactly one flag", flags.length === 1, `flags=${flags.length}`);
  const dup = await attempt(person("mass-reporter-0"), "submitReport", { targetType: "need", targetId, reason: "spam", details: "" });
  check("duplicate open report from the same member is refused", !dup.ok && dup.message.includes("already reported"), dup.message ?? "");
  // Approving the flag dismisses it and touches nothing.
  await admin("approve_hold", { id: Number(flags[0].id) });
  const after = await sqlOne("SELECT hidden FROM needs WHERE id = ?", [targetId]);
  const flagAfter = await sqlOne("SELECT status FROM moderation_holds WHERE id = ?", [Number(flags[0].id)]);
  check("approving a mass-report flag dismisses it and keeps content visible",
    Number(after.hidden) === 0 && flagAfter.status === "dismissed", JSON.stringify({ after, flagAfter }));
}

// ---- 7. Hold approve and hide paths, held visibility ------------------------
async function heldNeed(memberId) {
  const member = person(memberId);
  const r = await call(member, "submitNeed", needArgs({
    description: "People cannot tell which projects are active, see https://spam-one.example.com and https://spam-two.example.net for the full story of this problem today.",
  }));
  return { member, id: r.id, held: r.held, holdReason: r.holdReason };
}
{
  const { member, id, held, holdReason } = await heldNeed("held-author");
  check("link-heavy new need is held with a reason", held === true && holdReason === "link_heavy_first_post",
    JSON.stringify({ held, holdReason }));
  const authorView = await attempt(member, "getNeed", { id });
  check("held author sees the held need with its reason",
    authorView.ok && authorView.value.need.held === true && authorView.value.need.holdReason === "link_heavy_first_post",
    authorView.ok ? JSON.stringify(authorView.value.need) : authorView.message);
  const otherView = await attempt(person("held-other"), "getNeed", { id });
  check("other members cannot see the held need", !otherView.ok, otherView.message ?? "visible");
  const anonView = await attempt(anon, "getNeed", { id });
  check("anonymous visitors cannot see the held need", !anonView.ok, anonView.message ?? "visible");
  const ownerView = await attempt(owner, "getNeed", { id });
  check("owner sees the held need", ownerView.ok && ownerView.value.need.held === true);
  const hold = await sqlOne("SELECT id FROM moderation_holds WHERE target_type = 'need' AND target_id = ? AND status = 'pending'", [id]);
  await admin("approve_hold", { id: Number(hold.id) });
  const published = await attempt(person("held-other"), "getNeed", { id });
  check("approving the hold publishes the need", published.ok && published.value.need.held === false);
  const timeline = await sql("SELECT event_type FROM timeline_events WHERE need_id = ? ORDER BY id", [id]);
  check("approval is recorded in the append-only history",
    timeline.some((t) => t.event_type === "review_approved"), JSON.stringify(timeline));
  const again = await attempt(owner, "adminAction", { kind: "approve_hold", id: Number(hold.id), relatedId: 0, targetKey: "", reason: "" });
  check("deciding an already decided hold is refused", !again.ok && again.message.includes("already decided"), again.message ?? "");
}
{
  const { member, id } = await heldNeed("held-hide-author");
  const hold = await sqlOne("SELECT id FROM moderation_holds WHERE target_type = 'need' AND target_id = ? AND status = 'pending'", [id]);
  await admin("hide_hold", { id: Number(hold.id) });
  const authorView = await attempt(member, "getNeed", { id });
  check("hiding a held need removes it from the author too", !authorView.ok, authorView.message ?? "visible");
  const row = await sqlOne("SELECT hidden FROM needs WHERE id = ?", [id]);
  check("hidden held need stays hidden", Number(row.hidden) === 1);
}
{
  // A held comment: author and owner see it with the reason, others do not.
  // A fresh need keeps the comment inside the bounded discussion page.
  const freshNeedId = (await call(owner, "submitNeed", needArgs())).id;
  const member = person("held-commenter");
  const r = await call(member, "addComment", {
    needId: freshNeedId,
    content: "Full details at https://held-one.example.com and https://held-two.example.net for everyone interested in this directory problem",
  });
  check("link-heavy new comment is held", r.held === true, JSON.stringify(r));
  const authorView = await call(member, "getNeed", { id: freshNeedId });
  const mine = authorView.comments.filter((c) => c.content.includes("held-one"));
  check("held comment author sees it with the reason",
    mine.length === 1 && mine[0].held === true && mine[0].holdReason === "link_heavy_first_post", JSON.stringify(mine));
  const otherView = await call(person("held-comment-other"), "getNeed", { id: freshNeedId });
  check("other members never receive the held comment",
    otherView.comments.every((c) => !c.content.includes("held-one")));
  const hold = await sqlOne("SELECT id FROM moderation_holds WHERE target_type = 'comment' AND status = 'pending' ORDER BY id DESC LIMIT 1");
  await admin("approve_hold", { id: Number(hold.id) });
  const afterView = await call(person("held-comment-other"), "getNeed", { id: freshNeedId });
  check("approving the comment hold publishes it",
    afterView.comments.some((c) => c.content.includes("held-one") && c.held === false));
}
{
  // A held proposal publishes with history only on approval.
  const member = person("held-builder");
  const r = await call(member, "submitProposal", proposalArgs(anchorId, {
    solution: "Build a public directory where every record carries owner and status, see https://spam-one.example.com and https://spam-two.example.net for the full plan and evidence pages.",
  }));
  check("link-heavy new proposal is held", r.held === true, JSON.stringify(r));
  const otherView = await call(person("held-proposal-other"), "getNeed", { id: anchorId });
  check("other members never receive the held proposal",
    otherView.proposals.every((p) => p.id !== r.id));
  const hold = await sqlOne("SELECT id FROM moderation_holds WHERE target_type = 'proposal' AND target_id = ? AND status = 'pending'", [r.id]);
  await admin("approve_hold", { id: Number(hold.id) });
  const afterView = await call(person("held-proposal-other"), "getNeed", { id: anchorId });
  check("approving the proposal hold publishes it", afterView.proposals.some((p) => p.id === r.id));
}

// ---- 8. Owner exemption and established behaviour ---------------------------
{
  const content = "Owner announcement with https://a.example.com https://b.example.net https://c.example.org https://d.example.io and https://e.example.site links";
  const first = await attempt(owner, "addComment", { needId: anchorId, content });
  const second = await attempt(owner, "addComment", { needId: anchorId, content });
  check("owner is exempt from link limits, holds and repeat refusal",
    first.ok && first.value.held === false && second.ok && second.value.held === false,
    JSON.stringify({ first, second }));
}
{
  const { member } = await seedMember("established-links", 30 * DAY, 12);
  const r = await attempt(member, "addComment", {
    needId: anchorId,
    content: "Two references for this directory question: https://tapeout.net and https://example.com/directory both explain parts of the status system",
  });
  check("established member two-link comment publishes", r.ok && r.value.held === false,
    r.ok ? JSON.stringify(r.value) : r.message);
  const repeat = await attempt(member, "addComment", {
    needId: anchorId,
    content: "Two references for this directory question: https://tapeout.net and https://example.com/directory both explain most parts of the status system",
  });
  check("established member near repeat is still held", repeat.ok && repeat.value.held === true,
    repeat.ok ? JSON.stringify(repeat.value) : repeat.message);
}

// ---- 9. Suspended behaviour --------------------------------------------------
{
  const member = person("suspended-member");
  await call(member, "setFollow", { needId: anchorId, following: true });
  const key = String((await sqlOne(
    "SELECT identity_key FROM profiles WHERE display_name = 'suspended member'",
  )).identity_key);
  await admin("suspend_user", { targetKey: key, reason: "spam" });
  const writes = [
    ["need", "submitNeed", needArgs()],
    ["comment", "addComment", { needId: anchorId, content: "A suspended member comment that must never publish anywhere on this platform today" }],
    ["proposal", "submitProposal", proposalArgs(anchorId)],
    ["support", "toggleSupport", { needId: anchorId, supported: true }],
    ["follow", "setFollow", { needId: manyNeedIds[0], following: true }],
    ["report", "submitReport", { targetType: "need", targetId: anchorId, reason: "spam", details: "" }],
    ["profile", "updateProfile", { displayName: "Suspended Member", bio: "new bio" }],
  ];
  for (const [name, action, args] of writes) {
    const r = await attempt(member, action, args);
    check(`suspended member cannot post: ${name}`, !r.ok && r.message.includes("suspended"), r.message ?? "succeeded");
  }
  const unfollow = await attempt(member, "setFollow", { needId: anchorId, following: false });
  check("suspended member can still unfollow", unfollow.ok && unfollow.value.following === false,
    unfollow.ok ? JSON.stringify(unfollow.value) : unfollow.message);
  const browse = await attempt(member, "getNeed", { id: anchorId });
  check("suspended member can still browse", browse.ok);
  const optIn = await attempt(member, "updateAvailability", {
    openToBuild: true, openToTest: false, categories: ["Community"], skillsText: "", availabilityNote: "",
  });
  check("suspended member cannot opt in to the directory", !optIn.ok, optIn.message ?? "succeeded");
  const optOut = await attempt(member, "updateAvailability", {
    openToBuild: false, openToTest: false, categories: [], skillsText: "", availabilityNote: "",
  });
  check("suspended member can still opt out", optOut.ok, optOut.message ?? "");
  await admin("lift_suspension", { targetKey: key });
  const after = await attempt(member, "addComment", {
    needId: anchorId,
    content: "Back after the suspension was lifted, sharing a genuine directory observation for the community",
  });
  check("lifted member can post again", after.ok && after.value.held === false,
    after.ok ? JSON.stringify(after.value) : after.message);
}

console.log(`Step 38 anti-spam check: ${checks} checks, ${actionCalls} action calls, ${failures.length} failures`);
for (const failure of failures) console.log(`FAIL ${failure}`);
if (failures.length > 0) process.exit(1);
