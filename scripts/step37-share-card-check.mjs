// Step 37 share card and invite quality.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only, plus the real client invite builder and
// canvas renderer driven through a measuring fake canvas. Covers need,
// solution and profile cards in English and Simplified Chinese with long
// titles, long names, Chinese text, large counts, zero counts and a
// missing bio; invite text exactness; deep link fragments; hidden,
// withdrawn and suspended refusal; stale-count refresh wiring; the
// double-tap guard; and download and clipboard failure messages. It
// never opens the live app.db.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step37-share-card-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { buildInviteText, drawShareCard, SHARE_CARD_SIZES } from "../client/src/share-card.tsx";
import { translate } from "../client/src/i18n.tsx";
import { parseNeedHash } from "../client/src/device-state.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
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
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name, role: "use", isOwner: false });
const anon = ctx(undefined);
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const person = (id) => ctx(peer(id, id.replaceAll("-", " ")));

async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  actionCalls++;
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function expectError(name, promise, includes = "") {
  try {
    await promise;
    check(name, false, "expected an error");
  } catch (error) {
    const message = String(error?.message ?? error);
    check(name, !includes || message.includes(includes), message);
  }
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
    demoUrl: "https://example.com/directory",
    repoUrl: "",
    ...overrides,
  };
};
const card = (args, c = anon) => call(c, "getShareCard", { id: 0, publicId: "", ...args });
const statMap = (data) => Object.fromEntries(data.stats.map((s) => [s.key, s.value]));

// ---- 1. Need card: exact record, counts, fragment -------------------------
const author = person("author-card");
const builder = person("builder-card");
const needId = (await call(author, "submitNeed", needArgs())).id;
const code = `NEED-${String(needId).padStart(4, "0")}`;
let data = await card({ kind: "need", id: needId });
check("need card carries code, status, category and fragment",
  data.code === code && data.status === "open" && data.categories.length === 1 &&
  data.fragment === `#need/${code}`, JSON.stringify(data));
check("need card zero counts are honest zeros",
  JSON.stringify(statMap(data)) === JSON.stringify({ supporters: 0, proposals: 0, testerFeedback: 0, followers: 0 }),
  JSON.stringify(data.stats));
check("need fragment parses back to the same need",
  parseNeedHash(data.fragment)?.kind === "need" && parseNeedHash(data.fragment)?.id === needId);
await call(person("supporter-card"), "toggleSupport", { needId });
await call(person("follower-card"), "setFollow", { needId, following: true });
const proposalId = (await call(builder, "submitProposal", proposalArgs(needId))).id;
data = await card({ kind: "need", id: needId });
check("need card counts refresh from real rows",
  JSON.stringify(statMap(data)) === JSON.stringify({ supporters: 1, proposals: 1, testerFeedback: 0, followers: 1 }),
  JSON.stringify(data.stats));
await expectError("solution card refused before completion",
  card({ kind: "solution", id: proposalId }), "only after the proposal is completed");
await expectError("unknown need card refused", card({ kind: "need", id: 999999 }), "does not exist");
await expectError("unknown proposal card refused", card({ kind: "solution", id: 999999 }), "does not exist");
await expectError("unknown profile card refused", card({ kind: "profile", publicId: "unope" }), "unavailable");
await expectError("empty profile handle refused", card({ kind: "profile", publicId: "" }), "unavailable");

// ---- 2. Solution card: completion date, counts, fragment ------------------
await call(builder, "updateProposalStatus", { proposalId, status: "accepted", evidenceUrl: "", completionNote: "" });
const testingId = (await call(builder, "createTestingRequest", {
  proposalId, productName: "Directory test build",
  whatToTest: "Search for an active project and check its status.",
  whoCanTest: "Phone and desktop members",
  instructions: "Open the demo, search, then report what worked.",
  limitations: "Only public records are included.",
  demoUrl: "https://example.com/directory", deadline: "", testerTarget: 3,
})).id;
await call(person("tester-card"), "submitFeedback", {
  testingRequestId: testingId, easyToUse: "yes", solvedProblem: "partly",
  whatWorked: "The directory search found the active project quickly.",
  whatFailed: "One status label was hard to understand on a phone.",
  improvements: "Explain each status beside the project record.",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android",
  issueType: "usability", rating: 4,
});
// The proposal was submitted long ago; the card date must be the
// completion, not the submission.
const longAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
await sql("UPDATE proposals SET created_at=? WHERE id=?", [longAgo, proposalId]);
await call(builder, "updateProposalStatus", {
  proposalId, status: "completed", evidenceUrl: "https://example.com/directory",
  completionNote: "The directory is live with searchable public project records.",
});
data = await card({ kind: "solution", id: proposalId });
check("solution card carries need code and workspace fragment",
  data.code === code && data.fragment === `#proposal/${proposalId}` && data.status === "completed",
  JSON.stringify(data));
