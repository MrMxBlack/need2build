// Member external-link display safety (Step 59).
//
// Every member-supplied link renders through MemberLink in App.tsx, which
// shows the real host before anyone taps and warns on the spellings that
// borrow trust: a brand name parked in a subdomain or lookalike domain, a
// known site name used as a subdomain of somewhere else, a shortener that
// hides the destination, punycode lookalike characters, a bare numeric
// address, an unencrypted http address, credentials or an unusual port in
// the address, and a long chain of subdomains. Nothing here ever claims a
// link is verified or safe: the analysis is spelling only, the destination
// itself is never fetched, and an honest link simply shows its host with
// no warning. Pure and dependency-free so the Step 59 sandbox corpus can
// import and count it directly.

export type LinkWarningKind =
  | "brand_lookalike"
  | "brand_lookalike_need2build"
  | "subdomain_trick"
  | "shortener"
  | "punycode"
  | "ip_literal"
  | "http"
  | "credentials"
  | "port"
  | "deep_subdomain";

export interface LinkWarning {
  kind: LinkWarningKind;
  /** Real site or host the warning names. Wording lives in App.tsx so
      the translation parity check extracts every warning sentence. */
  site: string;
}

export interface MemberLinkInfo {
  /** Exact host the browser will open, punycode spelling included. */
  host: string;
  /** Registrable site approximation: the part that owns the address. */
  site: string;
  warnings: LinkWarning[];
}

// Suffixes under which the registrable site is three labels, not two:
// country second levels and shared hosting suffixes where each tenant
// subdomain is a different owner.
const THREE_LABEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "com.au", "net.au", "org.au", "co.jp",
  "com.br", "com.cn", "com.tw", "co.kr", "com.sg", "com.hk", "co.in",
  "com.mx", "co.nz", "com.tr", "com.pl", "co.za", "com.ar", "com.co",
  "github.io", "gitlab.io", "vercel.app", "pages.dev", "netlify.app",
  "web.app", "firebaseapp.com", "herokuapp.com", "onrender.com",
  "railway.app", "fly.dev", "deno.dev", "workers.dev", "r2.dev",
  "notion.site", "framer.website", "surge.sh", "glitch.me", "repl.co",
  "replit.app", "streamlit.app", "hf.space", "gradio.live",
]);

const SHORTENERS = new Set([
  "bit.ly", "t.co", "tinyurl.com", "rb.gy", "cutt.ly", "is.gd", "v.gd",
  "shorturl.at", "s.id", "rebrand.ly", "bl.ink", "ow.ly", "buff.ly",
  "lnkd.in", "goo.gl", "tiny.cc", "short.io", "clck.ru", "qr.ae",
  "trib.al", "dlvr.it", "ift.tt", "mtr.cool", "shrtco.de", "x.co",
]);

// Well-known sites whose name parked as a subdomain of another site is a
// classic borrow-trust spelling (github.com.somewhere-else.example).
const KNOWN_SITES = [
  "github.com", "gitlab.com", "google.com", "youtube.com", "x.com",
  "twitter.com", "telegram.org", "discord.com", "binance.com", "okx.com",
  "wikipedia.org", "microsoft.com", "apple.com", "amazon.com",
];

function registrableSite(host: string): string {
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join(".");
  if (THREE_LABEL_SUFFIXES.has(lastTwo)) return labels.slice(-3).join(".");
  return lastTwo;
}

export function analyzeMemberLink(rawUrl: string): MemberLinkInfo {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { host: rawUrl, site: rawUrl, warnings: [] };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const labels = host.split(".").filter(Boolean);
  const isIpHost = host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const site = isIpHost ? host : registrableSite(host);
  const warnings: LinkWarning[] = [];
  const add = (kind: LinkWarningKind) => warnings.push({ kind, site });

  const isIp = isIpHost;
  if (isIp) {
    add("ip_literal");
  } else {
    // Brand borrowing: TapeOut or NEED2BUILD anywhere in the host while
    // the registrable site is somewhere else. An honest community page
    // on a shared host still gets the plain truth, never a block.
    const squashed = host.replace(/[^a-z0-9]/g, "");
    if (site !== "tapeout.net" && squashed.includes("tapeout")) {
      add("brand_lookalike");
    } else if (squashed.includes("need2build")) {
      add("brand_lookalike_need2build");
    }
    // Known site parked as a subdomain of a different site.
    for (const known of KNOWN_SITES) {
      if (host !== known && host.startsWith(`${known}.`) && site !== known) {
        add("subdomain_trick");
        break;
      }
    }
    if (SHORTENERS.has(site) || SHORTENERS.has(host)) {
      add("shortener");
    }
    if (labels.some((label) => label.startsWith("xn--"))) {
      add("punycode");
    }
    if (labels.length >= 5) {
      add("deep_subdomain");
    }
  }
  if (url.protocol === "http:") {
    add("http");
  }
  if (url.username || url.password) {
    add("credentials");
  }
  if (url.port) {
    add("port");
  }
  return { host, site, warnings };
}
