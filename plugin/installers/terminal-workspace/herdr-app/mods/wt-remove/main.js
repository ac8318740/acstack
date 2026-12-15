// Opened by a key (mod.open:wt-remove): shows Herdr's own worktree dialog for the current space,
// the same one the + menu opens, then closes itself.
import { View, div } from "gpui-kit";
import { spaces, panes, openOverlay, closeOverlay, props, checking } from "herdr";

export default class WorktreeKey extends View {
  init() {
    const overlay = props()?.overlay;
    if (checking() || !overlay) return; // only act when a key opened it
    closeOverlay(overlay);
    const space = spaces().find((s) => s.active);
    if (!space) return;
    openOverlay({ mod: "worktree", kind: "dialog", width: 560, height: 480,
      props: { space: space.id, folder: panes().find((p) => p.focused)?.cwd, action: "remove" } });
  }

  render() { return div(); }
}