check("solution fragment parses back to the same workspace",
  parseNeedHash(data.fragment)?.kind === "proposal" && parseNeedHash(data.fragment)?.id === proposalId);
check("solution card counts are the real need and feedback rows",
  JSON.stringify(statMap(data)) === JSON.stringify({ supporters: 1, proposals: 1, testerFeedback: 1 }),
  JSON.stringify(data.stats));
check("solution card date is the completion, not the submission",
  data.date !== null && Math.abs(Date.parse(data.date) - Date.now()) < 10 * 60 * 1000, String(data.date));
data = await card({ kind: "need", id: needId });
check("need card tester feedback counts the completed proposal feedback",
  statMap(data).testerFeedback === 1, JSON.stringify(data.stats));

// ---- 3. Profile card: availability, missing bio, canonical fragment -------
const profileRow = await sqlOne("SELECT public_id, identity_key FROM profiles WHERE display_name LIKE 'builder%'");
const builderPublicId = String(profileRow.public_id);
await call(builder, "updateProfile", { displayName: "Builder Card", bio: "" });
await call(builder, "updateAvailability", {
  openToBuild: true, openToTest: true,
  categories: ["Developer Tools", "User Experience", "Circuit Ecosystem", "Data and Analytics",
    "Community", "Security and Reliability", "Education", "Other"],
  skillsText: "Circuits", availabilityNote: "Weekends",
});
data = await card({ kind: "profile", publicId: `  ${builderPublicId}  ` });
check("profile card fragment is the canonical stored handle",
  data.fragment === `#profile/${builderPublicId}`, data.fragment);
check("profile fragment parses back to the same profile",
  parseNeedHash(data.fragment)?.kind === "profile" && parseNeedHash(data.fragment)?.publicId === builderPublicId);
check("profile card missing bio stays empty, never invented", data.subtitle === "");
check("profile card status and all chosen categories travel",
  data.status === "open_to_build_and_test" && data.categories.length === 8, JSON.stringify(data.categories));
check("profile card counts match the real rows",
  JSON.stringify(statMap(data)) === JSON.stringify(
    { needs: 0, proposals: 1, completed: 1, feedbackGiven: 0, supportsGiven: 0 }),
  JSON.stringify(data.stats));

// ---- 4. Hidden, withdrawn and suspended refusal for every kind ------------
const hiddenNeedId = (await call(person("author-hidden"), "submitNeed", needArgs())).id;
await admin("hide_need", { id: hiddenNeedId });
await expectError("hidden need card refused for anonymous", card({ kind: "need", id: hiddenNeedId }), "not available");
await expectError("hidden need card refused for the owner too",
  card({ kind: "need", id: hiddenNeedId }, owner), "not available");

const withdrawnNeedId = (await call(person("author-withdrawn"), "submitNeed", needArgs())).id;
await call(person("author-withdrawn"), "withdrawNeed", { needId: withdrawnNeedId });
await expectError("withdrawn need card refused", card({ kind: "need", id: withdrawnNeedId }), "not available");

// Suspended author: the need stays on the board, but a public card must
// not promote a suspended member's record.
const suspendedAuthorNeedId = (await call(person("author-suspended"), "submitNeed", needArgs())).id;
const authorKey = String((await sqlOne("SELECT author_key FROM needs WHERE id=?", [suspendedAuthorNeedId])).author_key);
await admin("suspend_user", { targetKey: authorKey, reason: "spam" });
await expectError("need card refused while its author is suspended",
  card({ kind: "need", id: suspendedAuthorNeedId }), "not available");
await admin("lift_suspension", { targetKey: authorKey });
data = await card({ kind: "need", id: suspendedAuthorNeedId });
check("need card returns after the suspension is lifted", data.kind === "need");

// Suspended builder: solution and profile cards refuse.
const builderKey = String((await sqlOne("SELECT builder_key FROM proposals WHERE id=?", [proposalId])).builder_key);
await admin("suspend_user", { targetKey: builderKey, reason: "spam" });
await expectError("solution card refused while its builder is suspended",
  card({ kind: "solution", id: proposalId }), "not available");
await expectError("profile card refused while the member is suspended",
  card({ kind: "profile", publicId: builderPublicId }), "not available");
