"use strict";
// A growing line drawing. Categories are placed clockwise; radius encodes relative counts.
// All geometry and colours come from finite local values. No user text enters SVG markup.
const Bloom = (() => {
  const palette = {
    项目: ["#e05a32", "#f47b42", "#b94724"],
    偏好: ["#7959ba", "#a58add", "#6543a2"],
    经验: ["#d88b23", "#f3b945", "#9b5a0a"],
    目标: ["#158779", "#46b2a0", "#166d62"],
    随记: ["#bf5476", "#ea8ca0", "#a23e5b"],
    决定: ["#3d71c5", "#638dda", "#2d5ba2"],
  };
  const names = Object.keys(palette);
  const coords = {
    1: [-52],
    2: [-47, 139],
    3: [-78, 43, 164],
    4: [-53, 34, 126, 211],
    5: [-74, -4, 67, 141, 213],
    6: [-57, 1, 61, 121, 181, 240],
  };
  const rnd = (n) => Math.round(n * 10) / 10;
  const rad = (deg) => (deg * Math.PI) / 180;
  function layers(kind, idx, R, arc, n) {
    const [dark, light] = palette[kind];
    const loops = [],
      wires = [];
    const count = 51;
    // Each loop has its own length, tilt and asymmetrical shoulder. Overprinted
    // translucent layers form the pigment, rather than a single solid pie sector.
    for (let j = 0; j < count; j++) {
      const k = j / (count - 1),
        s = k * 2 - 1;
      const radius = R * (1 - 0.27 * Math.pow(Math.abs(s), 2.8) + 0.018 * Math.sin(k * 8 + idx * 3));
      const angle = s * arc * 0.43 + Math.sin(k * 4.5) * 3.6;
      const width = radius * (0.19 + 0.034 * Math.cos(k * 4.7 + 0.2)) * (arc / 63) ** 0.56;
      const lean = radius * (0.11 + 0.1 * Math.cos(k * 3 + idx * 0.8));
      const a = rad(angle);
      const point = (x, y) => {
        const xx = x * width + lean * Math.sin(y * 3.3);
        return (
          rnd(xx * Math.cos(a) + radius * y * Math.sin(a)) +
          " " +
          rnd(xx * Math.sin(a) - radius * y * Math.cos(a))
        );
      };
      const d =
        "M0 0 C" +
        point(0.48, 0.16) +
        " " +
        point(1.3, 0.46) +
        " " +
        point(0.85, 0.77) +
        " C" +
        point(0.58, 0.976) +
        " " +
        point(0.03, 1.074) +
        " " +
        point(-0.56, 0.954) +
        " C" +
        point(-1.34, 0.8) +
        " " +
        point(-0.91, 0.44) +
        " " +
        point(-0.35, 0.22) +
        " Q" +
        point(-0.06, 0.066) +
        " 0 0Z";
      loops.push(`<path d="${d}"/>`);
      if (j % 3 === 1)
        wires.push(
          `<path d="M0 0 Q${point(0.35, 0.46)} ${point(-0.09, 0.89)}" stroke="${dark}" stroke-opacity=".32" stroke-width=".6" fill="none"/>`,
        );
    }
    const dots = [];
    const nDots = Math.min(n, 32);
    for (let j = 0; j < nDots; j++) {
      const f = ((j * 0.618 + 0.17) % 1) - 0.5,
        rt = R * (0.62 + ((j * 0.39 + 0.1) % 1) * 0.28);
      dots.push(
        `<circle cx="${rnd(rt * Math.sin(rad(f * arc * 0.61)))}" cy="${rnd(-rt * Math.cos(rad(f * arc * 0.61)))}" r="${j % 3 ? 1.25 : 1.65}" fill="${dark}" stroke="#fff9ee" stroke-opacity=".9" stroke-width=".65"/>`,
      );
    }
    return `<defs><linearGradient id="pigment${idx}" x1="0%" y1="95%" x2="12%" y2="0%"><stop offset="0%" stop-color="${dark}"/><stop offset="85%" stop-color="${light}"/><stop offset="100%" stop-color="${dark}"/></linearGradient></defs><g fill="url(#pigment${idx})" fill-opacity=".037" stroke="url(#pigment${idx})" stroke-opacity=".72" stroke-width=".78" stroke-linejoin="round">${loops.join("")}</g>${wires.join("")}${dots.join("")}`;
  }
  function data(rows) {
    const counts = Object.fromEntries(names.map((k) => [k, 0]));
    for (const m of rows) if (Object.hasOwn(counts, m.kind)) counts[m.kind]++;
    return counts;
  }
  function make(rows, current = "") {
    const counts = data(rows);
    let visible = names.filter((k) => counts[k] > 0);
    const blank = !visible.length;
    if (blank) visible = names;
    const size = visible.length,
      peak = Math.max(1, ...Object.values(counts)),
      arc = Math.min(100, 361 / size);
    const tracks = [],
      petals = [],
      pollen = [];
    for (let d = 0; d < 180; d++) {
      const deg = 2 * d,
        a = rad(deg);
      const inner = 180,
        outer = inner + (d % 15 === 0 ? 7 : d % 5 === 0 ? 4 : 1.75);
      tracks.push(
        `<path d="M${rnd(inner * Math.cos(a))} ${rnd(inner * Math.sin(a))} L${rnd(outer * Math.cos(a))} ${rnd(outer * Math.sin(a))}" stroke="${d % 15 ? "#d9d4c8" : "#c3bcac"}" stroke-width="${d % 5 ? ".72" : "1"}"/>`,
      );
    }
    visible.forEach((kind, i) => {
      const [dark, , ink] = palette[kind];
      const degree = coords[size][i],
        a = rad(degree),
        right = Math.cos(a) > 0,
        sgn = right ? 1 : -1;
      const radius = blank ? 54 : 78 + 85 * Math.sqrt(counts[kind] / peak);
      const X = rnd(Math.cos(a) * (radius + 7)),
        Y = rnd(Math.sin(a) * (radius + 7));
      const elbowX = rnd(Math.cos(a) * 185),
        elbowY = rnd(Math.sin(a) * 185);
      const endX = sgn * Math.min(210, Math.max(Math.abs(elbowX) + 19, 128)),
        labelX = endX + sgn * 8;
      const heading = kind + " · " + counts[kind] + " 条记忆";
      const shape = `<g class="head" transform="rotate(${degree + 90})">${layers(kind, i, radius, arc, counts[kind])}</g>`;
      if (blank) {
        petals.push(shape);
        return;
      }
      petals.push(`<g class="petal ${current === kind ? "selected" : ""}" data-a="facet" data-id="${kind}" tabindex="0" role="button" aria-pressed="${current === kind}" aria-label="${heading}"><title>${heading}</title>${shape}
     <g class="leader"><path d="M${X} ${Y} L${elbowX} ${elbowY} L${endX} ${elbowY}" fill="none" stroke="${ink}" stroke-width=".88" opacity=".61"/>
     <circle cx="${X}" cy="${Y}" r="2.8" fill="${dark}"/>
     <rect x="${right ? labelX - 5 : labelX - 58}" y="${elbowY - 16}" width="64" height="32" fill="transparent"/>
     <text x="${labelX}" y="${elbowY + 5}" text-anchor="${right ? "start" : "end"}" fill="${ink}">${kind}<tspan dx="6">${counts[kind]}</tspan></text></g></g>`);
    });
    for (let i = 1; i <= 96; i++) {
      const a = i * 2.399965,
        r = Math.sqrt(i) * 1.69;
      pollen.push(
        `<circle cx="${rnd(r * Math.cos(a))}" cy="${rnd(r * Math.sin(a))}" r="${1.57 - 0.54 * Math.sin(i * 2)}" fill="${i % 4 ? "#392e30" : "#dca558"}" stroke="#fcf8ed" stroke-width=".48"/>`,
      );
    }
    return `<svg class="bloom ${current ? "is-picked" : ""} ${blank ? "bud" : ""}" viewBox="-278 -205 556 410" role="group" aria-label="记忆花。每片花瓣代表一类，越长表示这类记忆越多。" xmlns="http://www.w3.org/2000/svg">
    <g fill="none" class="tracks"><circle r="114" stroke="#e8e3d9" stroke-width=".8" stroke-dasharray="1.4 5"/><circle r="177.5" stroke="#e4dfd4" stroke-width=".8"/>${tracks.join("")}</g>
    ${petals.join("")}<g pointer-events="none">${pollen.join("")}</g></svg>`;
  }
  return { make, palette, names, data };
})();
if (typeof module !== "undefined") module.exports = Bloom;
