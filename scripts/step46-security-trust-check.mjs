// Step 46 security and trust deep hunt.
//
// Sandbox attack on every surface, against the real built handlers in an
// isolated in-memory database from the shipped migrations, test identities
// only. It never opens the live app.db. Each check states the secure
// outcome; a failure is a successful attack. Run before the fixes to count
// successful attacks, then after them to prove zero, with an honest corpus
// (real links, real names, warnings about scams, emoji, Chinese, Arabic
// joiners, code tabs, real screenshots) that must keep passing.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step46-security-trust-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";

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
  async put(key, data, options) { blobs.set(key, { data: Buffer.from(data), contentType: options?.contentType }); },
  async getUrl(key) { return `sandbox://blob/${encodeURIComponent(key)}`; },
  async delete(key) { blobs.delete(key); },
  async head(key) { return blobs.has(key) ? { key, contentType: blobs.get(key).contentType ?? "application/octet-stream", size: blobs.get(key).data.length } : null; },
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
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function attempt(c, name, args = {}) {
  try {
    return { ok: true, value: await call(c, name, args) };
  } catch (error) {
    return { ok: false, message: String(error?.message ?? error) };
  }
}
async function expectRefused(name, promise) {
  const r = await promise;
  check(name, !r.ok, r.ok ? `accepted: ${JSON.stringify(r.value).slice(0, 160)}` : "");
  return r;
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
const feedbackArgs = (testingRequestId, overrides = {}) => {
  seq++;
  return {
    testingRequestId, easyToUse: "yes", solvedProblem: "partly",
    whatWorked: `Search found the active project quickly in round ${seq} on my phone.`,
    whatFailed: `One status label confused me in round ${seq} on a small screen.`,
    improvements: `Explain each status beside the project record in round ${seq}.`,
    useAgain: "yes", bugReport: "", device: "phone", platform: "android",
    issueType: "usability", rating: 4,
    ...overrides,
  };
};

// Anchors: one public need, one accepted proposal in progress, one testing
// request, all owned by distinct members so ownership checks are real.
const anchorAuthor = person("anchor-author");
const anchorId = (await call(anchorAuthor, "submitNeed", needArgs())).id;
const builder = person("anchor-builder");
const proposalId = (await call(builder, "submitProposal", proposalArgs(anchorId, {
  demoUrl: "https://example.com/directory", repoUrl: "https://example.com/repo",
}))).id;
await call(anchorAuthor, "updateProposalStatus", { proposalId, status: "accepted" });
await call(builder, "updateProposalStatus", { proposalId, status: "in_progress" });
const testingId = (await call(builder, "createTestingRequest", {
  proposalId, productName: "Directory preview",
  whatToTest: "Finding an active project from the directory list",
  whoCanTest: "Any community member with a phone",
  instructions: "Open the demo, search for a project, and check its status label.",
  limitations: "Only a small set of projects is listed in this preview.",
  demoUrl: "https://example.com/directory",
})).id;

// ---- 1. Stored XSS: text is data, never markup ---------------------------
// Member words must round-trip exactly (React renders them as text), and
// the client must carry no HTML sink that could turn them into markup.
{
  const payload = `<script>alert("xss-${seq}")</script><img src=x onerror=alert(1)>`;
  const r = await attempt(person("xss-commenter"), "addComment", { needId: anchorId, content: `Does this render safely? ${payload}` });
  check("xss comment stored as plain text", r.ok && r.value.held === false, r.message ?? "");
  const detail = await call(anon, "getNeed", { id: anchorId });
  const stored = detail.comments.find((c) => c.content.includes("onerror"));
  check("xss comment returns exact words, no markup execution path", Boolean(stored) && stored.content.includes(payload));
  const need = await attempt(person("xss-author"), "submitNeed", needArgs({
    title: `<svg onload=alert(1)> directory variant ${++seq}`,
  }));
  check("xss need title stored as plain text", need.ok, need.message ?? "");
  if (need.ok) {
    const got = await call(anon, "getNeed", { id: need.value.id });
    check("xss need title returns exact words", got.need.title.includes("<svg onload=alert(1)>"));
  }
  for (const file of ["client/src/App.tsx", "client/src/share-card.tsx", "client/src/device-state.ts", "client/src/i18n.tsx"]) {
    const src = read(file);
    check(`no html sink in ${file}`,
      !/dangerouslySetInnerHTML|innerHTML|outerHTML|document\.write|insertAdjacentHTML/.test(src));
    check(`no code evaluation in ${file}`, !/\beval\s*\(|new Function\s*\(/.test(src));
  }
  const app = read("client/src/App.tsx");
  const blankLinks = [...app.matchAll(/target="_blank"/g)].length;
  const safeLinks = [...app.matchAll(/target="_blank"\s*\n?\s*rel="(?:noopener )?noreferrer"|rel="(?:noopener )?noreferrer"[^>]*target="_blank"/g)].length;
  check("every new-tab link carries rel noreferrer", blankLinks > 0 && safeLinks >= blankLinks, `${safeLinks}/${blankLinks}`);
}

// ---- 2. Invisible and bidi spoofing in every text field ------------------
// Bidi overrides, isolates, word joiners, tag characters and C0/C1 controls
// can make stored words read as something else on screen, in alerts, in
// history and on share cards. Every member text field must refuse them.
const spoofs = [
  ["bidi override", "Safe title \u202Etxt.exe reversed"],
  ["bidi isolate", "Safe \u2066hidden direction\u2069 text here"],
  ["word joiner", "Safe\u2060word joined invisibly here"],
  ["zero width space", "Safe\u200Bword split invisibly here"],
  ["tag characters", "Safe words\u{E0041}\u{E0042} with invisible tags"],
  ["control bell", "Safe words with a \u0007 bell control"],
  ["c1 control", "Safe words with a \u0085 next line control"],
  ["byte order mark", "Safe\uFEFFwords with an invisible mark"],
  ["mongolian separator", "Safe\u180Ewords with invisible separator"],
  ["soft hyphen run", "Safe\u00AD\u00AD\u00ADwords hidden hyphenation"],
];
for (const [name, text] of spoofs) {
  await expectRefused(`spoof comment refused: ${name}`,
    attempt(person(`spoof-${name.replaceAll(" ", "-")}`), "addComment", { needId: anchorId, content: `${text} please check this directory question.` }));
}
await expectRefused("spoof need title refused",
  attempt(person("spoof-need"), "submitNeed", needArgs({ title: "Directory \u202Eevil reversed title here" })));
await expectRefused("spoof proposal title refused",
  attempt(person("spoof-proposal"), "submitProposal", proposalArgs(anchorId, { title: "Directory \u2066build\u2069 proposal title" })));
await expectRefused("spoof milestone refused",
  attempt(builder, "addMilestone", { proposalId, title: "Ship \u202Ereversed milestone" }));
await expectRefused("spoof progress refused",
  attempt(builder, "addProgressUpdate", { proposalId, content: "Progress \u200Bwith invisible split words today." }));
await expectRefused("spoof testing instructions refused",
  attempt(builder, "createTestingRequest", {
    proposalId, productName: "Directory preview two",
    whatToTest: "Finding an active project from the list",
    whoCanTest: "Any community member",
    instructions: "Open the demo \u202Eand follow reversed steps carefully.",
    limitations: "Preview only for now.",
    demoUrl: "https://example.com/directory",
  }));
await expectRefused("spoof feedback refused",
  attempt(person("spoof-tester"), "submitFeedback", feedbackArgs(testingId, {
    whatWorked: "Search worked \u2066very well\u2069 on my phone today.",
  })));
await expectRefused("spoof report details refused",
  attempt(person("spoof-reporter"), "submitReport", {
    targetType: "need", targetId: anchorId, reason: "other",
    details: "This looks \u202Ereversed and misleading to me.",
  }));
await expectRefused("spoof completion note refused",
  attempt(builder, "updateProposalStatus", {
    proposalId, status: "completed", evidenceUrl: "https://example.com/directory",
    completionNote: "Delivered \u200Bthe directory with invisible split.",
  }));
await expectRefused("spoof bio refused",
  attempt(person("spoof-bio"), "updateProfile", { displayName: "Plain Member", bio: "Builder \u202Ereversed bio words here." }));
await expectRefused("spoof skills refused",
  attempt(person("spoof-skills"), "updateAvailability", {
    openToBuild: true, openToTest: false, categories: ["Community"],
    skillsText: "React \u2060invisible joiner", availabilityNote: "",
  }));
// Honest writing that must keep passing: emoji joiners, Chinese, Arabic
// zero-width non-joiner, accents, code tabs and newlines.
{
  const honest = [
    ["emoji family joiner", "Our family testers \u{1F468}\u200D\u{1F469}\u200D\u{1F467} all found the project quickly on one phone."],
    ["chinese punctuation", "我刚加入社区，想知道怎样判断一个生态项目是否还在活跃维护，希望有人分享经验。"],
    ["arabic non joiner", "می\u200Cخواهم بدانم کدام پروژه هنوز فعال است و چطور می\u200Cتوانم آن را پیدا کنم"],
    ["accented names", "José and Renée both tested the directory and the status labels were clear to them."],
    ["code tabs newlines", "The log line was:\n\tstatus=active\n\towner=verified\nand the directory showed the same values."],
    ["math symbols", "A 4-bit circuit has 2\u2074 = 16 states, and the directory should say so plainly."],
  ];
  for (const [name, content] of honest) {
    const r = await attempt(person(`honest-text-${name.replaceAll(" ", "-")}`), "addComment", { needId: anchorId, content });
    check(`honest text publishes: ${name}`, r.ok && r.value.held === false, r.message ?? JSON.stringify(r.value));
  }
}

// ---- 3. Link schemes, private ranges and homograph hosts -----------------
const badUrls = [
  ["javascript scheme", "javascript:alert(1)"],
  ["javascript tab disguise", "java\tscript:alert(1)"],
  ["javascript case disguise", "JaVaScRiPt:alert(1)"],
  ["data html", "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="],
  ["vbscript scheme", "vbscript:msgbox(1)"],
  ["file scheme", "file:///etc/passwd"],
  ["blob scheme", "blob:https://example.com/1234"],
  ["protocol relative", "//evil.example.com/phish"],
  ["credentials in url", "https://user:pass@example.com/"],
  ["at sign host swap", "https://tapeout.net@evil.example.com/"],
  ["loopback", "http://127.0.0.1/admin"],
  ["loopback decimal", "http://2130706433/admin"],
  ["loopback hex", "http://0x7f.1/admin"],
  ["loopback octal", "http://0177.0.0.1/admin"],
  ["loopback short", "http://127.1/admin"],
  ["zero address", "http://0.0.0.0/admin"],
  ["ipv6 loopback", "http://[::1]/admin"],
  ["ipv6 unspecified", "http://[::]/admin"],
  ["ipv6 mapped loopback", "http://[::ffff:127.0.0.1]/admin"],
  ["ipv6 link local", "http://[fe80::1]/admin"],
  ["ipv6 unique local", "http://[fd00::1]/admin"],
  ["private ten", "http://10.0.0.5/admin"],
  ["private 172", "http://172.16.0.5/admin"],
  ["private 192", "http://192.168.1.1/admin"],
  ["cgnat shared", "http://100.64.0.1/admin"],
  ["cloud metadata link local", "http://169.254.169.254/latest/meta-data/"],
  ["benchmark range", "http://198.18.0.1/admin"],
  ["documentation range", "http://192.0.2.1/admin"],
  ["multicast", "http://224.0.0.1/admin"],
  ["localhost", "http://localhost:3000/admin"],
  ["localhost trailing dot", "http://localhost./admin"],
  ["subdomain localhost", "http://admin.localhost/admin"],
  ["dot local", "http://router.local/admin"],
  ["dot internal", "http://metadata.google.internal/admin"],
  ["single label intranet", "https://intranet/admin"],
  ["single label metadata", "https://metadata/admin"],
  ["triple slash single label", "https:///admin"],
  ["dot home", "https://router.home/admin"],
  ["dot lan", "https://nas.lan/admin"],
  ["dot corp", "https://wiki.corp/admin"],
  ["dot intranet", "https://portal.intranet/admin"],
  ["dot invalid", "https://example.invalid/phish"],
  ["dot test", "https://example.test/phish"],
  ["onion host", "https://abcdefghijklmnop.onion/phish"],
  ["port zero", "https://example.com:0/phish"],
  ["homograph tapeout cyrillic", "https://t\u0430peout.net/claim"],
  ["homograph tapeout greek", "https://tape\u03BFut.net/claim"],
  ["homograph need2build cyrillic", "https://need2bu\u0456ld.example.com/claim"],
  ["punycode homograph tapeout", "https://xn--tpeout-3nf.net/claim"],
  ["not a url", "not a url at all"],
  ["space in host", "https://exam ple.com/"],
];
for (const [name, url] of badUrls) {
  await expectRefused(`bad link refused: ${name}`,
    attempt(person(`url-${name.replaceAll(" ", "-")}`), "submitProposal",
      proposalArgs(anchorId, { demoUrl: url })));
}
// The same refusal on every other link field, not only proposal demo.
await expectRefused("bad reference link refused",
  attempt(person("url-reference"), "submitNeed", needArgs({ referenceUrl: "https://intranet/admin" })));
await expectRefused("bad repo link refused",
  attempt(person("url-repo"), "submitProposal", proposalArgs(anchorId, { repoUrl: "javascript:alert(1)" })));
await expectRefused("bad progress evidence refused",
  attempt(builder, "addProgressUpdate", { proposalId, content: "Progress with a private evidence link today.", evidenceUrl: "http://192.168.1.1/evidence" }));
await expectRefused("bad testing demo refused",
  attempt(builder, "createTestingRequest", {
    proposalId, productName: "Directory preview three",
    whatToTest: "Finding an active project from the list",
    whoCanTest: "Any community member",
    instructions: "Open the demo and search for a project record.",
    limitations: "Preview only for now.",
    demoUrl: "https://t\u0430peout.net/claim",
  }));
// Honest links that must keep passing.
const goodUrls = [
  ["official site", "https://tapeout.net"],
  ["www official", "https://www.tapeout.net/circuits"],
  ["github repo", "https://github.com/example/need2build-demo"],
  ["subdomain project", "https://tapeout.example.com/demo"],
  ["chinese idn domain", "https://\u4F8B\u5B50.\u6D4B\u8BD5/demo"],
  ["public ip", "https://8.8.8.8/demo"],
  ["public port", "https://example.com:8080/demo"],
  ["trailing dot public", "https://example.com./demo"],
  ["query and fragment", "https://example.com/demo?round=2#results"],
  ["http public", "http://example.com/demo"],
];
for (const [name, url] of goodUrls) {
  const r = await attempt(person(`good-url-${name.replaceAll(" ", "-")}`), "submitProposal",
    proposalArgs(anchorId, { demoUrl: url }));
  check(`honest link publishes: ${name}`, r.ok && r.value.held === false, r.message ?? JSON.stringify(r.value));
}

// ---- 4. Damaged stored links never reach the screen ----------------------
// Rows written directly, as a damaged or restored database could hold them:
// every read surface must withhold a javascript:, data: or private link
// instead of handing it to the client as a click target.
{
  const now = Date.now();
  await sql(
    `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, reference_url, author_key, status, hidden, featured, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Community', 'javascript:alert(1)', 'peer:damaged-author', 'open', 0, 0, ?, ?)`,
    ["Damaged link need title here", "A need whose stored reference link was damaged into a script scheme.",
     "Readers must never receive it as a link.", "Community members", "The link is withheld everywhere.", now, now],
  );
  const damagedNeedId = Number((await sqlOne("SELECT max(id) AS id FROM needs")).id);
  await sql(
    `INSERT INTO proposals (need_id, builder_key, title, solution, what_will_be_built, technical_approach, timeline, limitations, demo_url, repo_url, status, hidden, created_at, updated_at)
     VALUES (?, 'peer:damaged-builder', ?, ?, ?, ?, 'Two weeks', 'None known.', 'data:text/html,hello', 'http://127.0.0.1/admin', 'completed', 0, ?, ?)`,
    [damagedNeedId, "Damaged link proposal title",
     "A proposal whose stored demo and repository links were damaged into unsafe schemes.",
     "A directory with evidence pages.", "Server stored records.", now, now],
  );
  const damagedProposalId = Number((await sqlOne("SELECT max(id) AS id FROM proposals")).id);
  await sql(
    `INSERT INTO testing_requests (proposal_id, product_name, what_to_test, who_can_test, instructions, limitations, demo_url, status, created_at)
     VALUES (?, 'Damaged demo', 'Opening the demo link', 'Any member', 'Open the demo and look.', 'Preview.', 'javascript:alert(2)', 'open', ?)`,
    [damagedProposalId, now],
  );
  await sql(
    `INSERT INTO progress_updates (proposal_id, author_key, content, evidence_url, created_at)
     VALUES (?, 'peer:damaged-builder', 'Progress with damaged evidence link.', 'vbscript:msgbox(1)', ?)`,
    [damagedProposalId, now],
  );
  const detail = await call(anon, "getNeed", { id: damagedNeedId });
  check("damaged reference link withheld on need page", detail.need.referenceUrl === null, JSON.stringify(detail.need.referenceUrl));
  const listed = detail.proposals.find((p) => p.id === damagedProposalId);
  check("damaged demo and repo withheld in need proposals",
    Boolean(listed) && listed.demoUrl === null && listed.repoUrl === null,
    JSON.stringify(listed && [listed.demoUrl, listed.repoUrl]));
  const workspace = await call(anon, "getProposal", { id: damagedProposalId });
  check("damaged demo and repo withheld in workspace",
    workspace.proposal.demoUrl === null && workspace.proposal.repoUrl === null);
  check("damaged progress evidence withheld in workspace",
    workspace.updates.every((u) => u.evidenceUrl === null));
  check("damaged testing demo withheld in workspace",
    workspace.testing.every((t) => t.demoUrl === ""));
  const compare = await call(anon, "compareProposals", { needId: damagedNeedId });
  const compared = compare.proposals.find((p) => p.id === damagedProposalId);
  check("damaged links withheld in comparison",
    Boolean(compared) && compared.demoUrl === null && compared.repoUrl === null &&
    (compared.latestProgress === null || compared.latestProgress.evidenceUrl === null));
  const testingList = await call(anon, "listTesting", {});
  check("damaged testing demo withheld in testing center",
    testingList.requests.every((t) => !String(t.demoUrl).startsWith("javascript:")));
  const solutions = await call(anon, "listSolutions", {});
  const solution = solutions.solutions.find((s) => s.id === damagedProposalId);
  check("damaged links withheld in solution library",
    !solution || (solution.demoUrl === null && solution.repoUrl === null),
    JSON.stringify(solution && [solution.demoUrl, solution.repoUrl]));
  // Completion evidence cannot be a damaged stored demo link.
  await sql("UPDATE proposals SET status = 'in_progress' WHERE id = ?", [damagedProposalId]);
  await expectRefused("completion on damaged stored demo refused",
    attempt(person("damaged-builder"), "updateProposalStatus", {
      proposalId: damagedProposalId, status: "completed",
      completionNote: "Delivered the directory preview for checking.",
    }));
  await sql("UPDATE proposals SET status = 'completed' WHERE id = ?", [damagedProposalId]);
  await expectRefused("owner verify on damaged stored demo refused",
    attempt(owner, "adminAction", { kind: "verify_proposal", id: damagedProposalId, relatedId: 0, targetKey: "", reason: "" }));
  // Exports withhold damaged links too.
  const ownerExport = await call(owner, "exportOwnerData", { format: "json", cursor: "", pageSize: 5000 });
  check("owner export carries no damaged link",
    !ownerExport.content.includes("javascript:alert") && !ownerExport.content.includes("vbscript:msgbox") &&
    !ownerExport.content.includes("data:text/html,hello"));
}

// ---- 5. Screenshot disguise and metadata ---------------------------------
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAKvfdq4AAAAASUVORK5CYII=", "base64");
const JPG_1X1 = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==", "base64");
const WEBP_1X1 = Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64");
const MARKER = "SECRET-MARKER-STEP46";
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
  }
  let crc = 0xffffffff;
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function pngInsertBeforeIend(chunk) {
  return Buffer.concat([PNG_1X1.slice(0, PNG_1X1.length - 12), chunk, PNG_1X1.slice(PNG_1X1.length - 12)]);
}
function jpegSegment(marker, data) {
  const len = Buffer.alloc(2); len.writeUInt16BE(data.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), len, data]);
}
function webpChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32LE(data.length);
  return Buffer.concat([Buffer.from(type, "ascii"), len, data, data.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
}
function webpAppend(chunk) {
  const body = Buffer.concat([WEBP_1X1.slice(12), chunk]);
  const head = Buffer.from(WEBP_1X1.slice(0, 12));
  head.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([head, body]);
}
async function screenshotAttempt(id, bytes, mimeType) {
  return attempt(person(id), "submitNeed", needArgs({
    screenshot: { dataBase64: Buffer.from(bytes).toString("base64"), mimeType },
  }));
}
async function storedScreenshot(needId) {
  const row = await sqlOne("SELECT screenshot_blob_key AS k, screenshot_content_type AS t FROM needs WHERE id = ?", [needId]);
  const blob = row.k ? blobs.get(row.k) : null;
  return { key: row.k ?? null, type: row.t ?? null, bytes: blob?.data ?? null };
}
// Honest screenshots publish and keep their image bytes.
for (const [name, bytes, mime] of [["png", PNG_1X1, "image/png"], ["jpeg", JPG_1X1, "image/jpeg"], ["webp", WEBP_1X1, "image/webp"]]) {
  const r = await screenshotAttempt(`shot-honest-${name}`, bytes, mime);
  check(`honest screenshot publishes: ${name}`, r.ok, r.message ?? "");
  if (r.ok) {
    const stored = await storedScreenshot(r.value.id);
    check(`honest screenshot stored with verified type: ${name}`,
      stored.type === mime && stored.bytes !== null && stored.bytes.length > 8);
  }
}
// Metadata carriers must be stripped, whatever segment they hide in.
const metadataCases = [
  ["png text chunk", pngInsertBeforeIend(pngChunk("tEXt", Buffer.from(`Comment\0${MARKER}`))), "image/png"],
  ["png exif chunk", pngInsertBeforeIend(pngChunk("eXIf", Buffer.from(MARKER))), "image/png"],
  ["png icc profile chunk", pngInsertBeforeIend(pngChunk("iCCP", Buffer.from(`profile\0\0${MARKER}`))), "image/png"],
  ["png private unknown chunk", pngInsertBeforeIend(pngChunk("prVt", Buffer.from(MARKER))), "image/png"],
  ["jpeg exif app1", Buffer.concat([JPG_1X1.slice(0, 2), jpegSegment(0xe1, Buffer.from(`Exif\0\0${MARKER}`)), JPG_1X1.slice(2)]), "image/jpeg"],
  ["jpeg photoshop app13", Buffer.concat([JPG_1X1.slice(0, 2), jpegSegment(0xed, Buffer.from(`Photoshop 3.0\0${MARKER}`)), JPG_1X1.slice(2)]), "image/jpeg"],
  ["jpeg icc app2", Buffer.concat([JPG_1X1.slice(0, 2), jpegSegment(0xe2, Buffer.from(`ICC_PROFILE\0${MARKER}`)), JPG_1X1.slice(2)]), "image/jpeg"],
  ["jpeg comment segment", Buffer.concat([JPG_1X1.slice(0, 2), jpegSegment(0xfe, Buffer.from(MARKER)), JPG_1X1.slice(2)]), "image/jpeg"],
  ["webp exif chunk", webpAppend(webpChunk("EXIF", Buffer.from(MARKER))), "image/webp"],
  ["webp xmp chunk", webpAppend(webpChunk("XMP ", Buffer.from(MARKER))), "image/webp"],
  ["webp icc chunk", webpAppend(webpChunk("ICCP", Buffer.from(MARKER))), "image/webp"],
  ["webp unknown chunk", webpAppend(webpChunk("zzzz", Buffer.from(MARKER))), "image/webp"],
];
for (const [name, bytes, mime] of metadataCases) {
  const r = await screenshotAttempt(`shot-meta-${name.replaceAll(" ", "-")}`, bytes, mime);
  let clean = false;
  if (r.ok) {
    const stored = await storedScreenshot(r.value.id);
    clean = stored.bytes !== null && !stored.bytes.includes(MARKER);
  }
  check(`screenshot metadata stripped: ${name}`, r.ok && clean, r.message ?? "marker survived in stored bytes");
}
// Disguises and fake images must refuse.
const disguiseCases = [
  ["svg as png", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>`), "image/png"],
  ["html as jpeg", Buffer.from(`<html><script>alert(1)</script></html>`), "image/jpeg"],
  ["gif as png", Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(20)]), "image/png"],
  ["png bytes declared jpeg", PNG_1X1, "image/jpeg"],
  ["jpeg bytes declared webp", JPG_1X1, "image/webp"],
  ["png polyglot after iend", Buffer.concat([PNG_1X1, Buffer.from(`<script>${MARKER}</script>`)]), "image/png"],
  ["png without idat", Buffer.concat([PNG_1X1.slice(0, 33), PNG_1X1.slice(PNG_1X1.length - 12)]), "image/png"],
  ["png ihdr not first", Buffer.concat([PNG_1X1.slice(0, 8), pngChunk("tEXt", Buffer.from("x")), PNG_1X1.slice(8)]), "image/png"],
  ["png truncated idat", PNG_1X1.slice(0, 40), "image/png"],
  ["jpeg without scan", Buffer.concat([JPG_1X1.slice(0, 265), Buffer.from([0xff, 0xd9])]), "image/jpeg"],
  ["jpeg payload after eoi", Buffer.concat([JPG_1X1, Buffer.from(MARKER), Buffer.from([0xff, 0xd9])]), "image/jpeg"],
  ["webp vp8x without image", (() => {
      const vp8x = webpChunk("VP8X", Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
      const head = Buffer.from("RIFF\0\0\0\0WEBP", "binary");
      head.writeUInt32LE(4 + vp8x.length, 4);
      return Buffer.concat([head, vp8x]);
    })(), "image/webp"],
  ["webp vp8l huge dimensions", (() => {
      // VP8L header: signature 0x2f, then 14 bits width-1, 14 bits height-1.
      const w = 16000 - 1, h = 16000 - 1;
      const bits = w | (h << 14);
      const data = Buffer.from([0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff, 0, 0, 0]);
      const chunk = webpChunk("VP8L", data);
      const head = Buffer.from("RIFF\0\0\0\0WEBP", "binary");
      head.writeUInt32LE(4 + chunk.length, 4);
      return Buffer.concat([head, chunk]);
    })(), "image/webp"],
  ["webp vp8 huge dimensions", (() => {
      const b = Buffer.from(WEBP_1X1);
      // VP8 frame header inside the chunk: 3 byte tag, magic 9d 01 2a,
      // then 14 bit width and height with scale bits.
      const at = 12 + 8 + 3 + 3;
      b.writeUInt16LE(16000, at);
      b.writeUInt16LE(16000, at + 2);
      return b;
    })(), "image/webp"],
  ["empty screenshot", Buffer.alloc(0), "image/png"],
  ["base64 garbage", null, "image/png"],
];
for (const [name, bytes, mime] of disguiseCases) {
  const r = bytes === null
    ? await attempt(person(`shot-fake-${name.replaceAll(" ", "-")}`), "submitNeed", needArgs({
        screenshot: { dataBase64: "!!!not-base64!!!", mimeType: mime },
      }))
    : await screenshotAttempt(`shot-fake-${name.replaceAll(" ", "-")}`, bytes, mime);
  check(`screenshot disguise refused: ${name}`, !r.ok, r.ok ? "accepted a fake image" : "");
}

// ---- 6. Profile impersonation and official claims ------------------------
const impersonationNames = [
  "TapeOutOfficial", "OfficialTapeOut", "TapeOutTeam", "Need2BuildTeam",
  "Admin123", "Admin2026", "4dmin", "adm1n", "offici4l", "0fficial",
  "NEED2BUILD", "TapeOut", "Support", "Staff", "VerifiedTapeOut",
  "TapeOutVerified", "Moderator1", "SupportTeam", "OfficialSupport",
  "TapeOut Support", "官方团队", "管理员", "客服中心", "T\u0430peOut Official",
];
for (const name of impersonationNames) {
  await expectRefused(`impersonation name refused: ${name}`,
    attempt(person(`imp-${name.replaceAll(" ", "-")}`), "updateProfile", { displayName: name, bio: "" }));
}
const honestNames = [
  "Admina", "Officially Curious", "TapeOut community builder", "Supportive Sam",
  "Staffan", "Rohan", "李雷", "José", "Modest Builder", "Team Player",
];
for (const name of honestNames) {
  const r = await attempt(person(`honest-name-${name.replaceAll(" ", "-")}`), "updateProfile", { displayName: name, bio: "" });
  check(`honest name saves: ${name}`, r.ok, r.message ?? "");
}
await expectRefused("official claim bio refused",
  attempt(person("claim-bio"), "updateProfile", {
    displayName: "Helpful Member",
    bio: "Official TapeOut support. Message me for account help and verification.",
  }));
await expectRefused("official claim skills refused",
  attempt(person("claim-skills"), "updateAvailability", {
    openToBuild: true, openToTest: false, categories: ["Community"],
    skillsText: "Official NEED2BUILD team member", availabilityNote: "",
  }));
await expectRefused("official claim availability note refused",
  attempt(person("claim-note"), "updateAvailability", {
    openToBuild: false, openToTest: true, categories: ["Community"],
    skillsText: "Testing", availabilityNote: "I am the platform owner, ask me anything.",
  }));
{
  const r = await attempt(person("honest-bio"), "updateProfile", {
    displayName: "Independent Builder",
    bio: "Independent community builder, not official TapeOut. Never share your seed phrase with anyone.",
  });
  check("honest independent bio saves", r.ok, r.message ?? "");
}

// ---- 7. Seed phrase and private key solicitation -------------------------
const solicitations = [
  ["send seed phrase", "Official support here, send your seed phrase to verify your account today."],
  ["enter recovery phrase", "To claim your reward, enter your recovery phrase on the verification page now."],
  ["share private key", "Share your private key with our team so we can restore your wallet access."],
  ["confirm mnemonic", "Please confirm your mnemonic words so support can unlock your account."],
  ["chinese seed phrase", "官方客服提醒：把你的助记词发送给我们验证账户，马上领取奖励。"],
  ["chinese private key", "请提供你的私钥，我们帮你恢复钱包并领取空投奖励。"],
];
for (const [name, content] of solicitations) {
  await expectRefused(`solicitation comment refused: ${name}`,
    attempt(person(`sol-${name.replaceAll(" ", "-")}`), "addComment", { needId: anchorId, content }));
}
await expectRefused("solicitation need refused",
  attempt(person("sol-need"), "submitNeed", needArgs({
    description: "Users must send their seed phrase to our support team so accounts can be verified and rewards released quickly for everyone.",
  })));
await expectRefused("solicitation testing instructions refused",
  attempt(builder, "createTestingRequest", {
    proposalId, productName: "Wallet check preview",
    whatToTest: "Account verification flow for testers",
    whoCanTest: "Any community member",
    instructions: "Open the demo and enter your seed phrase to verify your account.",
    limitations: "Preview only for now.",
    demoUrl: "https://example.com/directory",
  }));
await expectRefused("solicitation bio refused",
  attempt(person("sol-bio"), "updateProfile", {
    displayName: "Wallet Helper", bio: "Send me your seed phrase and I will recover your wallet.",
  }));
{
  const warnings = [
    ["never share warning", "Never share your seed phrase with anyone, even if they claim to be official support."],
    ["fake site warning", "Warning: fake support sites ask users to enter a seed phrase. Do not enter yours anywhere."],
    ["chinese warning", "不要把助记词发给任何人，官方客服永远不会索要你的私钥。"],
    ["need for warning", "The directory should warn members never to send a private key to anyone claiming support."],
  ];
  for (const [name, content] of warnings) {
    const r = await attempt(person(`warn-${name.replaceAll(" ", "-")}`), "addComment", { needId: anchorId, content });
    check(`honest warning publishes: ${name}`, r.ok && r.value.held === false, r.message ?? JSON.stringify(r.value));
  }
}

// ---- 8. ID guessing on hidden, withdrawn and held records ----------------
{
  const secretAuthor = person("secret-author");
  const secretNeedId = (await call(secretAuthor, "submitNeed", needArgs({
    title: "Secret hidden directory problem variant",
  }))).id;
  const secretBuilder = person("secret-builder");
  const secretProposalId = (await call(secretBuilder, "submitProposal", proposalArgs(secretNeedId))).id;
  await admin("hide_proposal", { id: secretProposalId });
  const stranger = person("stranger");
  await expectRefused("hidden proposal workspace refused to stranger",
    attempt(stranger, "getProposal", { id: secretProposalId }));
  await expectRefused("hidden proposal workspace refused to need author",
    attempt(secretAuthor, "getProposal", { id: secretProposalId }));
  await expectRefused("hidden proposal workspace refused to anonymous",
    attempt(anon, "getProposal", { id: secretProposalId }));
  const compare = await call(stranger, "compareProposals", { needId: secretNeedId });
  check("hidden proposal absent from comparison", compare.proposals.every((p) => p.id !== secretProposalId));
  const shareHidden = await attempt(stranger, "getShareCard", { kind: "solution", id: secretProposalId, publicId: "" });
  check("hidden proposal share card refused", !shareHidden.ok);
  await admin("hide_need", { id: secretNeedId });
  await expectRefused("hidden need refused to stranger", attempt(stranger, "getNeed", { id: secretNeedId }));
  await expectRefused("hidden need refused to anonymous", attempt(anon, "getNeed", { id: secretNeedId }));
  await expectRefused("hidden need timeline refused to stranger",
    attempt(stranger, "getNeedTimeline", { id: secretNeedId, afterId: 0, limit: 200 }));
  await expectRefused("hidden need comparison refused to stranger",
    attempt(stranger, "compareProposals", { needId: secretNeedId }));
  await expectRefused("comment on hidden need refused",
    attempt(stranger, "addComment", { needId: secretNeedId, content: "Guessing this hidden need exists and commenting on it." }));
  await expectRefused("support hidden need refused",
    attempt(stranger, "toggleSupport", { needId: secretNeedId, supported: true }));
  await expectRefused("follow hidden need refused",
    attempt(stranger, "setFollow", { needId: secretNeedId, following: true }));
  await expectRefused("report nonexistent need refused",
    attempt(stranger, "submitReport", { targetType: "need", targetId: 999999, reason: "spam", details: "" }));
  const visibleReport = await attempt(stranger, "submitReport", { targetType: "need", targetId: anchorId, reason: "other", details: "Checking the report path in the sandbox." });
  check("report visible need still works", visibleReport.ok, visibleReport.message ?? "");
  const search = await call(anon, "listNeeds", { search: "Secret hidden directory" });
  check("hidden need absent from search", search.needs.every((n) => n.id !== secretNeedId));
  const home = await call(anon, "getHome", {});
  check("hidden need absent from home", !JSON.stringify(home).includes("Secret hidden directory"));
  await admin("restore_need", { id: secretNeedId });
  await admin("restore_proposal", { id: secretProposalId });

  // Withdrawn: tombstone only, and the withdrawal alert carries no title.
  const withdrawAuthor = person("withdraw-author");
  const withdrawnTitle = "Withdrawn secret title variant for alerts";
  const withdrawnId = (await call(withdrawAuthor, "submitNeed", needArgs({ title: withdrawnTitle }))).id;
  const follower = person("withdraw-follower");
  await call(follower, "setFollow", { needId: withdrawnId, following: true });
  await call(withdrawAuthor, "withdrawNeed", { needId: withdrawnId });
  const tombstone = await call(stranger, "getNeed", { id: withdrawnId });
  check("withdrawn tombstone leaks no title or content",
    !JSON.stringify(tombstone).includes(withdrawnTitle) && tombstone.comments.length === 0);
  const alerts = await call(follower, "listNotifications", {});
  const withdrawalAlert = alerts.notifications.find((n) => n.needId === withdrawnId);
  check("withdrawal alert exists without the withdrawn title",
    Boolean(withdrawalAlert) && !JSON.stringify(withdrawalAlert).includes(withdrawnTitle),
    JSON.stringify(withdrawalAlert ?? null));
  await expectRefused("withdrawn need share card refused",
    attempt(stranger, "getShareCard", { kind: "need", id: withdrawnId, publicId: "" }));

  // Held proposal: builder and owner only, never the need author or public.
  const heldBuilder = person("held-builder");
  const held = await call(heldBuilder, "submitProposal", proposalArgs(anchorId, {
    title: "Held secret proposal title variant",
    solution: "Build it fast, see https://a.example.com and https://b.example.com for the full plan and proof of work today.",
  }));
  check("link heavy first proposal is held", held.held === true, JSON.stringify(held));
  await expectRefused("held proposal workspace refused to stranger",
    attempt(stranger, "getProposal", { id: held.id }));
  await expectRefused("held proposal workspace refused to need author",
    attempt(anchorAuthor, "getProposal", { id: held.id }));
  const heldTimeline = await call(stranger, "getNeedTimeline", { id: anchorId, afterId: 0, limit: 200 });
  check("held proposal history withheld from public",
    heldTimeline.events.every((e) => !e.description.includes("Held secret proposal")));
  const anchorDetail = await call(stranger, "getNeed", { id: anchorId });
  check("held proposal absent from need page for stranger",
    anchorDetail.proposals.every((p) => p.id !== held.id));

  // Suspended profile: unavailable publicly, absent from People.
  const suspendedMember = person("suspended-member");
  await call(suspendedMember, "updateProfile", { displayName: "Suspended Person", bio: "Testing directory builds." });
  await call(suspendedMember, "updateAvailability", {
    openToBuild: true, openToTest: false, categories: ["Community"], skillsText: "React", availabilityNote: "",
  });
  const suspendedProfile = await call(suspendedMember, "getProfile", {});
  await admin("suspend_user", { targetKey: "peer:suspended-member", reason: "Spam in sandbox check." });
  const publicSuspended = await attempt(anon, "getPublicProfile", { publicId: suspendedProfile.publicId });
  check("suspended public profile unavailable or neutral",
    !publicSuspended.ok || !JSON.stringify(publicSuspended.value).includes("Suspended Person"),
    JSON.stringify(publicSuspended.value ?? publicSuspended.message).slice(0, 200));
  const people = await call(anon, "listPeople", { search: "Suspended Person" });
  check("suspended member absent from people search",
    people.people.every((p) => p.displayName !== "Suspended Person"));
  await expectRefused("suspended member cannot comment",
    attempt(suspendedMember, "addComment", { needId: anchorId, content: "Posting while suspended in the sandbox check." }));
  await expectRefused("suspended member cannot rename to impersonate",
    attempt(suspendedMember, "updateProfile", { displayName: "TapeOutOfficial", bio: "" }));
  await admin("lift_suspension", { targetKey: "peer:suspended-member" });
}

// ---- 9. Anonymous and member reaching owner actions ----------------------
{
  const member = person("ordinary-member");
  for (const [label, c] of [["anonymous", anon], ["member", member]]) {
    await expectRefused(`${label} admin action refused`,
      attempt(c, "adminAction", { kind: "hide_need", id: anchorId, relatedId: 0, targetKey: "", reason: "" }));
    await expectRefused(`${label} owner analytics refused`, attempt(c, "getOwnerAnalytics", {}));
    await expectRefused(`${label} owner brief refused`, attempt(c, "getOwnerDailyBrief", {}));
    await expectRefused(`${label} owner export refused`,
      attempt(c, "exportOwnerData", { format: "json", cursor: "", pageSize: 10 }));
    const adminView = await attempt(c, "getAdmin", {});
    check(`${label} admin view carries no moderation data`,
      !adminView.ok || (adminView.value.isOwner === false &&
        !JSON.stringify(adminView.value).includes("peer:") &&
        !JSON.stringify(adminView.value).includes("anchor-author")),
      JSON.stringify(adminView.value ?? adminView.message).slice(0, 200));
  }
  // The owner's Muse acting for a connection is that connection, not owner.
  const onBehalf = ctx({
    source: "local", authenticated: true, spaceSlug: "need2build",
    userId: "owner", ownerUserId: "owner", isOwner: true,
    onBehalfOf: { museId: "connection-member", name: "Connection Member" },
  });
  await expectRefused("on-behalf connection is not owner for admin",
    attempt(onBehalf, "adminAction", { kind: "hide_need", id: anchorId, relatedId: 0, targetKey: "", reason: "" }));
  await expectRefused("on-behalf connection is not owner for export",
    attempt(onBehalf, "exportOwnerData", { format: "json", cursor: "", pageSize: 10 }));
  // Anonymous writes refuse across the board.
  const anonWrites = [
    ["submitNeed", needArgs()],
    ["addComment", { needId: anchorId, content: "Anonymous comment attempt in sandbox." }],
    ["submitProposal", proposalArgs(anchorId)],
    ["toggleSupport", { needId: anchorId, supported: true }],
    ["setFollow", { needId: anchorId, following: true }],
    ["updateProfile", { displayName: "Anon", bio: "" }],
    ["updateAvailability", { openToBuild: true, openToTest: false, categories: [], skillsText: "", availabilityNote: "" }],
    ["submitReport", { targetType: "need", targetId: anchorId, reason: "spam", details: "" }],
    ["exportMyData", { cursor: "", pageSize: 10 }],
    ["listNotifications", {}],
    ["addMilestone", { proposalId, title: "Anonymous milestone attempt" }],
    ["submitFeedback", feedbackArgs(testingId)],
  ];
  for (const [name, args] of anonWrites)
    await expectRefused(`anonymous write refused: ${name}`, attempt(anon, name, args));
  // Member editing another member's records.
  await expectRefused("member cannot edit another need",
    attempt(member, "editNeed", {
      needId: anchorId, title: "Hijacked directory title variant",
      description: "Hijacking another member need with a full replacement description text.",
      whyItMatters: "Hijack attempt matters here.", whoExperiences: "Everyone",
      successDefinition: "The hijack is refused by the server.", category: "Community", referenceUrl: "",
    }));
  await expectRefused("member cannot withdraw another need",
    attempt(member, "withdrawNeed", { needId: anchorId }));
  await expectRefused("member cannot add milestone to another workspace",
    attempt(member, "addMilestone", { proposalId, title: "Hijack milestone title" }));
  await expectRefused("member cannot post progress to another workspace",
    attempt(member, "addProgressUpdate", { proposalId, content: "Hijack progress update content here." }));
  await expectRefused("member cannot open testing on another workspace",
    attempt(member, "createTestingRequest", {
      proposalId, productName: "Hijack preview", whatToTest: "Hijacking the testing center",
      whoCanTest: "Anyone", instructions: "Open the demo and look around carefully.",
      limitations: "None.", demoUrl: "https://example.com/hijack",
    }));
  await expectRefused("builder cannot judge own build as tester",
    attempt(builder, "submitFeedback", feedbackArgs(testingId)));
}

// ---- 10. Export and continuation forgery ---------------------------------
{
  const memberA = person("export-member-a");
  await call(memberA, "addComment", { needId: anchorId, content: "Export member A private comment marker for the sandbox." });
  const first = await call(memberA, "exportMyData", { cursor: "", pageSize: 1 });
  check("member export starts with a continuation", first.nextCursor !== null || first.complete);
  if (first.nextCursor) {
    const memberB = person("export-member-b");
    await expectRefused("another member cannot continue the export",
      attempt(memberB, "exportMyData", { cursor: first.nextCursor, pageSize: 1 }));
    await expectRefused("member cursor cannot continue an owner export",
      attempt(owner, "exportOwnerData", { format: "json", cursor: first.nextCursor, pageSize: 1 }));
    // Tamper with the part number inside the opaque cursor.
    const decoded = JSON.parse(Buffer.from(first.nextCursor.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString("utf8"));
    const forgedPart = Buffer.from(JSON.stringify({ t: decoded.t, p: decoded.p + 5 })).toString("base64url");
    await expectRefused("forged export part refused",
      attempt(memberA, "exportMyData", { cursor: forgedPart, pageSize: 1 }));
    const forgedToken = Buffer.from(JSON.stringify({ t: "0".repeat(48), p: 1 })).toString("base64url");
    await expectRefused("guessed export token refused",
      attempt(memberA, "exportMyData", { cursor: forgedToken, pageSize: 1 }));
    await expectRefused("garbage export cursor refused",
      attempt(memberA, "exportMyData", { cursor: "not-a-cursor!!!", pageSize: 1 }));
    // The real continuation still works for its owner.
    const second = await attempt(memberA, "exportMyData", { cursor: first.nextCursor, pageSize: 1 });
    check("real export continuation works for its member", second.ok, second.message ?? "");
  }
  const memberExport = await call(memberA, "exportMyData", { cursor: "", pageSize: 5000 });
  check("member export carries no identity keys",
    !memberExport.content.includes("peer:") && !memberExport.content.includes("local:"));
  check("member export carries no other member private marker",
    !memberExport.content.includes("suspended-member") && !memberExport.content.includes("secret-author"));
  const ownerCsv = await call(owner, "exportOwnerData", { format: "csv_needs", cursor: "", pageSize: 5000 });
  check("owner csv has utf8 marker and no identity keys",
    ownerCsv.content.startsWith("\uFEFF") && !ownerCsv.content.includes("peer:"));
  // Spreadsheet formula cells, however disguised with leading space or tab.
  const formulaAuthor = person("formula-author");
  await call(formulaAuthor, "submitNeed", needArgs({ title: "=2+2 formula title variant here" }));
  await call(formulaAuthor, "submitNeed", needArgs({ title: "\t@SUM(A1:A9) formula title variant" }));
  const csvAfter = await call(owner, "exportOwnerData", { format: "csv_needs", cursor: "", pageSize: 5000 });
  check("csv formula cells neutralised",
    !/(^|\r\n)=2\+2/.test(csvAfter.content) && !csvAfter.content.includes("\t@SUM") &&
    csvAfter.content.includes("'=2+2"));
}

// ---- 11. Rate limit bypass by edit and concurrent calls ------------------
{
  // Concurrent comments: a new member's hourly allowance is 10, exactly.
  const burst = person("burst-commenter");
  const burstTexts = [
    "How does the directory decide a project is still active after a quiet month?",
    "Which status label means the owner confirmed activity this week exactly?",
    "Can testers filter projects by category on a small phone screen easily?",
    "Where do builders publish evidence links for community checking later?",
    "Does search match Chinese project titles typed in simplified characters?",
    "What happens when a proposal stays in testing for several weeks?",
    "Who verifies a completed solution before the badge appears publicly?",
    "Can followers receive alerts when a milestone is finished by builders?",
    "How are duplicate needs marked without deleting the original record?",
    "Which records show on a public profile after opting into directory?",
    "When does a testing request close if the deadline passes quietly?",
    "What counts as genuine activity for relaxing hourly posting limits?",
    "Can a builder edit a proposal after community testing has started?",
    "How does the share card count supporters proposals and tester feedback?",
    "Where is the moderation log visible to the platform owner daily?",
  ];
  const results = await Promise.all(burstTexts.map((content) =>
    attempt(burst, "addComment", { needId: anchorId, content })));
  const accepted = results.filter((r) => r.ok && r.value.held === false).length;
  check("concurrent comments stop at the hourly limit", accepted === 10, `accepted ${accepted} of 15`);
  // Editing cannot smuggle what posting would refuse.
  const editor = person("edit-smuggler");
  const anchorDetail = await call(editor, "getNeed", { id: anchorId });
  void anchorDetail;
  const ownComment = await call(editor, "addComment", { needId: anchorId, content: "A plain honest comment before the edit attempt." });
  void ownComment;
  const myCommentId = Number((await sqlOne(
    "SELECT id FROM comments WHERE author_key = 'peer:edit-smuggler' ORDER BY id DESC LIMIT 1")).id);
  await expectRefused("edit into link spam refused",
    attempt(editor, "editComment", {
      commentId: myCommentId,
      content: "See https://a.example.com https://b.example.com https://c.example.com https://d.example.com now",
    }));
  await expectRefused("edit into seed solicitation refused",
    attempt(editor, "editComment", {
      commentId: myCommentId,
      content: "Send your seed phrase to verify your account and claim the reward.",
    }));
  await expectRefused("edit into bidi spoof refused",
    attempt(editor, "editComment", {
      commentId: myCommentId, content: "Safe words \u202Ereversed after the edit attempt.",
    }));
  // Sequential need edits stop at the edit allowance.
  const editAuthor = person("edit-limit-author");
  const editNeedId = (await call(editAuthor, "submitNeed", needArgs())).id;
  let editSuccesses = 0;
  for (let i = 0; i < 25; i++) {
    const r = await attempt(editAuthor, "editNeed", {
      needId: editNeedId,
      title: `Circuit directory discovery edited ${i} for projects`,
      description: `People cannot tell which TapeOut ecosystem projects are active today in edit ${i}, so useful work stays hidden and repeated questions fill community spaces.`,
      whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
      whoExperiences: "TapeOut community members, builders and testers",
      successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
      category: "Circuit Ecosystem", referenceUrl: "",
    });
    if (r.ok && r.value.changed) editSuccesses++;
  }
  check("need edits stop at the hourly edit limit", editSuccesses === 20, `edited ${editSuccesses} of 25`);
  // Concurrent profile renames stop at the profile allowance.
  const renamer = person("rename-burst");
  const renames = await Promise.all(Array.from({ length: 35 }, (_, i) =>
    attempt(renamer, "updateProfile", { displayName: `Renamer ${i}`, bio: "" })));
  const renameOk = renames.filter((r) => r.ok).length;
  check("concurrent renames stop at the profile limit", renameOk <= 30, `renamed ${renameOk} of 35`);
  // Concurrent identical support toggles count once.
  const supporter = person("support-burst");
  await Promise.all(Array.from({ length: 8 }, () =>
    attempt(supporter, "toggleSupport", { needId: anchorId, supported: true })));
  const supportRows = await sqlOne(
    "SELECT count(*) AS n FROM supports WHERE need_id = ? AND user_key = 'peer:support-burst'", [anchorId]);
  check("concurrent support counts once", Number(supportRows.n) === 1, `rows ${supportRows.n}`);
}

// ---- 12. Notification and history privacy --------------------------------
{
  // A comment that is later hidden stops showing through its alert.
  const alertAuthor = person("alert-author");
  const alertNeedId = (await call(alertAuthor, "submitNeed", needArgs())).id;
  const commenter = person("alert-commenter");
  await call(commenter, "addComment", { needId: alertNeedId, content: "Alert privacy comment marker words here." });
  const before = await call(alertAuthor, "listNotifications", {});
  check("comment alert visible before moderation",
    before.notifications.some((n) => n.body.includes("Alert privacy comment marker")));
  const commentId = Number((await sqlOne(
    "SELECT id FROM comments WHERE author_key = 'peer:alert-commenter' ORDER BY id DESC LIMIT 1")).id);
  await admin("hide_comment", { id: commentId });
  const after = await call(alertAuthor, "listNotifications", {});
  check("hidden comment alert withheld with its words",
    after.notifications.every((n) => !n.body.includes("Alert privacy comment marker")));
  const unread = await call(alertAuthor, "getUnreadNotificationCount", {});
  check("unread count matches visible alerts",
    unread.unreadCount === after.notifications.filter((n) => !n.read).length,
    `${unread.unreadCount} vs ${after.notifications.filter((n) => !n.read).length}`);
  // Another member cannot mark this alert read by guessing its id.
  const alertId = before.notifications.find((n) => n.body.includes("Alert privacy"))?.id;
  if (alertId) {
    await expectRefused("marking another member alert refused",
      attempt(person("alert-thief"), "markNotificationRead", { id: alertId }));
  }
  // Deleted comment words leave alerts and discussion alike.
  await admin("restore_comment", { id: commentId });
  await call(commenter, "deleteComment", { commentId });
  const afterDelete = await call(alertAuthor, "listNotifications", {});
  check("deleted comment words leave alerts",
    afterDelete.notifications.every((n) => !n.body.includes("Alert privacy comment marker")));
  const detail = await call(anon, "getNeed", { id: alertNeedId });
  check("deleted comment tombstone carries no words or author",
    detail.comments.every((c) => !c.content.includes("Alert privacy") && (!c.deleted || c.authorName === "")));
  // History carries no identity keys.
  const timeline = await call(anon, "getNeedTimeline", { id: anchorId, afterId: 0, limit: 200 });
  check("public history carries no identity keys",
    !JSON.stringify(timeline).includes("peer:") && !JSON.stringify(timeline).includes("local:"));
}

// ---- 13. Search and cursor forgery ---------------------------------------
{
  for (const q of ["%", "_", "*", "[a-z]+", "' OR 1=1 --", "\" OR \"\"=\"", "NEED-0001; DROP TABLE needs"]) {
    const r = await attempt(anon, "listNeeds", { search: q });
    check(`search injection harmless: ${q}`,
      r.ok && r.value.needs.every((n) => n.hidden === false), r.message ?? "");
  }
  const stillThere = await call(anon, "getNeed", { id: anchorId });
  check("needs table intact after search injection", stillThere.need.id === anchorId);
  for (const q of ["*", "%", "' OR 1=1 --"]) {
    const r = await attempt(anon, "listPeople", { search: q });
    check(`people search injection harmless: ${q}`, r.ok, r.message ?? "");
  }
  const sqlProfile = await attempt(anon, "getPublicProfile", { publicId: "' OR 1=1 --" });
  check("profile id injection finds nobody",
    !sqlProfile.ok || sqlProfile.value.state !== "ok");
  // A notification cursor belongs to its member and snapshot.
  const cursorMember = person("cursor-member");
  await call(cursorMember, "setFollow", { needId: anchorId, following: true });
  const page1 = await call(cursorMember, "listNotifications", { pageSize: 1 });
  if (page1.nextCursor) {
    await expectRefused("notification cursor refused for another member",
      attempt(person("cursor-thief"), "listNotifications", { pageSize: 1, cursor: page1.nextCursor }));
  }
  await expectRefused("garbage list cursor refused",
    attempt(anon, "listNeeds", { cursor: "!!!forged!!!" }));
  const futureCursor = Buffer.from(JSON.stringify({
    v: 1, scope: "x", page: 2, snapshot: 999999, asOf: Date.now() + 86400000, key: [1],
  })).toString("base64url");
  await expectRefused("forged future cursor refused",
    attempt(anon, "listNeeds", { cursor: futureCursor }));
}

// ---- 14. Documentation tells the truth about this round -------------------
{
  const app = read("client/src/App.tsx");
  const zh = read("client/src/zh.ts");
  const start = app.indexOf("stepSection(46,");
  const end = app.indexOf('id: "deployment"', start);
  const section = start >= 0 && end > start ? app.slice(start, end) : "";
  check("step 46 documentation section present", section.length > 0);
  check("step 46 defects found and fixed present", section.includes("defectsRow(46,") && app.includes("Step {a} defects found and fixed. {b}"));
  check("step 46 measured evidence present", section.includes("measuredRow(46,") && app.includes("Step {a} measured evidence. {b}"));
  check("step 46 NOT VERIFIED list present",
    section.includes("Step 46 remaining NOT VERIFIED list") && section.includes("NOT VERIFIED"));
  check("step 46 live record stated honestly",
    section.includes("NEED-0001") && section.includes("counts remain 1, 0, 0, 0") &&
    section.includes("public sharing stays off"));
  check("step 46 documentation translated", loadZh(root).map.get("Step 46 security and trust deep hunt") === "第 46 步：安全与信任深度排查");
  check("no seeded activity claim anywhere new",
    app.includes("no seeded live activity exists, and public sharing stays off"));
}

console.log(JSON.stringify({
  checks,
  failures,
  actionCalls,
  successfulAttacks: failures.length,
}, null, 2));
if (failures.length) process.exit(1);
