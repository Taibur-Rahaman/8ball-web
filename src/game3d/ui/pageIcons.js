// The line icons of the Ranks, Shop, Clubs and Profile pages.
//
// Drawings: Lucide 1.98, https://lucide.dev, ISC licence, Copyright (c) 2026
// Lucide Icons and Contributors; some of them derive from Feather, MIT licence,
// Copyright (c) 2013-present Cole Bemis. Both licences in full:
// pageIcons.LICENSE.txt, beside this file.
//
// They are kept as data, not as markup: pageIcon() builds the elements itself.

const SVG = "http://www.w3.org/2000/svg";

/** name -> its shapes, on a 24 by 24 grid. */
export const PAGE_ICONS = Object.freeze({
    clock: [
        ["circle", { cx: 12, cy: 12, r: 10 }],
        ["path", { d: "M12 6v6l4 2" }]
    ],
    info: [
        ["circle", { cx: 12, cy: 12, r: 10 }],
        ["path", { d: "M12 16v-4" }],
        ["path", { d: "M12 8h.01" }]
    ],
    bell: [
        ["path", { d: "M10.268 21a2 2 0 0 0 3.464 0" }],
        ["path", { d: "M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" }]
    ],
    "chevron-left": [
        ["path", { d: "m15 18-6-6 6-6" }]
    ],
    "chevron-right": [
        ["path", { d: "m9 18 6-6-6-6" }]
    ],
    plus: [
        ["path", { d: "M5 12h14" }],
        ["path", { d: "M12 5v14" }]
    ],
    ellipsis: [
        ["circle", { cx: 12, cy: 12, r: 1 }],
        ["circle", { cx: 19, cy: 12, r: 1 }],
        ["circle", { cx: 5, cy: 12, r: 1 }]
    ],
    send: [
        ["path", { d: "M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z" }],
        ["path", { d: "M20.7 3.3 9.34 14.66" }]
    ],
    "message-circle": [
        ["path", { d: "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" }]
    ],
    "user-plus": [
        ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }],
        ["circle", { cx: 9, cy: 7, r: 4 }],
        ["line", { x1: 19, x2: 19, y1: 8, y2: 14 }],
        ["line", { x1: 22, x2: 16, y1: 11, y2: 11 }]
    ],
    wallet: [
        ["path", { d: "M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" }],
        ["path", { d: "M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" }]
    ],
    gift: [
        ["path", { d: "M12 7v14" }],
        ["path", { d: "M20 11v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8" }],
        ["path", { d: "M7.5 7a1 1 0 0 1 0-5A4.8 8 0 0 1 12 7a4.8 8 0 0 1 4.5-5 1 1 0 0 1 0 5" }],
        ["rect", { x: 3, y: 7, width: 18, height: 4, rx: 1 }]
    ],
    gauge: [
        ["path", { d: "m12 14 4-4" }],
        ["path", { d: "M3.34 19a10 10 0 1 1 17.32 0" }]
    ],
    "shield-check": [
        ["path", { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" }],
        ["path", { d: "m9 12 2 2 4-4" }]
    ],
    settings: [
        ["path", { d: "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" }],
        ["circle", { cx: 12, cy: 12, r: 3 }]
    ],
    copy: [
        ["rect", { width: 14, height: 14, x: 8, y: 8, rx: 2, ry: 2 }],
        ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }]
    ],
    check: [
        ["path", { d: "M20 6 9 17l-5-5" }]
    ],
    x: [
        ["path", { d: "M18 6 6 18" }],
        ["path", { d: "m6 6 12 12" }]
    ],
    "log-out": [
        ["path", { d: "m16 17 5-5-5-5" }],
        ["path", { d: "M21 12H9" }],
        ["path", { d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" }]
    ],
    users: [
        ["path", { d: "M14 22v-1a3 3 0 0 0-3-3H5a3 3 0 0 0-3 3v1" }],
        ["path", { d: "M22 16v-1a3 3 0 0 0-3-3h-4" }],
        ["circle", { cx: 16, cy: 5, r: 3 }],
        ["circle", { cx: 8, cy: 11, r: 3 }]
    ],
    search: [
        ["path", { d: "m21 21-4.34-4.34" }],
        ["circle", { cx: 11, cy: 11, r: 8 }]
    ],
    flag: [
        ["path", { d: "M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528" }]
    ],
    ban: [
        ["circle", { cx: 12, cy: 12, r: 10 }],
        ["path", { d: "M4.929 4.929 19.07 19.071" }]
    ],
    swords: [
        ["path", { d: "m13 19 6-6" }],
        ["path", { d: "M14.5 17.5 3.586 6.586A2 2 0 0 1 3 5.172V3h2.172a2 2 0 0 1 1.414.586L17.5 14.5" }],
        ["path", { d: "m14.828 6.172 2.586-2.586A2 2 0 0 1 18.828 3H21v2.172a2 2 0 0 1-.586 1.414l-2.586 2.586" }],
        ["path", { d: "m16 16 4 4" }],
        ["path", { d: "m19 21 2-2" }],
        ["path", { d: "m5 14 4 4" }],
        ["path", { d: "m5 21-2-2" }],
        ["path", { d: "M7.5 16.5 4 20" }]
    ],
    "book-user": [
        ["path", { d: "M15 13a3 3 0 1 0-6 0" }],
        ["path", { d: "M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" }],
        ["circle", { cx: 12, cy: 8, r: 2 }]
    ],
    "table-2": [
        ["path", { d: "M3 9h18" }],
        ["path", { d: "M9 3v18" }],
        ["rect", { x: 3, y: 3, width: 18, height: 18, rx: 2 }]
    ],
    "chart-column": [
        ["path", { d: "M3 3v16a2 2 0 0 0 2 2h16" }],
        ["path", { d: "M18 17V9" }],
        ["path", { d: "M13 17V5" }],
        ["path", { d: "M8 17v-3" }]
    ],
    history: [
        ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }],
        ["path", { d: "M3 3v5h5" }],
        ["path", { d: "M12 7v5l4 2" }]
    ],
    lock: [
        ["rect", { width: 18, height: 11, x: 3, y: 11, rx: 2, ry: 2 }],
        ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4" }]
    ],
    crown: [
        ["path", { d: "M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" }],
        ["path", { d: "M5 21h14" }]
    ],
    star: [
        ["path", { d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z" }]
    ],
    trophy: [
        ["path", { d: "M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2" }],
        ["path", { d: "M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2" }],
        ["path", { d: "M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3" }],
        ["path", { d: "M4 22h16" }],
        ["path", { d: "M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z" }],
        ["path", { d: "M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3" }]
    ],
    eye: [
        ["path", { d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" }],
        ["circle", { cx: 12, cy: 12, r: 3 }]
    ],
    "user-cog": [
        ["path", { d: "M10 15H6a4 4 0 0 0-4 4v2" }],
        ["path", { d: "m14.305 16.53.923-.382" }],
        ["path", { d: "m15.228 13.852-.923-.383" }],
        ["path", { d: "m16.852 12.228-.383-.923" }],
        ["path", { d: "m16.852 17.772-.383.924" }],
        ["path", { d: "m19.148 12.228.383-.923" }],
        ["path", { d: "m19.53 18.696-.382-.924" }],
        ["path", { d: "m20.772 13.852.924-.383" }],
        ["path", { d: "m20.772 16.148.924.383" }],
        ["circle", { cx: 18, cy: 15, r: 3 }],
        ["circle", { cx: 9, cy: 7, r: 4 }]
    ],
    "user-minus": [
        ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }],
        ["circle", { cx: 9, cy: 7, r: 4 }],
        ["line", { x1: 22, x2: 16, y1: 11, y2: 11 }]
    ]
});

/** One icon as an element. Decorative: the words beside it say the same. */
export function pageIcon(doc, name, size = 20, width = 2) {

    const holder = doc.createElement("span");

    holder.className = "np-i";
    holder.setAttribute?.("aria-hidden", "true");

    if (holder.style) {
        holder.style.width = `${size}px`;
        holder.style.height = `${size}px`;
    }

    if (typeof doc.createElementNS !== "function" || !PAGE_ICONS[name]) {
        return holder;
    }

    const svg = doc.createElementNS(SVG, "svg");

    for (const [key, value] of Object.entries({
        viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
        "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round"
    })) {
        svg.setAttribute(key, String(value));
    }

    for (const [tag, attributes] of PAGE_ICONS[name]) {
        const shape = doc.createElementNS(SVG, tag);

        for (const [key, value] of Object.entries(attributes)) {
            shape.setAttribute(key, String(value));
        }

        svg.appendChild(shape);
    }

    holder.appendChild(svg);

    return holder;

}