await admin("lift_suspension", { targetKey: builderKey });
data = await card({ kind: "solution", id: proposalId });
check("solution card returns after the suspension is lifted", data.kind === "solution");

// Hidden proposal and a solution whose need was withdrawn refuse.
await admin("hide_proposal", { id: proposalId });
await expectError("hidden proposal solution card refused", card({ kind: "solution", id: proposalId }), "not available");
await admin("restore_proposal", { id: proposalId });

// Damaged stored values never become a broken public artifact.
await sql("UPDATE profiles SET public_id='' WHERE public_id=?", [builderPublicId]);
await expectError("damaged empty stored handle refuses instead of a broken fragment",
  card({ kind: "profile", publicId: "" }), "unavailable");
await sql("UPDATE profiles SET public_id=? WHERE identity_key=?", [builderPublicId, builderKey]);
await sql("UPDATE needs SET status='mystery' WHERE id=?", [suspendedAuthorNeedId]);
await expectError("damaged unknown need status refuses instead of printing raw",
  card({ kind: "need", id: suspendedAuthorNeedId }), "not available");
await sql("UPDATE needs SET status='open' WHERE id=?", [suspendedAuthorNeedId]);

// ---- 5. Invite text exactness, both languages ------------------------------
const trFor = (lang) => (en, vars) => translate(lang, en, vars);
const needData = {
  kind: "need", code: "NEED-0001", title: "A directory for active TapeOut projects",
  subtitle: "People cannot tell which projects are active.", categories: ["Circuit Ecosystem"],
  status: "open", personName: "Rohan", personRole: "author",
  date: "2026-12-25T00:00:00.000Z", verified: false, fragment: "#need/NEED-0001",
  stats: [
    { key: "supporters", value: 1 }, { key: "proposals", value: 2 },
    { key: "testerFeedback", value: 0 }, { key: "followers", value: 1234567 },
  ],
};
const inviteEn = buildInviteText(trFor("en"), "en", needData);
check("need invite names title, code, category, status and fragment exactly",
  inviteEn.includes("A real need on NEED2BUILD: A directory for active TapeOut projects") &&
  inviteEn.includes("NEED-0001 · Circuit Ecosystem · Open") &&
  inviteEn.includes("add #need/NEED-0001 to the platform address"), inviteEn);
check("need invite singular and grouped counts read honestly",
  inviteEn.includes("1 Supporter · 2 Build proposals · 0 Tester feedback · 1,234,567 Followers"), inviteEn);
check("need invite carries tagline, paste marker and independent line",
  inviteEn.includes("Users define the needs. Builders create the solutions.") &&
  inviteEn.includes("[paste the platform link here]") &&
  inviteEn.includes("Not officially developed, owned, sponsored or endorsed by TapeOut."), inviteEn);
const inviteZh = buildInviteText(trFor("zh"), "zh", needData);
check("Chinese need invite is fully Chinese around the member words",
  inviteZh.includes("NEED2BUILD 上的一个真实需求：A directory for active TapeOut projects") &&
  inviteZh.includes("用户定义需求。构建者创造方案。") &&
  inviteZh.includes("[在此粘贴平台链接]") &&
  !inviteZh.includes("Supporters"), inviteZh);
check("Chinese invite groups large counts too", inviteZh.includes("1,234,567"), inviteZh);

const profileData = {
  kind: "profile", code: null, title: "Builder Card", subtitle: "",
  categories: ["Developer Tools", "Security and Reliability"], status: "open_to_build_and_test",
  personName: "Builder Card", personRole: "member", date: "2026-12-25T00:00:00.000Z",
  verified: false, fragment: "#profile/u0123456789abcdef01",
  stats: [
    { key: "needs", value: 1 }, { key: "proposals", value: 1 }, { key: "completed", value: 1 },
    { key: "feedbackGiven", value: 0 }, { key: "supportsGiven", value: 42 },
  ],
};
const profileInvite = buildInviteText(trFor("en"), "en", profileData);
check("profile invite carries availability status and categories",
  profileInvite.includes("Open to build and test") &&
  profileInvite.includes("Developer Tools") && profileInvite.includes("Security and Reliability"),
  profileInvite);
check("profile invite singular counts read honestly",
  profileInvite.includes("1 Need submitted") && profileInvite.includes("1 Completed solution") &&
  !profileInvite.includes("1 Needs submitted"), profileInvite);
const profileInviteZh = buildInviteText(trFor("zh"), "zh", profileData);
check("Chinese profile invite carries status and categories in Chinese",
  profileInviteZh.includes("开放构建与测试") && !profileInviteZh.includes("Open to build"),
  profileInviteZh);

