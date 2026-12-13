// herdr-link: lets agents on machines you enable open URLs in this computer's
// browser and copy files in and out of the shared folders here.
// Agents run `herdr-link` on the machine; it queues a request in ~/.herdr-link,
// this mod long-polls that queue over Herdr's own connection, acts here, and
// writes the answer back. Enabled machines are toggled in the strip (saved in
// localStorage); the shared folders are set in <app home>/herdr-link.json.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, hc, home, appHome, readTextFile, machines, terminals, notify, theme, checking, window, openOverlay, closeOverlay, nextCommand } from "herdr";

const LABEL = "herdr-link.forward";
const MAX_ANSWER = 16000;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;

// Waits up to 20 s for requests, claims them (queue -> work) and prints one JSON per line.
// Exit 3: the machine has no herdr-link, so the mod checks it again only after a minute.
export const POLL = `d="$HOME/.herdr-link"; [ -d "$d/queue" ] || exit 3
mkdir -p "$d/work" "$d/done"
i=0; while [ $i -lt 100 ]; do
  set -- "$d"/queue/*.json; [ -e "$1" ] && break
  sleep 0.2; i=$((i+1))
done
for f in "$d"/queue/*.json; do
  [ -e "$f" ] || continue; w="$d/work/\${f##*/}"
  mv "$f" "$w" && cat "$w" && echo
done`;

export const ANSWER = `d="$HOME/.herdr-link"; printf '%s' "$1" > "$d/done/.$2.tmp" && mv "$d/done/.$2.tmp" "$d/done/$2.json"; rm -f "$d/work/$2.json"`;

const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);
const isWindows = () => window()?.platform === "windows";

function enabled() {
  try { return new Set(JSON.parse(localStorage.getItem("machines") ?? "[]")); } catch { return new Set(); }
}

// Shared folders by name: "shares" in <app home>/herdr-link.json ({"downloads": "D:\\dl"}),
// else ~/herdr-share as "share" and ~/Downloads as "downloads".
async function shareRoots() {
  const sep = isWindows() ? "\\" : "/";
  try {
    const { shares, share } = JSON.parse(await readTextFile(`${appHome()}${sep}herdr-link.json`) ?? "{}");
    const picked = shares ?? (share ? { share } : null); // "share": the older single-folder setting
    if (picked && typeof picked === "object") {
      return Object.fromEntries(Object.entries(picked)
        .filter(([k, v]) => /^[\w.-]+$/.test(k) && typeof v === "string" && v)
        .map(([k, v]) => [k, v.replace(/[\\/]+$/, "")]));
    }
  } catch { /* missing or invalid: use the defaults */ }
  return { share: `${home()}${sep}herdr-share`, downloads: `${home()}${sep}Downloads` };
}

// "app" is Herdr App's own folder, so agents can edit its config. Writes there stay off
// herdr-link.json (it would widen the shares), and writes to mods/ (code that runs here)
// wait for the person at this computer to confirm each one.
const APP_WRITABLE = ["keys.json", "settings.json", "programs.json", "AGENTS.local.md", "layouts", "mods"];
const appParts = (rel) => String(rel ?? "").split(/[\\/]+/).filter(Boolean);
export const appWriteRefused = (rel) => appParts(rel)[0] === "app" && !APP_WRITABLE.includes(appParts(rel)[1]);
export const needsApproval = (rel) => appParts(rel)[0] === "app" && appParts(rel)[1] === "mods";

// Request id -> resolve(approved). The confirm dialog runs "herdr-link.allow-<id>",
// which reaches this mod's nextCommand(); no answer in 2 minutes means no.
const pending = new Map();

// "app/mods/wt-new/main.js" -> "wt-new"
export function modName(rel) { return String(rel).split(/[\\/]/)[2] || "?"; }

