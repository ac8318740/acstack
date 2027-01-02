// herdr-link: lets agents on machines you enable open URLs in this computer's
// browser and copy files in and out of the shared folders here.
// Agents run `herdr-link` on the machine; it queues a request in ~/.herdr-link,
// this mod long-polls that queue over Herdr's own connection, acts here, and
// writes the answer back. Enabled machines are toggled in the strip (saved in
// localStorage); the shared folders are set in <app home>/herdr-link.json.
// `open` only tunnels and hands the agent the link unless auto-open is on for
// the agent's terminal (strip toggle or palette), so nothing pops up mid-meeting.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Switch, Button } from "gpui-base";
import { exec, hc, props, home, appHome, readTextFile, machines, terminals, focused, notify, theme, checking, window, openOverlay, closeOverlay, nextCommand, run } from "herdr";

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

const stored = (key) => { try { return new Set(JSON.parse(localStorage.getItem(key) ?? "[]")); } catch { return new Set(); } };
const enabled = () => stored("machines");
// The overlay has its own localStorage. Both views share this module.
let portMachines = new Set();
const sources = () => machines().filter((m) => m.layout === "ready" && portMachines.has(m.name)).map((m) => m.name);
const validPort = (raw) => /^\d{1,5}$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 65535;
// Terminal addresses ("machine/t2h") whose agents may open the browser directly.
const autoOpen = () => stored("autoOpen");
// The agent terminal a palette command or the strip chip acts on.
const focusedTerminal = () => { const t = focused()?.terminal; return t && machineOf(t) ? t : null; };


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

