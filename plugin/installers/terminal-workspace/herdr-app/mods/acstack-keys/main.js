// acstack-keys: the acstack tool keys from the Herdr TUI, for Herdr App.
// keys.json binds alt-<k> to "acstack-keys.pop-<tool>" (a peek over the tab,
// with Keep and close) and alt-shift-<k> to "acstack-keys.tab-<tool>" (a new
// tab), and alt-a to "acstack-keys.last-pane". Tools run on the focused space's
// machine, in the focused terminal's folder. This mod's block in the layout is
// 1px wide; it has to be shown to receive commands.
import { View, div } from "gpui-kit";
import { hc, run, spaces, focused, notify, nextCommand, checking, terminals, openOverlay, closeOverlay, layout, settings } from "herdr";

// acstack-popup (installed by setup.sh) puts ~/.local/bin on PATH; sh finds it from $HOME on any machine.
const POPUP = ["sh", "-c", 'exec "$HOME/.local/bin/acstack-popup" "$@"', "acstack-popup"];
export const TOOLS = {
  diff: ["acstack-diff"],
  diffpick: ["acstack-diff", "pick"],
  dash: ["acstack-dash"],
  yazi: ["yazi"],
  lazygit: ["lazygit"],
  db: ["acstack-db"],
};

// "pop-diff" -> { kind: "pop", tool: "diff", argv }; null for anything else.
export function parse(cmd) {
  const m = /^(pop|tab)-(\w+)$/.exec(cmd);
  return m && TOOLS[m[2]] ? { kind: m[1], tool: m[2], argv: [...POPUP, ...TOOLS[m[2]]] } : null;
}

async function open({ kind, tool, argv }, cx) {
  const f = focused();
  const machine = spaces().find((s) => s.id === f?.space)?.machine ?? null;
  const cwd = f?.cwd ?? undefined;
  // Herdr only shows terminals it started or their children, so a popup is the focused terminal's child.
  const parent = f?.terminal?.split("/").pop();
  if (kind === "tab" || !parent) return run("tab.new", { name: tool, argv, ...(cwd ? { folder: cwd } : {}) });
  const r = await hc(["run", "--json", "--bg", "--rm", "--parent", parent, "--no-notify",
    ...(machine ? ["--on", machine] : []), ...(cwd ? ["--cwd", cwd] : []), "--", ...argv]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `hc run exited ${r.code}`);
  const t = JSON.parse(r.stdout);
  const address = t.address ?? t.id;
  const target = machine && !String(address).includes("/") ? `${machine}/${address}` : address;
  // The app learns of the new terminal a moment after hc returns.
  for (let i = 0; i < 20 && !terminals().some((x) => x.address === target); i++) await cx.sleep(100);
  const id = openOverlay({ kind: "window", ...rect(), layout: { type: "column", children: [
    { type: "block", size: { px: 30 }, content: { mod: "peek", props: { terminal: target } } },
    { type: "block", content: { terminal: target } },
  ] } });
  // Close the window when the tool exits (the terminal is --rm).
  while (terminals().some((x) => x.address === target)) await cx.sleep(300);
  closeOverlay(id);
}

// Herdr's own peek centers on the whole window; this pads the terminal area instead
// (right of the sidebar, below the tab bar, above the status row).
export function rect(view = lastView, tree = layout(), zoom = Number(settings().zoom) || 1) {
  const find = (n, id) => n?.id === id ? n : (n?.children ?? []).map((c) => find(c, id)).find(Boolean);
  const px = (id, def) => { const n = find(tree, id); return n && !n.hidden ? (n.size?.px ?? def) : 0; };
  const left = px("sidebar", 268), top = px("tabs", 42), bottom = px("status-row", 28);
  const w = view.width / zoom - left, h = view.height / zoom - top - bottom;
  return { width: Math.round(w - 2 * PAD), height: Math.round(h - 2 * PAD), at: { x: Math.round(left + PAD), y: Math.round(top + PAD) } };
}
const PAD = 56;
let lastView = { width: 1600, height: 1000 };

export default class AcstackKeys extends View {
  init(_props, cx) {
    if (checking()) return;
    this.panes = [null, null]; // [current, previous] focused pane
    cx.timer.every(200, () => {
      const p = focused()?.pane;
      if (p && p !== this.panes[0]) this.panes = [p, this.panes[0]];
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        try {
          if (cmd === "last-pane") { if (this.panes[1]) run("pane.focus", { pane: this.panes[1] }); continue; }
          try { lastView = globalThis.window.viewport_size(); } catch { /* keep the last render's */ }
          const req = parse(cmd);
          if (req) await open(req, cx);
        } catch (e) {
          notify({ title: "acstack-keys", body: String(e.message ?? e), level: "error", timeout: 6000 });
        }
      }
    });
  }

  render() {
    lastView = globalThis.window.viewport_size(); // measurements are legal from render
    return div();
  }
}