// The reason comes from the agent, so it is labeled as its claim and kept short.
export function confirmText(machine, req) {
  const why = String(req.why ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const file = String(req.path).split(/[\\/]/).slice(3).join("/");
  return [
    `Agent's reason: ${why || "(none given)"}`,
    "",
    `• From: ${machine}`,
    `• Writes: ${file}`,
    "• Mods run as code on this computer. Confirm only if you asked for this.",
  ].join("\n");
}
function approve(cx, machine, req) {
  const id = String(req.id);
  const overlay = openOverlay({ mod: "confirm", kind: "dialog", width: 480, height: 300, props: {
    title: `Install the "${modName(req.path)}" mod?`,
    detail: confirmText(machine, req),
    command: { name: `herdr-link.allow-${id}` },
  } });
  return new Promise((resolve) => {
    pending.set(id, resolve);
    cx.sleep(120000).then(() => resolve(false));
  }).finally(() => { pending.delete(id); try { closeOverlay(overlay); } catch { /* already closed */ } });
}

// "downloads/a/b.txt" -> "<downloads root>\\a\\b.txt"; null for an unknown folder name
// or anything that could leave the folder.
export function sharePath(roots, rel, sep) {
  const [name, ...parts] = String(rel ?? "").split(/[\\/]+/).filter(Boolean);
  if (!Object.keys(roots).includes(name)) return null;
  if (parts.some((p) => p === "." || p === ".." || /[:*?"<>|\x00-\x1f]/.test(p))) return null;
  return [roots[name], ...parts].join(sep);
}

// Live tunnels this mod started: "machine:port" -> { address, local }.
function forwards() {
  const out = {};
  for (const t of terminals()) {
    const v = t.labels?.[LABEL];
    if (!v || t.state !== "live" || machineOf(t.address)) continue;
    const [key, local] = v.split("=");
    out[key] = { address: t.address, local: Number(local) };
  }
  return out;
}

async function sshTarget(machine) {
  const r = await hc(["machine", "ls", "--json"]);
  const m = (JSON.parse(r.stdout).machines ?? []).find((x) => x.name === machine);
  if (!m || m.via) throw new Error(`${machine} isn't reached over plain ssh, so herdr-link can't tunnel or copy`);
  return m.target;
}

// true: a server answered. false: refused (Windows takes ~2 s to refuse on loopback).
// null: still waiting after 3 s, so something accepted the connection but is slow,
// like a dev server compiling its first page.
async function answers(cx, scheme, local) {
  const req = fetch(`${scheme}://127.0.0.1:${local}/`).then(() => true, () => false);
  return Promise.race([req, cx.sleep(3000).then(() => null)]);
}

// An ssh -L tunnel to the machine's port, run as a herdr-core terminal so it outlives
// the window; reused while live. Tries the same port number here first.
async function forward(cx, machine, port, scheme) {
  const key = `${machine}:${port}`;
  if (forwards()[key]) return forwards()[key].local;
  const target = await sshTarget(machine);
  for (const local of [port, 20000 + Math.floor(Math.random() * 40000)]) {
    if (await answers(cx, scheme, local) !== false) continue; // something here already uses it
    const label = `${key}=${local}`;
    // ControlMaster=no keeps the listener in this ssh, so killing the terminal ends the tunnel.
    await hc(["run", "--bg", "--rm", "--no-parent", "--label", `${LABEL}=${label}`, "--",
      "ssh", "-N", "-o", "BatchMode=yes", "-o", "ControlMaster=no", "-o", "ControlPath=none",
      "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15",
      "-L", `127.0.0.1:${local}:localhost:${port}`, target]);
    for (let i = 0; i < 40; i++) {
      const up = await answers(cx, scheme, local);
      const live = terminals().some((t) => t.labels?.[LABEL] === label && t.state === "live" && !machineOf(t.address));
      if (up || (up === null && live)) return local;
      if (i >= 8 && !live) break; // ssh exited: the port is taken here, try another
      await cx.sleep(250);
    }
    if (forwards()[key]) return local; // tunnel up, server just slow to answer
  }
  throw new Error(`couldn't tunnel ${key}`);
}

// No shell anywhere, so & and quotes in the URL stay literal. explorer.exe exits 1 even on success.
const openUrl = (url) => {
  const p = window()?.platform;
  return exec(p === "windows" ? "explorer.exe" : p === "macos" ? "open" : "xdg-open", [url]);
};

async function handle(cx, machine, req) {
  if (req.op === "open") {
    const m = /^(https?):\/\/([^/:?#@]+|\[[^\]]+\])(?::(\d+))?(.*)$/i.exec(req.url ?? "");
    if (!m) throw new Error("herdr-link opens only http and https URLs");
    const [, scheme, host, port, rest] = m;
    let url = req.url;
    if (LOCAL_HOST.test(host)) {
      const local = await forward(cx, machine, Number(port || (scheme.toLowerCase() === "https" ? 443 : 80)), scheme);
      url = `${scheme}://localhost:${local}${rest}`;
    }
    await openUrl(url);
    return `Opened ${url}`;
  }
  const sep = isWindows() ? "\\" : "/";
  const roots = { ...(await shareRoots()), app: appHome() };
  const names = Object.keys(roots).join(", ") || "none";
  if (req.op === "ls" && !String(req.path ?? "").replace(/[\\/]/g, "")) {
    return Object.entries(roots).map(([k, v]) => `${k}\t${v}`).join("\n") || "No shared folders";
  }
  const local = sharePath(roots, req.path, sep);
  if (req.op === "put" || req.op === "get") {
    if (!local || local === roots[req.path.split(/[\\/]/)[0]]) throw new Error(`${req.path} is not a file path inside a shared folder (${names})`);
    if (req.op === "put" && appWriteRefused(req.path)) throw new Error(`app/ takes writes only to ${APP_WRITABLE.join(", ")}`);
    if (req.op === "put" && needsApproval(req.path)) {
      if (isWindows() && /[&|<>^%!]/.test(local)) throw new Error(`${req.path} has characters cmd.exe would misread`);
      if (!(await approve(cx, machine, req))) throw new Error(`${req.path} was not approved on the desktop`);
      const dir = local.slice(0, local.lastIndexOf(sep));
      await (isWindows() ? exec("cmd.exe", ["/d", "/c", "mkdir", dir]) : exec("mkdir", ["-p", "--", dir])); // a new mod's folder; fails harmlessly if it exists
    }
    const remote = `${await sshTarget(machine)}:${req.vm}`;
    const r = await exec("scp", ["-q", "-o", "BatchMode=yes", ...(req.op === "put" ? [remote, local] : [local, remote])], { timeout: 600000 });
    if (r.code !== 0) throw new Error(r.stderr.trim() || `scp exited ${r.code}`);
    return req.op === "put" ? `Copied to ${local}` : `Copied ${local} to ${req.vm}`;
  }
  if (req.op === "ls") {
    // On Windows cmd.exe parses the path, so refuse its special characters outright.
    if (!local || (isWindows() && /[&|<>^%!]/.test(local))) throw new Error(`${req.path} is not a folder path inside a shared folder (${names})`);
    // Newest first, so a long listing cut short below still shows the recent files.
    const r = isWindows() ? await exec("cmd.exe", ["/d", "/c", "dir", "/a", "/o-d", local]) : await exec("ls", ["-lat", "--", local]);
    if (r.code !== 0) throw new Error((r.stdout + r.stderr).trim() || "listing failed");
    return r.stdout.trim();
  }
  throw new Error(`unknown request ${req.op}`);
}

export default class HerdrLink extends View {
  init(_props, cx) {
    this.polling = new Set();
    if (checking()) return;
    cx.spawn(async () => {
      for (;;) {
        const m = /allow-([0-9-]+)$/.exec(await nextCommand());
        if (m) pending.get(m[1])?.(true);
      }
    });
    cx.timer.every(5000, (cx) => this.watch(cx));
    this.watch(cx);
  }

  // One long-poll loop per connected, enabled machine; a loop ends when its machine is disabled.
  watch(cx) {
    const on = enabled();
    for (const { name, layout } of machines()) {
      if (!name || layout !== "ready" || !on.has(name) || this.polling.has(name)) continue;
      this.polling.add(name);
      cx.spawn(async (cx) => {
        try {
          while (enabled().has(name)) {
            const r = await exec("sh", ["-c", POLL], { on: name, timeout: 30000 });
            if (r.code === 3) { await cx.sleep(60000); continue; }
            for (const line of r.stdout.split("\n").filter(Boolean)) await this.serve(cx, name, line);
          }
        } catch { /* unreachable or reload: watch() starts it again */ }
        this.polling.delete(name);
        cx.notify();
      });
    }
    cx.notify();
  }

  async serve(cx, machine, line) {
    let req;
    try { req = JSON.parse(line); } catch { return; }
    if (!/^[0-9-]+$/.test(String(req.id))) return;
    let res;
    if (!enabled().has(machine)) res = { ok: false, message: `herdr-link: ${machine} is not enabled` };
    else {
      try { res = { ok: true, message: await handle(cx, machine, req) }; }
      catch (e) { res = { ok: false, message: `herdr-link: ${e.message ?? e}` }; }
    }
    notify({ title: `herdr-link (${machine})`, body: res.message.split("\n")[0], level: res.ok ? "info" : "error", timeout: 4000 });
    // The answer travels as one command-line argument, so keep it well under argument limits.
    if (res.message.length > MAX_ANSWER) {
      const cut = res.message.slice(0, MAX_ANSWER);
      res.message = `${cut.slice(0, cut.lastIndexOf("\n"))}\n... cut short at ${MAX_ANSWER} characters`;
    }
    await exec("sh", ["-c", ANSWER, "sh", JSON.stringify(res), req.id], { on: machine }).catch(() => {});
  }

  toggle(name, cx) {
    const on = enabled();
    if (on.has(name)) on.delete(name); else on.add(name);
    localStorage.setItem("machines", JSON.stringify([...on]));
    this.watch(cx);
  }

  render() {
    const t = theme();
    const on = enabled();
    const chip = (id) => div().id(id).px(6).rounded(4).hover((s) => s.bg(t.raised));
    return h_flex().size_full().px(12).gap(8).items_center().bg(t.chrome).border_t(1).border_color(t.border)
      .text_size(11.5).text_color(t.muted)
      .child(div().child("herdr-link"))
      .children(machines().filter((m) => m.name).map(({ name }) =>
        chip(`m-${name}`).bg(on.has(name) ? t.selected : t.surface).text_color(on.has(name) ? t.foreground : t.dim)
          .tooltip(on.has(name) ? `${name} may open URLs and use the shared folders here. Click to stop.` : `Click to let agents on ${name} open URLs and use the shared folders here.`)
          .on_click((_e, cx) => this.toggle(name, cx))
          .child(`${on.has(name) ? "●" : "○"} ${name}`)))
      .child(div().flex_1())
      .children(Object.entries(forwards()).map(([key, f]) =>
        chip(`fw-${key}`).bg(t.surface)
          .tooltip(`Tunnel ${key} → localhost:${f.local}. Click to stop.`)
          .on_click((_e, cx) => cx.spawn(async () => { await hc(["kill", f.address]); }))
          .child(`${key} → :${f.local} ×`)));
  }
}
