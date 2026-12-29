// Step 50 launch rehearsal dry run, without publishing anything.
//
// Script-first, counts only. Static checks pin the launch checklist order
// in Documentation and the English and Chinese invite texts (independent,
// not official, marked link place, no wallet). Sandbox checks run the
// signed-out visitor journey through the real handlers in an isolated
// in-memory database from the shipped migrations: Home counts, Explore
// list, need detail and timeline, public profile, and the share card
// payload for the sandbox NEED-0001, while every visitor write is refused.
// It never opens the live app.db, seeds no live activity and enables no
// sharing. Build first so server/dist/actions.js matches source.
// Run: bun scripts/step50-launch-rehearsal-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

const app = read("client/src/App.tsx");
const zh = read("client/src/zh.ts");
const share = read("client/src/share-card.tsx");

// ---- Launch checklist order in Documentation ------------------------------
const gates = [
  "1. Owner enables public sharing",
  "2. Visitor retest: home, NEED-0001 and profile",
  "3. Launch announcement by Rohan himself",
  "4. Invite first builders and testers",
  "5. Watch the moderation daily brief",
  "6. Export the first backup",
];
const positions = gates.map((g) => app.indexOf(g));
check("launch checklist six gates present", positions.every((p) => p >= 0), positions.join(","));
check("launch checklist gates in order", positions.every((p, i) => i === 0 || p > positions[i - 1]));
check("checklist says sharing is owner step first",
  app.includes("until it is done, outsiders cannot open the platform, NEED-0001 or a profile"));
check("checklist visitor retest stays NOT VERIFIED until done outside",
  app.includes("Say NOT VERIFIED until this has actually been done from outside after sharing is enabled."));

// ---- Invite texts, both languages -----------------------------------------
check("EN invite marked link place", app.includes("[PASTE THE REAL PUBLIC LINK HERE]"));
check("EN invite independent not official", app.includes("independent community project, not official TapeOut"));
check("EN invite no wallet payments rewards", app.includes("No wallet, payments or rewards"));
check("EN invite support is interest only", app.includes("Support shows interest only and never guarantees development"));
check("ZH invite marked link place", app.includes("[在此粘贴真实公开链接]"));
check("ZH invite independent not official", app.includes("独立社区项目，并非 TapeOut 官方项目"));
check("ZH invite no wallet payments rewards", app.includes("不需要钱包，没有付款或奖励承诺"));
const inviteZh = app.slice(app.indexOf("const LAUNCH_INVITE_ZH"), app.indexOf("function DocsView"));
check("ZH invite canonical builder term", inviteZh.includes("构建者创建解决方案") && !inviteZh.includes("建设者"));
check("ZH invite support is interest only", app.includes("支持只表示感兴趣，并不保证一定开发"));
check("share card warns sharing may still be off", share.includes("Public sharing may still be off"));
check("documentation step 50 present", app.includes("Step 50 launch rehearsal"));
check("documentation step 50 translated", loadZh(root).map.get("Step 50 launch rehearsal") === "第 50 步启动彩排");

// ---- Signed-out visitor journey in the sandbox ----------------------------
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
const author = ctx(peer("rehearsal-author", "Rehearsal Author"));
async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function expectError(name, promise) {
  try {
    await promise;
    check(name, false, "expected an error");
  } catch {
    check(name, true);
  }
}

await call(author, "updateProfile", { displayName: "Rehearsal Author", bio: "Dry run only." });
const need = await call(author, "submitNeed", {
  title: "Launch rehearsal discovery problem for visitors",
  description: "A first visitor cannot tell which ecosystem projects are active today, so useful work stays hidden and the same questions repeat in community spaces.",
  whyItMatters: "A trusted first record lets visitors judge the platform by real work instead of promises.",
  whoExperiences: "First visitors, builders and testers",
  successDefinition: "A signed-out visitor can open the record, read its history and reach the author profile without an account.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
});
check("sandbox first need is NEED-0001", need.id === 1, `id=${need.id}`);

const home = await call(anon, "getHome");
check("visitor home counts 1,0,0,0",
  home.counts.totalNeeds === 1 && home.counts.building === 0 &&
  home.counts.testing === 0 && home.counts.completed === 0,
  JSON.stringify(home.counts));
check("visitor home recent carries the need", home.recent.length === 1 && home.recent[0].id === 1);
check("visitor home is not owner", home.isOwner === false);

const board = await call(anon, "listNeeds", {});
const boardItems = board.needs ?? board.items ?? [];
check("visitor explore lists the need", boardItems.some((n) => n.id === 1), JSON.stringify(Object.keys(board)));

const detail = await call(anon, "getNeed", { id: 1 });
const detailNeed = detail.need ?? detail;
check("visitor detail reads the need", detailNeed.id === 1 && detailNeed.title.includes("Launch rehearsal"));
const timeline = await call(anon, "getNeedTimeline", { id: 1 });
const events = timeline.events ?? timeline.items ?? [];
check("visitor timeline has the creation event", events.length >= 1, `events=${events.length}`);

const authorPublicId = detailNeed.authorPublicId ?? detail.authorPublicId ?? "";
check("detail carries author public id", typeof authorPublicId === "string" && authorPublicId.length > 0);
if (authorPublicId) {
  const profile = await call(anon, "getPublicProfile", { publicId: authorPublicId });
  const profileBody = profile.profile ?? profile;
  check("visitor public profile reads", (profileBody.displayName ?? "").includes("Rehearsal Author"));
}

const card = await call(anon, "getShareCard", { kind: "need", id: 1, publicId: "" });
check("share card code NEED-0001", card.code === "NEED-0001", card.code);
check("share card fragment", card.fragment === "#need/NEED-0001", card.fragment);
const stats = Object.fromEntries((card.stats ?? []).map((s) => [s.key, s.value]));
check("share card honest zero counts",
  stats.supporters === 0 && stats.proposals === 0 && stats.testerFeedback === 0 && stats.followers === 0,
  JSON.stringify(stats));

await expectError("visitor submit refused", call(anon, "submitNeed", {
  title: "Visitor write attempt title here",
  description: "A signed-out visitor tries to write a record that must be refused with a sign-in reason shown.",
  whyItMatters: "Writes must belong to an account.",
  whoExperiences: "Visitors",
  successDefinition: "The write is refused.",
  category: "Other",
  referenceUrl: "",
}));
await expectError("visitor support refused", call(anon, "toggleSupport", { needId: 1 }));
await expectError("visitor comment refused", call(anon, "addComment", { needId: 1, content: "Visitor comment attempt." }));
await expectError("visitor follow refused", call(anon, "setFollow", { needId: 1, following: true }));
const unread = await call(anon, "getUnreadNotificationCount");
check("visitor unread signed-out zero", unread.unreadCount === 0 && unread.signedIn === false);

console.log(`step50 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
if (failures.length) process.exit(1);
