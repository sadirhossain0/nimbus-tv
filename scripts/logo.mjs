// Every picture of the logo, light and dark, from one drawing:  node scripts/logo.mjs   (see nimbus/scripts/logo.mjs)
import { make } from "../nimbus/scripts/logo.mjs";

const shape = "M100 176a24 24 0 0 1 24-24h264a24 24 0 0 1 24 24v36a44 44 0 0 0 0 88v36a24 24 0 0 1-24 24H124a24 24 0 0 1-24-24v-36a44 44 0 0 0 0-88z";
const back = "rotate(-22 256 256) translate(-10 -20)", front = "rotate(-6 256 256) translate(10 20)";
const holes = `<path d="M330 158v196" stroke="#000" stroke-width="6" stroke-dasharray="12 12"/>`, play = "M196 214v84l70-42z";
const all = `<rect width="512" height="512" fill="#fff"/>`;
// The holes are holes: what's behind the ticket is seen through them, light or dark.
const tickets = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cff"/><stop offset="1" stop-color="#ff4d7d"/></linearGradient><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">${all}${holes}</mask><mask id="b" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">${all}<path d="${shape}" fill="#000" transform="${front}"/></mask></defs>
<g mask="url(#b)"><path d="${shape}" fill="#5b3bd6" transform="${back}"/></g><g transform="${front}"><path d="${shape}" fill="url(#g)" mask="url(#m)"/><path d="${play}" fill="#fff"/></g>`;
const mono = `<defs><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">${all}${holes}<path d="${play}" fill="#000"/></mask><mask id="b" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">${all}<path d="${shape}" fill="#000" transform="${front}"/></mask></defs>
<g mask="url(#b)" opacity=".5"><path d="${shape}" fill="#fff" transform="${back}"/></g><g transform="${front}"><path d="${shape}" fill="#fff" mask="url(#m)"/></g>`;
await make({ ground: { light: ["#ffffff", "#ebe4ff"], dark: ["#1c1530", "#09070f"] }, mark: { light: tickets, dark: tickets }, mono }, new URL("../", import.meta.url), "nimbustv");