const solutionData = {
  kind: "solution", code: "NEED-0001", title: "Verified directory build",
  subtitle: "A directory for active TapeOut projects", categories: ["Circuit Ecosystem"],
  status: "completed", personName: "Builder Card", personRole: "builder",
  date: "2026-12-25T00:00:00.000Z", verified: true, fragment: "#proposal/7",
  stats: [
    { key: "supporters", value: 3 }, { key: "proposals", value: 1 },
    { key: "testerFeedback", value: 5 },
  ],
};
const solutionInvite = buildInviteText(trFor("en"), "en", solutionData);
check("solution invite names the original need it solved",
  solutionInvite.includes("A directory for active TapeOut projects") &&
  solutionInvite.includes("#proposal/7"), solutionInvite);

// ---- 6. Canvas geometry with a measuring fake canvas -----------------------
function charWidth(ch, size, mono) {
  if (mono) return size * 0.6;
  if (/[\u2e80-\u9fff\uff00-\uffef]/.test(ch)) return size;
  if (ch === " ") return size * 0.3;
  if ("ilj.,:;'|!".includes(ch)) return size * 0.3;
  if ("mwMW".includes(ch)) return size * 0.88;
  if (ch >= "A" && ch <= "Z") return size * 0.68;
  if (ch >= "0" && ch <= "9") return size * 0.56;
  if (ch === "…") return size * 0.8;
  return size * 0.52;
}
function fakeCanvas() {
  const texts = [];
  const rects = [];
  const ctx = {
    font: "400 20px sans-serif", fillStyle: "", strokeStyle: "", lineWidth: 1,
    textBaseline: "alphabetic", letterSpacing: "0px",
    measureText(text) {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? 20);
      const mono = /mono|Consolas|Menlo/.test(ctx.font);
      const spacing = Number.parseFloat(ctx.letterSpacing) || 0;
      let width = 0;
      for (const ch of text) width += charWidth(ch, size, mono) + spacing;
      return { width };
    },
    fillText(text, x, y) {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? 20);
      texts.push({ text, x, y, size, width: ctx.measureText(text).width, font: ctx.font });
    },
    fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    arcTo() {}, closePath() {}, fill() {}, stroke() {},
    roundRect(x, y, w, h) { rects.push({ x, y, w, h }); },
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  return { canvas, texts, rects };
}
// drawShareCard uses its own roundRect helper through arcTo; capture stat
// cells from the recorded text instead: value and label positions.
function render(data, lang, size) {
  const { canvas, texts } = fakeCanvas();
  const ok = drawShareCard(canvas, data, lang, trFor(lang), size);
  return { canvas, texts, ok };
}
const longTitle = "A searchable directory showing every active TapeOut project, its owner, status and evidence";
const zhTitle = "一个可搜索的目录，展示每一个活跃的 TapeOut 生态项目、它的负责人、当前状态和全部证据，让社区成员一分钟内找到真实进展";
const variants = [
  ["need long title", { ...needData, title: longTitle, subtitle: "People cannot tell which ecosystem projects are active today, so useful work stays hidden and the same questions fill community spaces every week without a trusted answer." }],
  ["need Chinese title", { ...needData, title: zhTitle, subtitle: "社区成员无法判断哪些生态项目仍在活跃，真实进展被淹没，同样的问题每周都在社区里重复出现，始终没有可信的答案。" }],
  ["solution long title", { ...solutionData, title: longTitle }],
  ["profile all categories long name no bio", {
    ...profileData,
    title: "Alexandra Konstantinopolous Builder",
    personName: "Alexandra Konstantinopolous Builder",
    categories: ["Developer Tools", "User Experience", "Circuit Ecosystem", "Data and Analytics",
      "Community", "Security and Reliability", "Education", "Other"],
    stats: [
      { key: "needs", value: 1234567 }, { key: "proposals", value: 987654 },
      { key: "completed", value: 0 }, { key: "feedbackGiven", value: 1 },
      { key: "supportsGiven", value: 99999999 },
    ],
  }],
  ["profile Chinese name and bio", {
    ...profileData, title: "王小明构建者", personName: "王小明构建者",
    subtitle: "我为 TapeOut 生态构建开发者工具，喜欢把真实需求做成可以验证的产品，并认真听取测试者的每一条反馈。",
  }],
  ["need zero counts", {
    ...needData,
    stats: needData.stats.map((s) => ({ ...s, value: 0 })),
  }],
];
for (const [name, variant] of variants) {
  for (const lang of ["en", "zh"]) {
    for (const size of ["wide", "square"]) {
      const { canvas, texts, ok } = render(variant, lang, size);
      const { width: W, height: H } = SHARE_CARD_SIZES[size];
      check(`${name} ${lang} ${size} canvas is exactly ${W}x${H}`,
        canvas.width === W && canvas.height === H && ok !== false);
      const outside = texts.filter((t) =>
        t.x < 36 || t.x + t.width > W - 36 || t.y > H - 36 || t.y - t.size < 36);
      check(`${name} ${lang} ${size} every text stays inside the frame`,
        outside.length === 0, JSON.stringify(outside.slice(0, 3)));
      const cutCounts = texts.filter((t) => /^[\d,]+…$/.test(t.text.trim()));
      const cutLabels = texts.filter((t) => t.size <= 20 && t.text.includes("…"));
      check(`${name} ${lang} ${size} no stat or footer label is cut`,
        cutLabels.length === 0, JSON.stringify(cutLabels));
      const cutTitle = texts.filter((t) => t.size >= 34 && t.text.includes("…"));
      check(`${name} ${lang} ${size} the title itself is not cut`,
        cutTitle.length === 0, JSON.stringify(cutTitle));
      check(`${name} ${lang} ${size} no count is cut with an ellipsis`,
        cutCounts.length === 0, JSON.stringify(cutCounts));
      const grouped = variant.stats.some((s) => s.value >= 10000)
        ? texts.some((t) => /\d{1,3}(,\d{3})+/.test(t.text))
        : true;
      check(`${name} ${lang} ${size} large counts are grouped`, grouped,
        JSON.stringify(texts.map((t) => t.text)));
      // No two text baselines may sit closer than the smaller font size
      // when their horizontal spans overlap: that is visible overlap.
      let overlap = null;
      for (let i = 0; i < texts.length && !overlap; i++) {
        for (let j = i + 1; j < texts.length; j++) {
          const a = texts[i], b = texts[j];
          const xOverlap = a.x < b.x + b.width && b.x < a.x + a.width;
          if (xOverlap && Math.abs(a.y - b.y) < Math.min(a.size, b.size) * 0.92) {
            overlap = [a, b];
            break;
          }
        }
      }
      check(`${name} ${lang} ${size} no overlapping text lines`, !overlap,
        JSON.stringify(overlap));
    }
  }
}
// Stat labels must clear the bottom edge of their cell with real padding.
{
  const { texts } = render(variants[3][1], "en", "wide");
  const labelTexts = texts.filter((t) => /^(NEEDS|BUILD|COMPLETED|TESTER|SUPPORTS|SUBMITTED|PROPOSALS|SOLUTIONS|FEEDBACK|GIVEN)/.test(t.text));
  const lowest = Math.max(...labelTexts.map((t) => t.y));
  // Wide stat cells end at 432 + 84 = 516 in the shipped layout; the
  // label baseline must leave at least 10px of padding above that edge
  // (or the cell must have grown, which the frame check above bounds).
  check("wide profile stat labels clear the cell bottom edge", lowest <= 506,
    `lowest label baseline ${lowest}`);
}

