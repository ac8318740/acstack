// Opened by alt-p or the palette (mod.open:spaces-hide): select which machines
// appear in the sidebar. Muted machines and their spaces/agents are excluded.
// Stores muted machine keys in shared("sidebar.muted"); other mods filter on it.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { machines, spaces, agents, shared, setShared, props, closeOverlay, theme } from "herdr";

const mutedSet = () => new Set(shared("sidebar.muted") ?? []);
const mkey = (machine) => `machine:${machine ?? ""}`;

export default class SpacesHide extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  toggle(machine) {
    const muted = mutedSet();
    const k = mkey(machine);
    if (muted.has(k)) { muted.delete(k); } else { muted.add(k); }
    setShared("sidebar.muted", [...muted]);
  }

  render() {
    const t = theme();
    const muted = mutedSet();

    // Build machine list: null = this computer, then remote machines.
    const machineLayouts = new Map(machines().map((m) => [m.name, m.layout]));
    const machineList = [null, ...machines().map((m) => m.name).filter(Boolean)];

    // Count spaces and working agents per machine.
    const spaceList = spaces();
    const agentList = agents();
    const spacesByMachine = new Map();
    for (const s of spaceList) {
      const mk = s.machine ?? null;
      if (!spacesByMachine.has(mk)) spacesByMachine.set(mk, []);
      spacesByMachine.get(mk).push(s);
    }

    const rows = machineList.map((machine) => {
      const isMuted = muted.has(mkey(machine));
      const layout = machineLayouts.get(machine) ?? (machine ? "unavailable" : "ready");
      const mSpaces = spacesByMachine.get(machine) ?? [];
      const mAgents = agentList.filter((a) => mSpaces.some((s) => s.id === a.space));
      const working = mAgents.filter((a) => a.status === "working").length;
      const spaceCount = mSpaces.length;

      const dot = div().w(8).h(8).flex_none().rounded(99).bg(isMuted ? t.dim : t.ansi2);

      let meta;
      if (layout === "unavailable") {
        meta = "offline";
      } else if (layout === "loading") {
        meta = "connecting…";
      } else {
        const parts = [`${spaceCount} space${spaceCount !== 1 ? "s" : ""}`];
        if (working > 0) parts.push(`${working} working`);
        meta = parts.join(" · ");
      }

      return h_flex().id(`m-${machine ?? "local"}`).h(36).flex_none().px(8).gap(8).items_center().rounded(6)
        .cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => this.toggle(machine))
        .child(dot)
        .child(div().flex_1().text_color(isMuted ? t.dim : t.foreground)
          .when(working > 0 && !isMuted, (el) => el.font_semibold())
          .truncate().child(machine ?? "This computer"))
        .child(div().text_size(11).text_color(t.dim).child(meta));
    });

    const anyMuted = machineList.some((machine) => muted.has(mkey(machine)));

    return v_flex().id("spaces-hide")
      .track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key !== "escape") return; closeOverlay(props().overlay); cx.stop_propagation(); })
      .size_full().min_h(0).p(18).gap(14).rounded(8).bg(t.popover).text_size(13)
      .child(
        h_flex().items_center()
          .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Show/hide machines"))
          .when(anyMuted, (el) => el.child(
            div().id("show-all").px(6).py(2).rounded(4).text_size(12).text_color(t.muted)
              .cursor_pointer().hover((s) => s.bg(t.hover))
              .on_click(() => setShared("sidebar.muted", []))
              .child("Show all"),
          ))
      )
      .child(v_flex().id("rows").gap(2).children(rows))
      .child(div().text_size(11).text_color(t.dim));
  }
}