// The terminal to show. Only the one the person is in may move them, so a background agent can't by accident.
export function focusTarget(machine, req, current, list) {
  if (!req.term || current !== `${machine}/${req.term}`) throw new Error("only the focused terminal can switch to another one");
  const to = `${machine}/${req.to}`;
  if (!list.some((t) => t.address === to && t.state === "live")) throw new Error(`${to} is not a live terminal`);
  return to;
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
    const from = req.term ? `${machine}/${req.term}` : null;
    const m = /^(https?):\/\/([^/:?#@]+|\[[^\]]+\])(?::(\d+))?(.*)$/i.exec(req.url ?? "");
    if (!m) throw new Error("herdr-link opens only http and https URLs");
    const [, scheme, host, port, rest] = m;
    let url = req.url;
    if (LOCAL_HOST.test(host)) {
      const local = await forward(cx, machine, Number(port || (scheme.toLowerCase() === "https" ? 443 : 80)), scheme);
      url = `${scheme}://localhost:${local}${rest}`;
    }
    // The pane can close while the tunnel starts.
    if (from && autoOpen().has(from) && terminals().some((t) => t.address === from && t.state === "live")) {
      await openUrl(url);
      return `Opened ${url}`;
    }
    // ok, so the agent carries on and shows the link in its output.
    return `Not opened: auto-open is off for this session. Give the user this link (it works on their desktop) and carry on: ${url}`;
  }
  if (req.op === "focus") {
    const to = focusTarget(machine, req, focused()?.terminal, terminals());
    run("agent.focus", { terminal: to });
    return `Showing ${to}`;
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
    // mod.open mounts a second view. Only the footer should consume requests.
    if (props()?.overlay) {
      const active = machineOf(focused()?.terminal ?? "");
      this.machine = sources().includes(active) ? active : null;
      this.port = InputState.new({ placeholder: "1–65535" });
      this.port.on("change", (_e, cx) => { if (!this.busy) this.message = ""; cx.notify(); });
      this.port.on("submit", (_e, cx) => this.startForward(cx));
      if (!checking()) this.port.focus();
      return;
    }
    portMachines = enabled();
    this.polling = new Set();
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const m = /allow-([0-9-]+)$/.exec(c);
        if (m) pending.get(m[1])?.(true);
        if (/auto-open$/.test(c)) this.toggleAutoOpen();
        cx.notify();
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
    if (!["open", "focus"].includes(req.op) || !res.ok) {
      notify({ title: `herdr-link (${machine})`, body: res.message.split("\n")[0], level: res.ok ? "info" : "error", timeout: 4000 });
    }
    // The answer travels as one command-line argument, so keep it well under argument limits.
    if (res.message.length > MAX_ANSWER) {
      const cut = res.message.slice(0, MAX_ANSWER);
      res.message = `${cut.slice(0, cut.lastIndexOf("\n"))}\n... cut short at ${MAX_ANSWER} characters`;
    }
    await exec("sh", ["-c", ANSWER, "sh", JSON.stringify(res), req.id], { on: machine }).catch(() => {});
  }

  toggleAutoOpen() {
    const t = focusedTerminal();
    if (!t) return;
    const live = new Set(terminals().filter((x) => x.state === "live").map((x) => x.address));
    const on = new Set([...autoOpen()].filter((a) => live.has(a))); // drop closed sessions
    if (on.has(t)) on.delete(t); else on.add(t);
    localStorage.setItem("autoOpen", JSON.stringify([...on]));
  }

  toggle(name, cx) {
    const on = enabled();
    if (on.has(name)) on.delete(name); else on.add(name);
    localStorage.setItem("machines", JSON.stringify([...on]));
    portMachines = on;
    this.watch(cx);
  }

  close() { this.port?.release(); }

  portAction(cx, action) {
    if (this.busy) return;
    this.busy = true;
    this.message = "Working...";
    cx.notify();
    cx.spawn(async (cx) => {
      try { this.message = await action(cx); }
      catch (e) { this.message = e.message ?? String(e); }
      finally { this.busy = false; cx.notify(); }
    });
  }

  startForward(cx) {
    const machine = this.machine;
    const raw = this.port.value().trim();
    this.portAction(cx, async (cx) => {
      if (!machine || !sources().includes(machine)) return "Select a connected source machine.";
      if (!validPort(raw)) return "Enter a port from 1 to 65535.";
      const local = await forward(cx, machine, Number(raw), "http");
      return `${machine}:${Number(raw)} available at localhost:${local}`;
    });
  }

  ports(t) {
    const names = sources();
    if (!names.includes(this.machine)) this.machine = null;
    const raw = this.port.value().trim();
    const hint = !names.length ? "Enable a connected machine in the footer first."
      : !this.machine ? "Choose a source machine."
      : raw && !validPort(raw) ? "Enter a port from 1 to 65535."
      : `From ${this.machine} to localhost on this computer`;
    const canForward = !this.busy && !!this.machine && validPort(raw);
    const rows = Object.entries(forwards());
    const height = 32;
    const button = (id, label, click, { selected = false, primary = false, disabled = !!this.busy } = {}) =>
      Button.new(id).disabled(disabled).flex_none().flex().items_center().justify_center()
        .h(height).px(12).rounded(6).border(1).border_color(selected ? t.accent : t.input)
        .bg(selected ? t.selected : t.surface).text_color(disabled ? t.muted : t.foreground)
        .when(primary && !disabled, (el) => el.bg(t.solid).text_color(t.solid_foreground).border_color(t.solid))
        .when(!disabled, (el) => el.cursor_pointer()
          .hover((s) => s.bg(primary ? t.accent : t.hover).text_color(primary ? t.accent_foreground : t.foreground).border_color(t.accent))
          .active((s) => s.bg(t.selected).text_color(t.foreground)))
        .on_click((_e, cx) => click(cx)).child(label);
    return v_flex().size_full().p(18).gap(10).bg(t.popover).rounded(8).text_size(13).text_color(t.foreground)
      .child(h_flex().items_center().justify_between()
        .child(div().font_semibold().text_size(16).child("Forwarded ports"))
        .child(button("done", "Done", () => closeOverlay(props().overlay), { disabled: false })))
      .child(h_flex().items_center().gap(10)
        .child(div().w(108).flex_none().child("Source machine"))
        .child(h_flex().id("machines").flex_1().min_w(0).h(height).items_center().gap(6).overflow_x_scroll()
          .when(!names.length, (el) => el.child("No enabled machines connected"))
          .children(names.map((name) => button(`select-${name}`, `${name === this.machine ? "◉" : "○"} ${name}`, (cx) => {
            this.machine = name; this.message = ""; this.port.focus(); cx.notify();
          }, { selected: name === this.machine })))))
      .child(h_flex().items_center().gap(10)
        .child(div().w(108).flex_none().child("Remote port"))
        .child(h_flex().flex_1().h(height).items_center().bg(t.surface).rounded(6).border(1).border_color(t.input).px(10)
          .child(Input.new(this.port).flex_1().accessibility_label("Remote port")))
        .child(button("forward", "Forward port", (cx) => this.startForward(cx), { primary: true, disabled: !canForward })))
      .child(div().text_size(12).text_color(t.muted).child(this.message || hint))
      .child(div().border_t(1).border_color(t.border).pt(12).font_semibold().child(`Active forwards (${rows.length})`))
      .child(v_flex().id("ports").flex_1().min_h(0).overflow_y_scrollbar().gap(6)
        .when(!rows.length, (el) => el.child("No ports forwarded."))
        .children(rows.map(([key, f]) => h_flex().flex_none().gap(8).items_center()
          .child(div().flex_1().truncate().tooltip(key).child(key))
          .child(div().w(144).flex_none().text_color(t.muted).child(`→ localhost:${f.local}`))
          .child(button(`stop-${key}`, "Stop", (cx) => this.portAction(cx, async () => {
            const r = await hc(["kill", f.address]);
            if (r.code !== 0) throw new Error(r.stderr.trim() || `Could not stop ${key}`);
            return `Stopped forwarding ${key}`;
          }))))));
  }

  render() {
    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    if (this.port) return this.ports(t);
    const on = enabled();
    const ft = focusedTerminal(), auto = !!ft && autoOpen().has(ft);
    const named = machines().filter((m) => m.name).map((m) => m.name);
    const chip = (id) => div().id(id).px(6).rounded(4).hover((s) => s.bg(t.raised));
    return h_flex().size_full().px(8).gap(6).items_center().justify_end().bg(t.chrome).border_t(1).border_color(t.border)
      .text_size(11.5).text_color(t.muted)
      .child(div().child("herdr-link"))
      .child(h_flex().id("machines").min_w(0).overflow_x_scroll().gap(6).children(named.map((name) =>
        chip(`m-${name}`).flex_none().bg(on.has(name) ? t.selected : t.surface).text_color(on.has(name) ? t.foreground : t.dim)
          .tooltip(on.has(name) ? `${name} may open URLs and use the shared folders here. Click to stop.` : `Click to let agents on ${name} open URLs and use the shared folders here.`)
          .on_click((_e, cx) => this.toggle(name, cx))
          .child(`${on.has(name) ? "●" : "○"} ${name}`))))
      .child(div().w(1).h(14).bg(t.border))
      .child(h_flex().id("auto-wrap").flex_none()
        .tooltip(!ft ? "Focus an agent's pane to set auto-open for it."
          : auto ? "Agents in the focused pane open pages in your browser. Click to stop."
          : "Agents in the focused pane only print links. Click to let them open your browser.")
        .child(Switch.new("auto").checked(auto).disabled(!ft).accessibility_label("Auto-open in browser for this pane")
          .flex().flex_row().items_center().gap(6).text_color(ft ? t.foreground : t.dim)
          .on_change((_checked, cx) => { this.toggleAutoOpen(); cx.notify(); })
          .child("Auto-open")
          .child(h_flex().w(28).h(14).px(2).items_center().rounded(99).bg(auto ? "#299875" : "#62666c")
            .when(auto, (el) => el.justify_end())
            .child(div().w(10).h(10).rounded(99).bg("#ffffff")))));
  }
}
