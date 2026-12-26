import { svgEl } from "./context";

const PATHS = {
  home: "m3 10 9-7 9 7v10h-6v-7H9v7H3z",
  sidebar: "M5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5zM9.5 5v14",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  "folder-plus": "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10.5v5M9.5 13h5",
  plus: "M12 4.5v15M4.5 12h15",
  chevron: "M9 5.25 15.75 12 9 18.75",
  close: "m6 6 12 12M6 18 18 6",
  overview: "M4 6h16M4 12h16M4 18h10",
  layout: "M5.5 4h13A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4zM11 4v16M11 12h10",
  document: "M6 3h8l4 4v14H6zM9 12h6M9 16h6",
  table: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 10h18M9 10v10",
  image: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 17l5-5 4 4 3-3 6 6",
  file: "M6 3h8l4 4v14H6z",
  refresh: "M19.5 12a7.5 7.5 0 1 1-2.25-5.4M19.5 4.2v3.9h-3.9",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13zM15.3 15.3 20 20",
  code: "M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5",
  chart: "M4 4v16h16M8 16v-5M12 16V8M16 16v-3",
  graph: "M6 4.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM18 4.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM12 15.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM7.2 8.2l3.6 7.4M16.8 8.2l-3.6 7.4M8 6.5h8",
  question: "M12 2.4a9.6 9.6 0 1 0 0 19.2 9.6 9.6 0 1 0 0-19.2zM9.4 9.3a2.7 2.7 0 1 1 3.8 2.5c-.8.4-1.2 1-1.2 1.8v.4M12 16.9v.2",
  list: "M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01",
  chat: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V17A2.5 2.5 0 0 1 4 14.5z",
  tool: "M14.7 6.3a4 4 0 0 0-5.1 5.1L4 17l3 3 5.6-5.6a4 4 0 0 0 5.1-5.1l-2.6 2.6-2.4-.6-.6-2.4z",
  book: "M5 5.5A2 2 0 0 1 7 3.5h12v14H7a2 2 0 0 0-2 2zM5 19.5v-14M19 17.5v3H7M9 7.5h6",
  updown: "m8 9.5 4-4 4 4M8 14.5l4 4 4-4",
  prompt: "M6 7.5l4.5 4.5L6 16.5M12.75 17.25H18",
  workflow: "M4 4.5h6v5H4zM14 14.5h6v5h-6zM7 9.5V13a2.5 2.5 0 0 0 2.5 2.5H14",
  download: "M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14",
  copy: "M10 8h9a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 20h-9a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 10 8zM15.5 4H5A1.5 1.5 0 0 0 3.5 5.5V16",
  trash: "M4.5 7h15M10 4h4M6.5 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5L17.5 7M10 11v6M14 11v6",
  check: "M5.1 12.3 9.9 17.1 18.9 7.5",
  research: "M6 4.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM6 8.5v7M6 12h6a2 2 0 0 0 2-2V8.5M14 4.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM6 15.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM8 17.5h8",
  skills: "M5 4.5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM8 9h8M8 13h5",
  run: "M7 4.5v15l12-7.5z",
  send: "M12 19V5.5M6 11.5l6-6 6 6",
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 16, stroke = 1.65): SVGElement {
  const svg = svgEl("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": stroke,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  });
  svg.appendChild(svgEl("path", { d: PATHS[name] }));
  return svg;
}
