// The effects of a channel or a note group, in plain words: a tile per effect that turns it on
// and off, with one slider (left: a little, right: a lot) while it is on. `amt` is how strong it starts.
//  synth: only for channels that play notes · channel: not for note groups · beat: follows the
//  tempo, so it gets a speed choice
export const EFFECTS = [
  { prop: 'uni', name: 'Dolgun', hint: 'kalın ve geniş', amt: 0.6, synth: true, channel: true },
  { prop: 'chorus', name: 'Dalgalı', hint: 'su altı gibi', amt: 0.6 },
  { prop: 'phaser', name: 'Dönen', hint: 'etrafında döner', amt: 0.7 },
  { prop: 'vib', name: 'Titrek', hint: 'ince ince titrer', amt: 0.4, channel: true },
  { prop: 'trem', name: 'Nabız', hint: 'ritimle kısılır', amt: 0.7, beat: true },
  { prop: 'gate', name: 'Kesik kesik', hint: 'parça parça çalar', amt: 0.9, beat: true },
  { prop: 'wah', name: 'Vah vah', hint: 'ağız açıp kapar', amt: 0.7, beat: true },
  { prop: 'glide', name: 'Kayan', hint: 'notalar kayar', amt: 0.4, synth: true, channel: true },
  { prop: 'drive', name: 'Sert', hint: 'elektro gitar gibi', amt: 0.5 },
  { prop: 'lofi', name: 'Eski oyun', hint: 'atari cızırtısı', amt: 0.6 },
];
const SPEEDS = [['1/4', 'Yavaş'], ['1/8', 'Orta'], ['1/16', 'Hızlı']];

// get(prop) -> value · set(prop, value) while a slider moves · flip(prop, value) for one click ·
// hear() plays an example when the slider is let go
export function effectTiles({ h, segOf, list, get, set, flip, hear }) {
  const tiles = list.map((e) => {
    const v = get(e.prop) || 0, on = v > 0.004;
    return h('div', { class: 'fxt' + (on ? ' on' : '') },
      h('button', { 'aria-pressed': String(on), onclick: () => flip(e.prop, on ? 0 : e.amt), 'data-fx': e.prop }, h('b', {}, e.name), h('span', {}, e.hint)),
      on ? h('input', {
        type: 'range', title: 'Sola: az · sağa: çok', min: 5, max: 100, value: Math.round(v * 100), 'aria-label': `${e.name}: ne kadar`,
        oninput: (ev) => set(e.prop, ev.target.value / 100), onchange: () => hear(),
        onpointerup: (ev) => ev.target.blur(), // so the computer keyboard plays notes again
      }) : null);
  });
  const beat = list.some((e) => e.beat && get(e.prop) > 0.004);
  return [h('div', { class: 'fxts' }, tiles),
    beat ? h('div', { class: 'frow' }, h('span', { title: 'Nabız, Kesik kesik ve Vah vah bu hızda döner' }, 'Hızı'), segOf(SPEEDS, get('modRate') || '1/8', (v) => flip('modRate', v), 'Ritim efektlerinin hızı')) : null];
}