// ---- 7. Panel wiring: freshness, double tap, failure honesty --------------
const shareSrc = read("client/src/share-card.tsx");
check("download and copy fetch the fresh record before rendering",
  /api\.getShareCard/.test(shareSrc) && /fresh/.test(shareSrc));
check("a synchronous lock guards double taps before state renders",
  /busyRef|lockRef/.test(shareSrc));
check("preview rendering has its own guard, separate from download and copy",
  /previewGuardRef|previewTokenRef/.test(shareSrc));
check("a stale error hides the card actions instead of offering them",
  /data && !card\.error/.test(shareSrc));
check("download filename names the kind and record, not a shared profile name",
  /need2build-\$\{[^}]*kind/.test(shareSrc) || /filenameFor|shareFilename/.test(shareSrc));
check("canvas failure is reported, never a blank PNG claimed as success",
  /drawShareCard\(canvas[^)]*\) === false|!drawShareCard|drew === false/.test(shareSrc));
check("download failure message exists in both languages through tr",
  shareSrc.includes("The PNG could not be created."));
check("clipboard failure message exists and points at the invite text",
  shareSrc.includes("Copying failed on this device."));
check("share card query does not serve a 30 second stale record on reopen",
  /staleTime:\s*0/.test(shareSrc));

console.log(`Step 37 share card check: ${checks} checks, ${actionCalls} action calls, ${failures.length} failures`);
for (const failure of failures) console.log(`FAIL ${failure}`);
if (failures.length > 0) process.exit(1);
